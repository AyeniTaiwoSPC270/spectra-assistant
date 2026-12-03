import { PROVIDERS, listConnections } from "../connections.js";
import { APP_INFO } from "../rules.js";

/**
 * What the Control and Connect-apps screens read: the rules, the apps with how far she may go in
 * each, and a short list of what happened. All of it is derived; nothing here writes.
 */

const SCOPE = "Rules apply to tasks and routines. A plain chat message keeps its own approvals.";

export function buildRules(rules) {
  return { classes: rules.list(), scope: SCOPE };
}

const text = (value) => String(value ?? "").trim();

/** Whether an app is usable at all, and how: an account she is signed in to, the server's own config, or MCP. */
function standing(appId, { env, connected }) {
  const provider = APP_INFO[appId]?.provider ?? null;
  if (provider && connected.has(provider)) return { connected: true, via: "connection" };
  if (appId === "mail") return text(env.MAIL_IMAP_HOST) && text(env.MAIL_IMAP_USER) ? { connected: true, via: "env" } : { connected: false, via: "env" };
  if (provider) {
    const names = PROVIDERS[provider] ? Object.values(PROVIDERS[provider].env) : [];
    return names.some((name) => text(env[name])) ? { connected: true, via: "env" } : { connected: false, via: "connection" };
  }
  if (appId === "browser") return { connected: Boolean(text(env.SPECTRA_BROWSER_TOKEN)), via: "builtin" };
  return { connected: true, via: "builtin" };
}

export function buildApps({ db, env = process.env, rules, mcpServers = [] } = {}) {
  const connected = new Set(listConnections(db).map((row) => row.provider));
  const tokenEntry = (provider) => Boolean(provider && PROVIDERS[provider] && Object.keys(PROVIDERS[provider].env).includes("token"));
  const items = Object.entries(APP_INFO).map(([id, info]) => ({
    id,
    label: info.label,
    ...standing(id, { env, connected }),
    ceiling: rules.ceilingFor(id),
    provider: info.provider,
    tokenEntry: tokenEntry(info.provider),
  }));
  for (const server of mcpServers) {
    const id = `mcp:${server}`;
    items.push({ id, label: `${server} (connected app)`, connected: true, via: "mcp", ceiling: rules.ceilingFor(id), provider: null, tokenEntry: false });
  }
  return { items };
}

// The events the Activity list shows, with the kind each belongs to. Nothing outside this list is
// ever returned, so a new audit event cannot leak into the phone by accident.
const KINDS = {
  run_action_requested: "asked",
  run_action_approved: "approved",
  run_action_rejected: "refused",
  run_action_executed: "ran",
  run_action_failed: "failed",
  rules_changed: "changed",
  ceiling_changed: "changed",
  app_paused: "paused",
  app_resumed: "paused",
  memories_reset: "reset",
  everything_reset: "reset",
  share_received: "shared",
  library_deleted: "deleted",
};

const CLASS_LABELS = {
  read: "read something",
  internal: "keep her own notes",
  draft: "draft something",
  write_local_files: "make a file",
  send_message: "send a message",
  send_email: "send an email",
  calendar_write: "change your calendar",
  shell_command: "run a command",
  git_push: "push code",
  browser_action_with_login: "act in her browser while signed in",
  payment: "pay for something",
  external_mcp_write: "change something in a connected app",
  self_change: "change her own rules or memory",
};

const MODE_WORDS = { free: "act freely", ask: "ask first", handoff: "hand off" };
const CEILING_WORDS = { read: "read only", draft: "draft only", ask: "ask first", act: "act" };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function parse(detail) {
  try {
    return detail ? JSON.parse(detail) : {};
  } catch {
    return {};
  }
}

/** One line for one audit row, built only from classes, modes and counts. */
export function describe(event, detail) {
  const what = CLASS_LABELS[detail.actionClass] || "do something";
  switch (event) {
    case "run_action_requested":
      return `She asked to ${what}.`;
    case "run_action_approved":
      return `You said yes to: ${what}.`;
    case "run_action_rejected":
      return `You said no to: ${what}.`;
    case "run_action_executed":
      return "An approved action was done.";
    case "run_action_failed":
      return "An approved action did not work.";
    case "rules_changed":
      return `You set "${CLASS_LABELS[detail.actionClass] || "an action"}" to ${MODE_WORDS[detail.mode] || "a new setting"}.`;
    case "ceiling_changed":
      return `You set ${String(detail.app || "an app").replace(/^mcp:/, "")} to ${CEILING_WORDS[detail.ceiling] || "a new level"}.`;
    case "app_paused":
      return detail.runs ? `You paused her and ${plural(detail.runs, "task", "tasks")} stopped.` : "You paused her.";
    case "app_resumed":
      return detail.runs ? `You turned her back on and ${plural(detail.runs, "task", "tasks")} went on.` : "You turned her back on.";
    case "memories_reset":
      return `You made her forget what she had learned (${plural(Number(detail.memories) || 0, "fact", "facts")}).`;
    case "everything_reset":
      return "You reset everything she had learned and set up.";
    case "share_received":
      return `You sent her ${detail.kind === "image" ? "a picture" : detail.kind === "audio" ? "a voice message" : detail.kind === "file" ? "a file" : "something"}.`;
    case "library_deleted":
      return "You deleted something from the Library.";
    default:
      return "Something changed.";
  }
}

export function buildActivity(db, { before = null, limit = 30 } = {}) {
  const names = Object.keys(KINDS);
  const marks = names.map(() => "?").join(",");
  const size = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const rows = db
    .prepare(`SELECT id, ts, event, detail FROM audit_log WHERE event IN (${marks}) AND id < ? ORDER BY id DESC LIMIT ?`)
    .all(...names, before === null || before === undefined ? Number.MAX_SAFE_INTEGER : Number(before), size + 1);
  const page = rows.slice(0, size);
  return {
    items: page.map((row) => ({ id: row.id, ts: row.ts, kind: KINDS[row.event], text: describe(row.event, parse(row.detail)) })),
    hasMore: rows.length > size,
  };
}
