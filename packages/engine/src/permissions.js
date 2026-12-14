import { classify } from "./shell.js";

export const MODES = ["manual", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"];
export const DEFAULT_MODE = "manual";
export const READ_TOOLS = new Set([
  "read_file", "glob", "grep", "use_skill", "notebook_read",
  // The symbol tools only look, so a plan may use them.
  "lsp_definition", "lsp_references", "lsp_hover", "lsp_symbols", "lsp_diagnostics",
]);
export const WRITE_TOOLS = new Set(["write_file", "edit_file", "apply_patch", "notebook_edit", "notebook_insert", "notebook_delete"]);
export const TODO_TOOL = "todo_write";
// A note about the repo changes no file and he can read and delete it, so it never needs asking.
export const NOTE_TOOL = "remember_note";
// Asking him a question and showing him a plan change nothing, so they never need a separate approval.
export const INTERVIEW_TOOLS = new Set(["ask_user", "submit_plan"]);
// Looking at the preview and stopping it change nothing he would mind, so they never ask. Starting one runs a process and does ask.
export const PREVIEW_LOOK_TOOLS = new Set(["preview_status", "stop_preview"]);

export function isMode(value) {
  return MODES.includes(String(value));
}

/** A glob where * stays inside one path segment and ** crosses them. */
export function globMatch(pattern, value) {
  const source = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(//g, ".*");
  return new RegExp(`^${source}$`).test(String(value));
}

/** Read `.spectra/code.json` text into rule lists; anything unusable grants nothing. */
export function readRules(text) {
  const empty = { deny: [], ask: [], allow: [] };
  if (typeof text !== "string" || !text.trim()) return empty;
  try {
    const parsed = JSON.parse(text);
    const permissions = parsed?.permissions ?? {};
    const list = (value) =>
      Array.isArray(value)
        ? value
            .filter((entry) => entry && typeof entry.tool === "string")
            .map((entry) => ({
              tool: entry.tool,
              ...(typeof entry.match === "string" ? { match: entry.match } : {}),
              ...(typeof entry.path === "string" ? { path: entry.path } : {}),
            }))
        : [];
    return { deny: list(permissions.deny), ask: list(permissions.ask), allow: list(permissions.allow) };
  } catch {
    return empty;
  }
}

function matches(entry, tool, { command, relative }) {
  if (!entry || entry.tool !== tool) return false;
  if (entry.match && !globMatch(entry.match, String(command ?? ""))) return false;
  if (entry.path && !globMatch(entry.path, String(relative ?? ""))) return false;
  return true;
}

/** MCP tools are named `<server>__<tool>`, the same shape toolGroups.js maps to its mcp group. */
export const isMcpTool = (tool) => /^[A-Za-z0-9_-]+__[A-Za-z0-9_.-]+$/.test(String(tool));
export const mcpServerOf = (tool) => String(tool).split("__")[0];

function byMode(mode, tool, command, classifyCommand, readOnlyServers = []) {
  if (READ_TOOLS.has(tool) || tool === TODO_TOOL || tool === NOTE_TOOL || INTERVIEW_TOOLS.has(tool) || PREVIEW_LOOK_TOOLS.has(tool)) return "run";
  if (mode === "plan") {
    if (tool === "run_command") return classifyCommand(command).verdict === "run" ? "run" : "deny";
    // A plan may look things up through a server the repository marked read-only, and nothing else.
    if (isMcpTool(tool) && readOnlyServers.includes(mcpServerOf(tool))) return "run";
    return "deny";
  }
  if (WRITE_TOOLS.has(tool)) return mode === "manual" ? "ask" : "run";
  if (tool === "run_command") {
    const verdict = classifyCommand(command).verdict;
    if (verdict === "never") return "deny";
    if (verdict === "run") return "run";
    if (mode === "bypassPermissions") return "run";
    if (mode === "dontAsk") return "deny";
    return "ask";
  }
  // Everything else (git_*, MCP tools) is as consequential as a command.
  return mode === "manual" || mode === "acceptEdits" ? "ask" : "run";
}

/**
 * What may happen without asking. Deny rules are checked before an approval could even be
 * offered, so no mode and no answer in a chat can talk the harness past them.
 */
export function decide({ mode = DEFAULT_MODE, tool, command = "", relative = "", rules = {}, classifyCommand = classify, readOnlyServers = [] }) {
  const active = isMode(mode) ? mode : DEFAULT_MODE;
  const context = { command, relative };
  const lists = { deny: rules?.deny ?? [], ask: rules?.ask ?? [], allow: rules?.allow ?? [] };
  if (lists.deny.some((entry) => matches(entry, tool, context))) return "deny";
  if (lists.ask.some((entry) => matches(entry, tool, context))) return active === "dontAsk" ? "deny" : "ask";
  if (lists.allow.some((entry) => matches(entry, tool, context))) return "run";
  return byMode(active, tool, command, classifyCommand, readOnlyServers);
}
