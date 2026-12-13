import { readFileSync } from "node:fs";
import path from "node:path";

const MAX_REFERENCES = 50;
const MAX_HOVER = 1_000;
const MAX_SYMBOLS = 100;
const MAX_DIAGNOSTICS = 10;
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2, hint: 3 };

const LANGUAGE_IDS = {
  ".ts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".jsx": "javascriptreact", ".mjs": "javascript", ".cjs": "javascript",
  ".py": "python", ".go": "go", ".rs": "rust", ".json": "json",
};
export const languageIdFor = (file) => LANGUAGE_IDS[path.extname(file).toLowerCase()] ?? "plaintext";

const position = {
  path: { type: "string", description: "Path relative to the repository root." },
  line: { type: "integer", minimum: 1, description: "Line number, counting from 1." },
  column: { type: "integer", minimum: 1, description: "Column, counting from 1. Defaults to 1." },
};
const positional = (name, description) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties: { ...position }, required: ["path", "line"], additionalProperties: false } },
});

export const lspToolDefinitions = [
  positional("lsp_definition", "Where the symbol at a position is defined, as path and line. Use it instead of searching for a name when the same name appears in many places."),
  positional("lsp_references", "Every place the symbol at a position is used, as path and line, at most 50."),
  positional("lsp_hover", "The type signature and doc comment for the symbol at a position."),
  {
    type: "function",
    function: {
      name: "lsp_symbols",
      description: "The symbols in one file, or those across the repository matching a name when no path is given. At most 100.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "A file, for its own symbols." }, query: { type: "string", description: "A name to look for across the repository." } },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "lsp_diagnostics",
      description: "The errors and warnings the language server reports for a file, the first ten as `line: severity: message`.",
      parameters: { type: "object", properties: { path: position.path }, required: ["path"], additionalProperties: false },
    },
  },
];

/** `line: severity: message`, errors first, at most ten. A type error is information, never a block. */
export function formatDiagnostics(list) {
  return [...list]
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || a.line - b.line)
    .slice(0, MAX_DIAGNOSTICS)
    .map((entry) => `${entry.line}: ${entry.severity}: ${entry.message}`);
}

/**
 * The five symbol tools over one language server. Every path goes through the repository jail
 * first, the server is only started when a tool is actually used, and a file is sent to it the
 * first time it is touched.
 */
export function createLspTools({ root, manager, resolveInside, readText = (file) => readFileSync(file, "utf8") }) {
  const opened = new WeakMap(); // client -> Set of relative paths already sent

  async function open(relative, absolute) {
    const ready = await manager.ensure();
    if (!ready.ok) return ready;
    const seen = opened.get(ready.client) ?? new Set();
    opened.set(ready.client, seen);
    if (relative && !seen.has(relative)) {
      let text;
      try {
        text = readText(absolute);
      } catch {
        return { ok: false, code: "NOT_FOUND", message: `${relative} does not exist.` };
      }
      ready.client.didOpen({ path: relative, text, languageId: languageIdFor(relative) });
      seen.add(relative);
    }
    return ready;
  }

  const refusal = (answer) => ({ ok: false, code: answer.code ?? "LSP_FAILED", message: answer.message ?? (answer.code === "LSP_TIMEOUT" ? "The language server did not answer in time." : "The language server could not answer that.") });

  async function positioned(method, args, finish) {
    if (!manager.available) return { ok: false, code: "LSP_OFF", message: "No language server is available for this repository." };
    const at = resolveInside(root, args?.path);
    if (!at.ok) return at;
    const line = Number(args?.line);
    if (!Number.isInteger(line) || line < 1) return { ok: false, code: "BAD_ARGS", message: "line must be a number from 1." };
    const column = Number.isInteger(Number(args?.column)) && Number(args.column) >= 1 ? Number(args.column) : 1;
    const ready = await open(at.relative, at.path);
    if (!ready.ok) return ready.message ? ready : refusal(ready);
    const answer = await ready.client[method](at.relative, line, column);
    return answer.ok ? finish(answer) : refusal(answer);
  }

  const handlers = {
    lsp_definition: (args) => positioned("definition", args, (answer) => ({ ok: true, locations: answer.locations })),
    lsp_references: (args) =>
      positioned("references", args, (answer) => ({ ok: true, locations: answer.locations.slice(0, MAX_REFERENCES), truncated: answer.locations.length > MAX_REFERENCES || Boolean(answer.truncated) })),
    lsp_hover: (args) => positioned("hover", args, (answer) => ({ ok: true, text: answer.text.length > MAX_HOVER ? `${answer.text.slice(0, MAX_HOVER - 1)}…` : answer.text })),

    async lsp_symbols(args) {
      if (!manager.available) return { ok: false, code: "LSP_OFF", message: "No language server is available for this repository." };
      let at = null;
      if (args?.path) {
        at = resolveInside(root, args.path);
        if (!at.ok) return at;
      }
      const ready = await open(at?.relative ?? null, at?.path ?? null);
      if (!ready.ok) return ready.message ? ready : refusal(ready);
      const answer = await ready.client.symbols({ path: at?.relative ?? null, query: args?.query ?? "" });
      return answer.ok ? { ok: true, symbols: answer.symbols.slice(0, MAX_SYMBOLS) } : refusal(answer);
    },

    async lsp_diagnostics(args) {
      if (!manager.available) return { ok: false, code: "LSP_OFF", message: "No language server is available for this repository." };
      const at = resolveInside(root, args?.path);
      if (!at.ok) return at;
      const ready = await open(at.relative, at.path);
      if (!ready.ok) return ready.message ? ready : refusal(ready);
      const answer = await ready.client.diagnostics(at.relative, { waitMs: 1_500 });
      return answer.ok ? { ok: true, diagnostics: formatDiagnostics(answer.diagnostics), total: answer.diagnostics.length } : refusal(answer);
    },
  };

  return {
    definitions: manager.available ? lspToolDefinitions : [],
    names: lspToolDefinitions.map((tool) => tool.function.name),
    run(name, args = {}) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      return handler(args ?? {});
    },

    /**
     * After an edit: tell a server that is already running the new text and return its diagnostics as lines.
     * It never starts a server just to report on an edit, and never fails the edit.
     */
    async afterEdit({ relative, text }) {
      try {
        if (!manager.available || !manager.status().running) return [];
        const ready = await manager.ensure();
        if (!ready.ok) return [];
        const seen = opened.get(ready.client) ?? new Set();
        opened.set(ready.client, seen);
        if (seen.has(relative)) ready.client.didChange({ path: relative, text });
        else {
          ready.client.didOpen({ path: relative, text, languageId: languageIdFor(relative) });
          seen.add(relative);
        }
        const answer = await ready.client.diagnostics(relative, { waitMs: 1_500 });
        return answer.ok ? formatDiagnostics(answer.diagnostics) : [];
      } catch {
        return [];
      }
    },
  };
}
