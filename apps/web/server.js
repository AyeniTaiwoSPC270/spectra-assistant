import { execFileSync } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GENERAL_SECRET_PATH, resolveInside } from "../../packages/engine/src/paths.js";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const MAX_BODY = 64 * 1024;
const MAX_FILE = 200 * 1024;
const WEB_MODES = ["manual", "acceptEdits", "plan", "auto"];

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

function listFiles(root) {
  try {
    const out = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 * 1024 * 1024 });
    return out.toString("utf8").split("\0").filter(Boolean);
  } catch {
    const skip = new Set([".git", "node_modules", "dist", "build"]);
    const found = [];
    const walk = (dir, prefix) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (found.length >= 2000 || skip.has(entry.name)) continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
        else found.push(rel);
      }
    };
    try {
      walk(root, "");
    } catch {
      // An unreadable folder gives a shorter list, not an error.
    }
    return found;
  }
}

export async function startWebServer({ root, driverFactory, port = 0, token = randomBytes(24).toString("hex"), publicDir = PUBLIC }) {
  const listeners = new Set();
  const prompts = new Map();
  let nextPrompt = 1;
  let running = false;
  const history = [];

  const broadcast = (message) => {
    const line = `data: ${JSON.stringify(message)}\n\n`;
    for (const res of listeners) res.write(line);
  };

  const openPrompt = (type, payload) =>
    new Promise((resolve) => {
      const id = nextPrompt++;
      prompts.set(id, { id, type, payload, resolve });
      broadcast({ type: "prompt", prompt: { id, type, ...payload } });
    });

  const closePrompt = (id) => {
    prompts.delete(id);
    broadcast({ type: "prompt_closed", id });
  };

  const front = {
    approve: ({ tool, args }) => openPrompt("approval", { tool, args }),
    ask: (questions) => openPrompt("question", { questions }),
    reviewPlan: (plan) => openPrompt("plan", { plan }),
    onText: (delta) => broadcast({ type: "text", delta }),
    onEvent: (event) => {
      history.push(event);
      if (history.length > 500) history.shift();
      broadcast({ type: "event", event });
    },
  };
  const driver = driverFactory(front);
  const currentPrompt = () => {
    const first = prompts.values().next().value;
    return first ? { id: first.id, type: first.type, ...first.payload } : null;
  };

  const send = (res, status, body, type = "application/json") => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) {
          reject(new Error("too large"));
          req.destroy();
        } else chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
        } catch {
          reject(new Error("bad json"));
        }
      });
    });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const listening = server.address().port;
    const hostOk = [`127.0.0.1:${listening}`, `localhost:${listening}`].includes(String(req.headers.host));
    if (!hostOk) return send(res, 403, { error: "bad host" });

    if (!url.pathname.startsWith("/api/")) {
      const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (!/^[\w.-]+$/.test(name) || !TYPES[path.extname(name)]) return send(res, 404, "not found", "text/plain");
      try {
        return send(res, 200, readFileSync(path.join(publicDir, name), "utf8"), TYPES[path.extname(name)]);
      } catch {
        return send(res, 404, "not found", "text/plain");
      }
    }

    // A browser EventSource cannot set headers, so the event stream alone may carry the token in its query.
    const supplied = req.headers["x-spectra-token"] ?? (req.method === "GET" && url.pathname === "/api/events" ? url.searchParams.get("token") : "") ?? "";
    if (!safeEqual(supplied, token)) return send(res, 403, { error: "bad token" });
    const origin = req.headers.origin;
    if (origin && ![`http://127.0.0.1:${listening}`, `http://localhost:${listening}`].includes(origin)) return send(res, 403, { error: "bad origin" });

    try {
      if (req.method === "GET" && url.pathname === "/api/state")
        return send(res, 200, { root, mode: driver.mode, label: driver.label ?? "", running, history: history.slice(-200), prompt: currentPrompt(), preview: driver.preview?.snapshot() ?? null });

      if (req.method === "GET" && url.pathname === "/api/preview") {
        const shot = driver.preview?.snapshot() ?? { state: "idle", url: null, kind: null, reason: "" };
        return send(res, 200, { ...shot, log: driver.preview?.logTail(200) ?? [] });
      }

      if (req.method === "GET" && url.pathname === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(": connected\n\n");
        listeners.add(res);
        req.on("close", () => listeners.delete(res));
        return undefined;
      }

      if (req.method === "GET" && url.pathname === "/api/files")
        return send(res, 200, { files: listFiles(root).filter((file) => !GENERAL_SECRET_PATH.test(file)).slice(0, 2000) });

      if (req.method === "GET" && url.pathname === "/api/file") {
        const at = resolveInside(root, url.searchParams.get("path"), { secretPattern: GENERAL_SECRET_PATH });
        if (!at.ok) return send(res, 400, { error: at.message });
        const stat = statSync(at.path);
        if (!stat.isFile()) return send(res, 400, { error: "not a file" });
        const text = readFileSync(at.path, "utf8");
        return send(res, 200, { path: at.relative, text: text.slice(0, MAX_FILE), truncated: text.length > MAX_FILE });
      }

      if (req.method === "GET" && url.pathname === "/api/diff") {
        let diff = "";
        try {
          diff = execFileSync("git", ["--no-pager", "diff"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 * 1024 * 1024 }).toString("utf8");
        } catch {
          // Not a git repository: an empty diff is the honest answer.
        }
        return send(res, 200, { stat: driver.diffStat(), diff: diff.slice(0, MAX_FILE) });
      }

      if (req.method === "POST") {
        const body = await readBody(req);
        if (url.pathname === "/api/message") {
          const text = String(body.text ?? "").trim();
          if (!text) return send(res, 400, { error: "text is required" });
          if (running) return send(res, 409, { error: "a turn is already running" });
          running = true;
          broadcast({ type: "turn_start" });
          driver
            .send(text, { yolo: Boolean(body.yolo) })
            .then((result) => broadcast({ type: "turn_done", result: { status: result.status, text: result.text, verifyState: result.verifyState, flow: result.flow } }))
            .catch((error) => broadcast({ type: "turn_done", result: { status: "failed", text: String(error?.message ?? error), verifyState: "none" } }))
            .finally(() => {
              running = false;
              broadcast({ type: "mode", mode: driver.mode });
            });
          return send(res, 202, { ok: true });
        }
        if (url.pathname === "/api/stop") {
          driver.stop();
          for (const prompt of [...prompts.values()]) {
            prompt.resolve(prompt.type === "approval" ? false : prompt.type === "plan" ? { decision: "cancel" } : null);
            closePrompt(prompt.id);
          }
          return send(res, 200, { ok: true });
        }
        if (url.pathname === "/api/preview/stop") {
          driver.preview?.stop();
          return send(res, 200, { ok: true });
        }
        if (url.pathname === "/api/mode") {
          if (!WEB_MODES.includes(body.mode)) return send(res, 400, { error: `mode must be one of ${WEB_MODES.join(", ")}` });
          driver.setMode(body.mode);
          broadcast({ type: "mode", mode: body.mode });
          return send(res, 200, { ok: true });
        }
        const match = /^\/api\/prompt\/(\d+)$/.exec(url.pathname);
        if (match) {
          const prompt = prompts.get(Number(match[1]));
          if (!prompt) return send(res, 404, { error: "that question is no longer open" });
          if (prompt.type === "question") prompt.resolve(Array.isArray(body.answers) ? body.answers : null);
          else if (prompt.type === "plan") prompt.resolve({ decision: ["approve", "edit", "cancel"].includes(body.decision) ? body.decision : "cancel", feedback: body.feedback });
          else prompt.resolve(body.allow === "always" ? "always" : body.allow === "yes");
          closePrompt(prompt.id);
          return send(res, 200, { ok: true });
        }
      }
      return send(res, 404, { error: "not found" });
    } catch (error) {
      return send(res, 400, { error: String(error?.message ?? error) });
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const actual = server.address().port;
  return {
    port: actual,
    token,
    url: `http://127.0.0.1:${actual}`,
    async close() {
      for (const res of listeners) res.end();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
