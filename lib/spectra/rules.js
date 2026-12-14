/**
 * The owner's standing rules: what she may do without asking, per kind of action, and how far
 * she may go in each app. The one action gate (`autonomy.js`) reads these; nothing else does,
 * and no model tool can write them. Only the owner, from the app, changes a row.
 *
 * This file imports nothing from `autonomy.js` (which imports this one), so the class lists
 * below are kept in step with `NEVER_AUTO` there by a test.
 */

export const MODES = ["free", "ask", "handoff"];
export const CEILINGS = ["read", "draft", "ask", "act"];
export const CEILING_RANK = Object.fromEntries(CEILINGS.map((ceiling, index) => [ceiling, index]));

/** The classes that may never be set to Act freely; shell, push, a logged-in browser and her own rules. */
export const LOCKED_FREE = ["shell_command", "git_push", "browser_action_with_login", "self_change"];

/** Payment is fixed at Hand off: she never pays. */
export const FIXED = ["payment"];

/** The classes the owner can set a rule for. Reading and her own bookkeeping touch nobody. */
export const CLASS_INFO = {
  draft: { label: "Draft something", mode: "free" },
  write_local_files: { label: "Make files and documents", mode: "free" },
  send_message: { label: "Send a message", mode: "ask" },
  send_email: { label: "Send an email", mode: "ask" },
  calendar_write: { label: "Change your calendar or reminders", mode: "ask" },
  external_mcp_write: { label: "Change something in a connected app", mode: "ask" },
  shell_command: { label: "Run a command on the server", mode: "ask" },
  git_push: { label: "Push code", mode: "ask" },
  browser_action_with_login: { label: "Act in her browser while signed in", mode: "ask" },
  self_change: { label: "Change her own rules or memory", mode: "ask" },
  payment: { label: "Pay for something", mode: "handoff" },
};

/** What a class needs from an app's ceiling. Everything not listed here needs the top step. */
export const NEEDS_LEVEL = { draft: "draft", write_local_files: "draft" };

export const APP_INFO = {
  mail: { label: "Mail", provider: null },
  calendar: { label: "Calendar", provider: "google" },
  messages: { label: "Messages", provider: null },
  github: { label: "GitHub", provider: "github" },
  notion: { label: "Notion", provider: "notion" },
  todoist: { label: "Todoist", provider: "todoist" },
  browser: { label: "Her browser", provider: null },
};

const TOOL_APP = {
  mail: ["read_email", "draft_email_reply", "inbox_unread", "inbox_recent", "search_mail"],
  calendar: ["agenda", "add_event", "add_reminder", "cancel_reminder", "calendar_events"],
  messages: [
    "post_message",
    "send_audio",
    "send_sticker",
    "react_to_message",
    "post_status",
    "post_channel",
    "create_channel",
    "add_channel",
    "follow_channel",
    "list_channels",
    "set_profile_picture",
    "send_task_result",
    "answer_guest_request",
    "draft_message",
  ],
  github: ["github_repo", "git_status", "git_diff", "git_branch", "git_clone", "git_push"],
  notion: ["notion_search", "notion_page"],
  todoist: ["todo_list"],
  browser: ["browse_page", "browse_act", "browse_screenshot", "hand_off"],
};
const APP_BY_TOOL = new Map(Object.entries(TOOL_APP).flatMap(([app, tools]) => tools.map((tool) => [tool, app])));

/** Which app a tool belongs to, or null when it belongs to none (so no ceiling applies). */
export function appForTool(name) {
  const tool = String(name || "");
  if (APP_BY_TOOL.has(tool)) return APP_BY_TOOL.get(tool);
  const split = tool.indexOf("__");
  if (split > 0) return `mcp:${tool.slice(0, split)}`;
  return null;
}

export function isKnownApp(id, mcpServers = []) {
  const app = String(id || "");
  return Object.hasOwn(APP_INFO, app) || mcpServers.some((server) => `mcp:${server}` === app);
}

export function createRules(db, { now = Date.now } = {}) {
  function ruleRow(actionClass) {
    return db.prepare("SELECT * FROM standing_rules WHERE action_class = ?").get(String(actionClass)) || null;
  }

  function modeFor(actionClass) {
    const info = CLASS_INFO[actionClass];
    if (!info) return "ask";
    if (FIXED.includes(actionClass)) return info.mode;
    return ruleRow(actionClass)?.mode || info.mode;
  }

  function setMode(actionClass, mode, at = now()) {
    if (!CLASS_INFO[actionClass]) return { ok: false, code: "UNKNOWN_CLASS" };
    if (!MODES.includes(mode)) return { ok: false, code: "INVALID_MODE" };
    if (FIXED.includes(actionClass)) return { ok: false, code: "LOCKED_CLASS" };
    if (mode === "free" && LOCKED_FREE.includes(actionClass)) return { ok: false, code: "LOCKED_CLASS" };
    db.prepare(
      `INSERT INTO standing_rules(action_class, mode, first_use_confirmed, updated_at) VALUES (?, ?, 0, ?)
       ON CONFLICT(action_class) DO UPDATE SET mode = excluded.mode, first_use_confirmed = 0, updated_at = excluded.updated_at`,
    ).run(actionClass, mode, Number(at));
    return { ok: true, id: actionClass, mode };
  }

  function confirmFirstUse(actionClass) {
    db.prepare("UPDATE standing_rules SET first_use_confirmed = 1 WHERE action_class = ?").run(String(actionClass));
  }

  function ceilingFor(appId) {
    const row = db.prepare("SELECT ceiling FROM app_ceilings WHERE app = ?").get(String(appId));
    return row?.ceiling || "act";
  }

  function setCeiling(appId, ceiling, at = now()) {
    if (!CEILINGS.includes(ceiling)) return { ok: false, code: "INVALID_CEILING" };
    db.prepare(
      `INSERT INTO app_ceilings(app, ceiling, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(app) DO UPDATE SET ceiling = excluded.ceiling, updated_at = excluded.updated_at`,
    ).run(String(appId), ceiling, Number(at));
    return { ok: true, id: String(appId), ceiling };
  }

  /** Every rule-able class with its current mode, for the Control screen. */
  function list() {
    return Object.entries(CLASS_INFO).map(([id, info]) => ({
      id,
      label: info.label,
      mode: modeFor(id),
      locked: LOCKED_FREE.includes(id) || FIXED.includes(id),
      canFree: !LOCKED_FREE.includes(id) && !FIXED.includes(id),
      // Nothing about this one can be changed at all, so the app shows no choices for it.
      fixed: FIXED.includes(id),
      note: FIXED.includes(id)
        ? "She never pays. She gets it ready and you tap."
        : LOCKED_FREE.includes(id)
          ? "Always asks. You can make it stricter but never looser."
          : null,
    }));
  }

  return { ruleRow, modeFor, setMode, confirmFirstUse, ceilingFor, setCeiling, list };
}
