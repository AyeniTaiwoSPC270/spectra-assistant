// Per-repository state the owner sets from chat: whether hooks may run, and a skill queued for the next goal.
export const HOOKS_KEY = "code:hooks";
export const SKILL_KEY = "code:skill";
export const MCP_KEY = "code:mcp";

const LSP_LANGUAGES = ["typescript", "python", "go", "rust"];
const HOOK_EVENTS = ["preTool", "preCommand", "postEdit", "onStop"];
const MAX_HOOKS_PER_EVENT = 5;
const MAX_COMMAND = 500;

function readHookList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((hook) => hook && typeof hook.command === "string" && hook.command.trim())
    .slice(0, MAX_HOOKS_PER_EVENT)
    .map((hook) => ({
      command: hook.command.trim().slice(0, MAX_COMMAND),
      ...(hook.blocking === true ? { blocking: true } : {}),
      ...(Number.isFinite(Number(hook.timeoutSeconds)) && Number(hook.timeoutSeconds) > 0 ? { timeoutSeconds: Number(hook.timeoutSeconds) } : {}),
    }));
}

/**
 * The `hooks` and `mcp` blocks of `.spectra/code.json`. Anything unusable reads as absent, so a broken
 * file switches nothing on: no hooks, and MCP off. (The permission lists are read by readRules.)
 */
export function readRepoConfig(text) {
  const empty = { hooks: {}, mcp: { enabled: false, readOnly: [] }, lsp: {} };
  if (typeof text !== "string" || !text.trim()) return empty;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return empty;
  }
  const hooks = {};
  for (const event of HOOK_EVENTS) {
    const list = readHookList(parsed?.hooks?.[event]);
    if (list.length) hooks[event] = list;
  }
  const readOnly = Array.isArray(parsed?.mcp?.readOnly) ? parsed.mcp.readOnly.filter((name) => typeof name === "string" && name.trim()).map((name) => name.trim()) : [];
  // A server override names a program that must already be on PATH; nothing is installed to satisfy it.
  const lsp = {};
  for (const language of LSP_LANGUAGES) {
    const entry = parsed?.lsp?.[language];
    if (entry && typeof entry.command === "string" && /^[A-Za-z0-9._-]{1,60}$/.test(entry.command.trim()))
      lsp[language] = { command: entry.command.trim(), args: Array.isArray(entry.args) ? entry.args.filter((arg) => typeof arg === "string").slice(0, 10) : [] };
  }
  return { hooks, mcp: { enabled: parsed?.mcp?.enabled === true, readOnly }, lsp };
}
