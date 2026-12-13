import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const MAX_DIAGNOSTICS = 100;
const MAX_REFERENCES = 50;
const MAX_SYMBOLS = 100;
const MAX_HOVER = 1_000;
const CLOSE_GRACE_MS = 2_000;

const SEVERITY = { 1: "error", 2: "warning", 3: "info", 4: "hint" };

const asArray = (value) => (Array.isArray(value) ? value : value ? [value] : []);

/** Hover text comes as a string, a {kind,value}, or a list of either; flatten it to plain text. */
function flattenHover(contents) {
  const parts = asArray(contents).map((part) => (typeof part === "string" ? part : String(part?.value ?? "")));
  return parts
    .join("\n")
    .replace(/```[a-z]*\n?/gi, "")
    .trim();
}

/**
 * A JSON-RPC 2.0 client over stdio with Content-Length framing. Every request has a timeout and
 * answers `{ ok, ... }` rather than throwing or hanging; a frame above `maxBytes` is refused rather
 * than buffered, and a header split across chunks is reassembled before it is read.
 */
export function createLspClient({ command, args = [], rootUri, spawnImpl = spawn, timeoutMs = 10_000, maxBytes = 8 * 1024 * 1024, env = process.env }) {
  const base = rootUri.endsWith("/") ? rootUri : `${rootUri}/`;
  const diagnostics = new Map(); // uri -> list
  const waiting = new Map(); // uri -> [resolve]
  const pending = new Map(); // id -> { resolve, timer }
  const versions = new Map(); // uri -> version
  let buffer = Buffer.alloc(0);
  let nextId = 1;
  let closed = false;
  let capabilities = {};

  const toUri = (relative) => new URL(String(relative).replace(/\\/g, "/").replace(/^\/+/, ""), base).href;
  const fromUri = (uri) => {
    if (String(uri).startsWith(base)) return decodeURIComponent(String(uri).slice(base.length));
    try {
      return fileURLToPath(uri);
    } catch {
      return String(uri);
    }
  };

  let child;
  try {
    child = spawnImpl(command, args, { stdio: ["pipe", "pipe", "ignore"], env: { ...env }, windowsHide: true });
  } catch {
    child = null;
    closed = true;
  }
  const exited = new Promise((resolve) => {
    if (!child) return resolve();
    child.on("exit", resolve);
    child.on("error", resolve);
  });

  const failAll = (code) => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, code });
      pending.delete(id);
    }
  };

  function write(message) {
    if (closed || !child?.stdin?.writable) return false;
    const body = Buffer.from(JSON.stringify(message), "utf8");
    child.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body]));
    return true;
  }

  function dispatch(message) {
    if (message.method) {
      if (message.method === "textDocument/publishDiagnostics") {
        const list = (message.params?.diagnostics ?? []).slice(0, MAX_DIAGNOSTICS);
        diagnostics.set(message.params.uri, list);
        for (const resolve of waiting.get(message.params.uri) ?? []) resolve(list);
        waiting.delete(message.params.uri);
      } else if (message.id !== undefined) {
        // A request from the server (configuration, capability registration): it is waiting on an answer.
        write({ jsonrpc: "2.0", id: message.id, result: null });
      }
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(message.id);
    entry.resolve(message.error ? { ok: false, code: "LSP_ERROR", message: String(message.error.message ?? "The language server refused that.").slice(0, 200) } : { ok: true, result: message.result });
  }

  function onData(chunk) {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) {
        // No complete header yet; refuse a header that is itself absurdly long.
        if (buffer.length > 8 * 1024) shutDown("LSP_BAD_FRAME");
        return;
      }
      const length = Number(buffer.subarray(0, end).toString("ascii").match(/Content-Length:\s*(\d+)/i)?.[1]);
      if (!Number.isFinite(length)) return shutDown("LSP_BAD_FRAME");
      if (length > maxBytes) return shutDown("LSP_TOO_LARGE");
      if (buffer.length < end + 4 + length) return;
      const body = buffer.subarray(end + 4, end + 4 + length).toString("utf8");
      buffer = buffer.subarray(end + 4 + length);
      try {
        dispatch(JSON.parse(body));
      } catch {
        // One unreadable message is dropped; the stream carries on.
      }
    }
  }

  function shutDown(code) {
    closed = true;
    failAll(code);
    try {
      child?.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  }

  child?.stdout?.on("data", onData);
  child?.on("exit", () => {
    closed = true;
    failAll("LSP_CLOSED");
  });
  child?.on("error", () => {
    closed = true;
    failAll("LSP_CLOSED");
  });

  function request(method, params, ms = timeoutMs) {
    if (closed) return Promise.resolve({ ok: false, code: "LSP_CLOSED" });
    const id = nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ ok: false, code: "LSP_TIMEOUT" });
      }, ms);
      timer.unref?.();
      pending.set(id, { resolve, timer });
      if (!write({ jsonrpc: "2.0", id, method, params })) {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ ok: false, code: "LSP_CLOSED" });
      }
    });
  }

  const notify = (method, params) => write({ jsonrpc: "2.0", method, params });
  const position = (line, column) => ({ line: Math.max(0, Number(line) - 1), character: Math.max(0, Number(column) - 1) });
  const location = (entry) => {
    const range = entry?.range ?? entry?.targetSelectionRange ?? entry?.targetRange ?? entry?.location?.range;
    const uri = entry?.uri ?? entry?.targetUri ?? entry?.location?.uri;
    return uri && range ? { path: fromUri(uri), line: Number(range.start?.line ?? 0) + 1 } : null;
  };

  return {
    /** The server's own report of what it can do, once `initialize` has answered. */
    get capabilities() {
      return capabilities;
    },
    get closed() {
      return closed;
    },

    /** Any other request, for what the five tools do not cover. Errors come back as `{ ok: false }`. */
    call: (method, params, ms) => request(method, params, ms),

    async initialize() {
      const answered = await request("initialize", {
        processId: process.pid,
        rootUri,
        capabilities: {
          textDocument: {
            synchronization: { didSave: false },
            publishDiagnostics: {},
            definition: {},
            references: {},
            hover: { contentFormat: ["plaintext", "markdown"] },
            documentSymbol: { hierarchicalDocumentSymbolSupport: false },
          },
          workspace: { symbol: {} },
        },
      });
      if (!answered.ok) return answered;
      capabilities = answered.result?.capabilities ?? {};
      notify("initialized", {});
      return { ok: true, capabilities };
    },

    didOpen({ path, text, languageId = "plaintext" }) {
      const uri = toUri(path);
      versions.set(uri, 1);
      return notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
    },

    /** Full-text sync, not incremental, because full sync cannot drift out of step. */
    didChange({ path, text }) {
      const uri = toUri(path);
      const version = (versions.get(uri) ?? 1) + 1;
      versions.set(uri, version);
      // What the server said about the old text is no longer an answer; the next publish is.
      diagnostics.delete(uri);
      return notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] });
    },

    async definition(path, line, column = 1) {
      const answered = await request("textDocument/definition", { textDocument: { uri: toUri(path) }, position: position(line, column) });
      return answered.ok ? { ok: true, locations: asArray(answered.result).map(location).filter(Boolean) } : answered;
    },

    async references(path, line, column = 1) {
      const answered = await request("textDocument/references", {
        textDocument: { uri: toUri(path) },
        position: position(line, column),
        context: { includeDeclaration: true },
      });
      if (!answered.ok) return answered;
      const all = asArray(answered.result).map(location).filter(Boolean);
      return { ok: true, locations: all.slice(0, MAX_REFERENCES), truncated: all.length > MAX_REFERENCES };
    },

    async hover(path, line, column = 1) {
      const answered = await request("textDocument/hover", { textDocument: { uri: toUri(path) }, position: position(line, column) });
      if (!answered.ok) return answered;
      const text = flattenHover(answered.result?.contents);
      return { ok: true, text: text.length > MAX_HOVER ? `${text.slice(0, MAX_HOVER - 1)}…` : text };
    },

    /** Document symbols for a file, or workspace symbols matching a query when no file is given. */
    async symbols({ path = null, query = "" } = {}) {
      const answered = path
        ? await request("textDocument/documentSymbol", { textDocument: { uri: toUri(path) } })
        : await request("workspace/symbol", { query: String(query) });
      if (!answered.ok) return answered;
      const items = asArray(answered.result).slice(0, MAX_SYMBOLS).map((symbol) => {
        const place = location(symbol) ?? { path: path ?? "", line: Number(symbol?.selectionRange?.start?.line ?? symbol?.range?.start?.line ?? 0) + 1 };
        return { name: String(symbol.name ?? ""), kind: symbol.kind ?? null, path: place.path || path || "", line: place.line };
      });
      return { ok: true, symbols: items };
    },

    /** What the server has published for a file, waiting briefly for it if nothing has arrived yet. */
    async diagnostics(path, { waitMs = 0 } = {}) {
      const uri = toUri(path);
      let list = diagnostics.get(uri);
      if (!list && waitMs > 0 && !closed) {
        list = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve(undefined), waitMs);
          timer.unref?.();
          waiting.set(uri, [...(waiting.get(uri) ?? []), (value) => (clearTimeout(timer), resolve(value))]);
        });
      }
      return {
        ok: true,
        diagnostics: (list ?? []).map((entry) => ({ line: Number(entry.range?.start?.line ?? 0) + 1, severity: SEVERITY[entry.severity] ?? "info", message: String(entry.message ?? "").slice(0, 300) })),
      };
    },

    /** shutdown, then exit, then a hard kill if it has not gone within two seconds. */
    async close() {
      if (!child || (closed && !child.stdin?.writable)) {
        closed = true;
        return;
      }
      if (!closed) {
        await request("shutdown", null, CLOSE_GRACE_MS);
        notify("exit", null);
      }
      closed = true;
      failAll("LSP_CLOSED");
      const killer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      }, CLOSE_GRACE_MS);
      killer.unref?.();
      await exited;
      clearTimeout(killer);
    },
  };
}
