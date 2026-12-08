import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createLspClient } from "./client.js";

export const IDLE_MS = 10 * 60_000;

/** Which manifest implies which language server, in the order they are tried. */
const CANDIDATES = [
  { language: "typescript", command: "typescript-language-server", args: ["--stdio"], manifests: ["tsconfig.json", "jsconfig.json"], packageMentions: "typescript" },
  { language: "python", command: "pyright-langserver", args: ["--stdio"], manifests: ["pyproject.toml", "setup.py", "requirements.txt"], fallback: { command: "pylsp", args: [] } },
  { language: "go", command: "gopls", args: [], manifests: ["go.mod"] },
  { language: "rust", command: "rust-analyzer", args: [], manifests: ["Cargo.toml"] },
];

/** True when a program of that name is on PATH. Nothing is ever installed to make it so. */
export function onPath(binary, env = process.env, exists = existsSync) {
  const dirs = String(env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  const extensions = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  return dirs.some((dir) => extensions.some((ext) => exists(path.join(dir, `${binary}${ext}`))));
}

/**
 * The server for a repository, or null. Both halves have to be true: the repository declares the
 * language, and the binary is on PATH. A manifest without a binary means no tools, not tools that fail.
 */
export function detect({ files = [], readFile = () => "", which = onPath, overrides = {} }) {
  const names = new Set(files.filter((file) => !file.includes("/")));
  for (const candidate of CANDIDATES) {
    let declared = candidate.manifests.some((manifest) => names.has(manifest));
    if (!declared && candidate.packageMentions && names.has("package.json")) {
      try {
        declared = String(readFile("package.json")).includes(`"${candidate.packageMentions}"`);
      } catch {
        declared = false;
      }
    }
    if (!declared) continue;
    const override = overrides[candidate.language];
    const options = [
      ...(override?.command ? [{ command: override.command, args: Array.isArray(override.args) ? override.args : [] }] : []),
      { command: candidate.command, args: candidate.args },
      ...(candidate.fallback ? [candidate.fallback] : []),
    ];
    const found = options.find((option) => which(option.command));
    if (found) return { language: candidate.language, command: found.command, args: found.args };
  }
  return null;
}

/**
 * At most one language server, started on the first symbol request and closed after ten idle
 * minutes or when the session ends. Off unless it was asked for: a TypeScript server is a few
 * hundred megabytes on a machine with one core, which is a decision and not a default.
 */
export function createServerManager({
  enabled = false,
  root,
  files = [],
  readFile = (name) => readFileSync(path.join(root, name), "utf8"),
  which = onPath,
  overrides = {},
  createClient = createLspClient,
  clock = Date.now,
  idleMs = IDLE_MS,
}) {
  const server = enabled ? detect({ files, readFile, which, overrides }) : null;
  let client = null;
  let starting = null;
  let lastUsed = 0;

  async function close() {
    const closing = client;
    client = null;
    starting = null;
    if (closing) await closing.close();
  }

  return {
    available: Boolean(server),
    language: server?.language ?? null,

    /** The live client, starting the server if there is none. Concurrent callers share one start. */
    async ensure() {
      if (!server) return { ok: false, code: "LSP_OFF" };
      if (client && !client.closed) {
        lastUsed = clock();
        return { ok: true, client, language: server.language };
      }
      client = null;
      if (!starting) {
        starting = (async () => {
          const next = createClient({ command: server.command, args: server.args, rootUri: pathToFileURL(root).href });
          const ready = await next.initialize();
          if (!ready.ok) {
            await next.close();
            return ready;
          }
          client = next;
          return { ok: true };
        })().finally(() => {
          starting = null;
        });
      }
      const outcome = await starting;
      if (!outcome.ok) return { ok: false, code: outcome.code ?? "LSP_FAILED" };
      lastUsed = clock();
      return { ok: true, client, language: server.language };
    },

    /** Called at turn boundaries: closes the server once it has been idle long enough. */
    async sweep() {
      if (client && clock() - lastUsed >= idleMs) {
        await close();
        return true;
      }
      return false;
    },

    /** Forget the server; the next symbol request starts a fresh one. */
    restart: close,
    close,

    status() {
      return {
        enabled: Boolean(enabled),
        available: Boolean(server),
        language: server?.language ?? null,
        command: server?.command ?? null,
        running: Boolean(client && !client.closed),
        idleMs: client ? Math.max(0, clock() - lastUsed) : null,
      };
    },
  };
}
