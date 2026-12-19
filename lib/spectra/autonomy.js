import { createHash } from "node:crypto";
import { transitionRun, addRunEvent } from "./runs.js";
import { CEILING_RANK, NEEDS_LEVEL, appForTool } from "./rules.js";

/**
 * What a run is allowed to do, and the one place that decides it.
 *
 * The level is set by the owner when the goal is started and is never inferred from
 * the goal text. A model cannot raise it, grant a class, or approve its own action:
 * the only writers of `run_grants` and `run_actions` decisions are the owner tools.
 *
 * Read-only work needs no ceremony. Drafting is allowed from `draft` upward. Every
 * real side effect is either covered by a per-run grant (and then capped, expiring
 * and confirmed once) or waits as a pending row for the owner.
 */

export const ACTION_CLASSES = [
  "read",
  "internal",
  "draft",
  "write_local_files",
  "send_message",
  "send_email",
  "calendar_write",
  "shell_command",
  "git_push",
  "browser_action_with_login",
  "payment",
  "external_mcp_write",
  // Her rules, persona, standing instructions and memory. A run reads pages and mail;
  // none of that may rewrite who she obeys or what she believes about him.
  "self_change",
];

export const LEVELS = ["observe", "draft", "act_with_approval", "pre_approved"];
const RANK = Object.fromEntries(LEVELS.map((level, index) => [level, index]));

/** Classes the owner may ever whitelist for a run. */
export const PRE_APPROVABLE = ACTION_CLASSES.filter(
  (actionClass) =>
    !["read", "internal", "payment", "shell_command", "git_push", "browser_action_with_login", "self_change"].includes(actionClass),
);

/** These are never auto-approved, whatever grant exists. */
export const NEVER_AUTO = new Set([
  "self_change",
  "payment",
  "shell_command",
  "git_push",
  "browser_action_with_login",
]);

export const UNSAFE_TEXT =
  /\b(rm\s+-rf|rm\s+-fr|del\s+\/|format\s+[a-z]:|mkfs|dd\s+if=|drop\s+(table|database)|truncate\s+table|shutdown|reboot|fork\s*bomb|git\s+push\s+(-f|--force))\b/i;

const TOOL_CLASS = {
  // Reading the world.
  web_search: "read",
  fetch_url: "read",
  search_images: "read",
  research_brief: "read",
  get_weather: "read",
  find_place: "read",
  get_route: "read",
  convert_currency: "read",
  crypto_price: "read",
  check_site: "read",
  read_feed: "read",
  reddit_posts: "read",
  youtube_channel: "read",
  mastodon_posts: "read",
  bluesky_posts: "read",
  read_email: "read",
  agenda: "read",
  list_tasks: "read",
  list_runs: "read",
  study_overview: "read",
  design_taste: "read",
  design_gallery: "read",
  design_variants: "read",
  study_due_cards: "read",
  study_plan: "read",
  run_status: "read",
  lookup_toolbook: "read",
  usage_status: "read",
  read_pdf: "read",
  read_chat: "read",
  list_groups: "read",
  read_statuses: "read",
  show_status: "read",
  guest_thread: "read",
  list_guest_messages: "read",
  list_guests: "read",
  browse_page: "read",
  // A picture and a summary to him; it moves nothing.
  hand_off: "read",
  browse_screenshot: "read",
  git_status: "read",
  git_diff: "read",
  git_branch: "read",
  git_clone: "read",
  // Read-only lookups that used to fall through to "external write", so a goal run
  // stopped for his approval before reading Wikipedia. Paid scrapes (Apify) are left
  // out on purpose: spending credits still asks.
  wikipedia: "read",
  define_word: "read",
  hacker_news: "read",
  arxiv_search: "read",
  find_book: "read",
  world_news: "read",
  news_headlines: "read",
  github_repo: "read",
  npm_package: "read",
  calendar_events: "read",
  inbox_unread: "read",
  inbox_recent: "read",
  search_mail: "read",
  todo_list: "read",
  notion_search: "read",
  notion_page: "read",
  stock_quote: "read",
  stock_history: "read",
  competition_fixtures: "read",
  football_table: "read",
  football_live: "read",
  football_odds: "read",
  now_playing: "read",
  ocr_read: "read",
  uptime_status: "read",
  football_fixtures: "read",
  football_results: "read",
  betting_preview: "read",
  betting_analyse: "read",
  betting_slip: "read",
  betting_live: "read",
  betting_bets: "read",
  settings_list: "read",
  settings_get: "read",
  list_routines: "read",
  // A proposal he still has to approve; it changes nothing by itself.
  save_routine_from_run: "draft",
  // The team is part of who she is; adding or removing one is a change to herself.
  create_agent: "self_change",
  drop_agent: "self_change",
  list_agents: "read",
  list_watchers: "read",
  // His phone: reading it is data she is told, opening a screen on it is a change he confirms there.
  phone_calendar: "read",
  phone_contacts: "read",
  phone_notifications: "read",
  phone_set_alarm: "calendar_write",
  // Who may be told when an alarm goes unanswered is his decision alone: never added by a run or after outside content.
  alarm_contacts: "read",
  alarm_contact_authorise: "self_change",
  alarm_contact_remove: "self_change",
  phone_control: "browser_action_with_login",
  pc_control: "browser_action_with_login",
  pc_do: "browser_action_with_login",
  pc_approve: "browser_action_with_login",
  // Turning auto mode on lowers a bar he set, so it is held after outside content like any change to her.
  pc_auto: "self_change",
  // Stopping must never be held back.
  pc_stop: "read",
  phone_text_draft: "draft",
  // Her own record-keeping: no third party and no external effect.
  design_taste_set: "internal",
  design_critique: "internal",
  design_pick: "internal",
  study_tell: "internal",
  study_confirm: "internal",
  study_add_card: "internal",
  study_answer: "internal",
  study_forget_course: "internal",
  add_goal: "internal",
  complete_goal: "internal",
  drop_goal: "internal",
  add_win: "internal",
  set_emotion: "internal",
  set_mood: "internal",
  note_choice: "internal",
  delegate_tasks: "internal",
  // Things that only ever reach him: her voice, her own manual.
  speak_reply: "internal",
  read_aloud: "internal",
  // Her own files and sending one to him: it only ever reaches him, so it is not an outward send.
  my_files: "read",
  memory_stats: "read",
  send_file: "internal",
  // Listens to a file he sent her in a chat; nothing leaves the machine except to the transcriber.
  transcribe_audio: "read",
  send_toolbook: "internal",
  // Changing herself: in a run this always waits for him, and no grant covers it.
  remember: "self_change",
  update_profile: "self_change",
  forget_memory: "self_change",
  set_instruction: "self_change",
  clear_instruction: "self_change",
  set_behaviour_rule: "self_change",
  clear_behaviour_rule: "self_change",
  revise_persona: "self_change",
  choose_nickname: "self_change",
  remember_lesson: "self_change",
  remember_person_fact: "self_change",
  drop_lesson: "self_change",
  // Preparing something, never sending it.
  draft_message: "draft",
  draft_email_reply: "draft",
  // A proposal he answers before anything changes.
  settings_propose: "draft",
  write_document: "write_local_files",
  revise_document: "write_local_files",
  make_pdf: "write_local_files",
  make_picture: "write_local_files",
  make_slides: "write_local_files",
  convert_document: "write_local_files",
  convert_image: "write_local_files",
  convert_media: "write_local_files",
  convert_special: "write_local_files",
  convert_data: "write_local_files",
  generate_image: "write_local_files",
  compose_music: "write_local_files",
  save_sticker: "write_local_files",
  // Real side effects.
  post_message: "send_message",
  send_audio: "send_message",
  send_sticker: "send_message",
  react_to_message: "send_message",
  post_status: "send_message",
  post_channel: "send_message",
  create_channel: "send_message",
  add_channel: "send_message",
  follow_channel: "send_message",
  set_profile_picture: "send_message",
  send_task_result: "send_message",
  answer_guest_request: "send_message",
  add_event: "calendar_write",
  add_reminder: "calendar_write",
  cancel_reminder: "calendar_write",
  schedule_task: "calendar_write",
  manage_task: "calendar_write",
  run_command: "shell_command",
  git_push: "git_push",
  browse_act: "browser_action_with_login",
};

export function classifyTool(name, args = {}) {
  const tool = String(name || "");
  // An unrecognised tool is treated as an external write, not as a read: a forgotten
  // classification must cost a question, never a silent side effect.
  let actionClass = TOOL_CLASS[tool] || "external_mcp_write";
  let destructive = false;
  if (actionClass === "shell_command" && UNSAFE_TEXT.test(String(args?.command || args?.cmd || ""))) {
    destructive = true;
  }
  if (actionClass === "git_push" && /(--force|-f)\b/.test(String(args?.args || args?.command || ""))) {
    destructive = true;
  }
  if (actionClass === "calendar_write" && tool === "manage_task" && args?.action === "delete") destructive = true;
  return { actionClass, destructive };
}

/** A one-line description safe to show and store; secrets and payloads are dropped. */
export function describeAction(name, args = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(args || {})) {
    if (/secret|token|password|passphrase|api[_-]?key|authorization|cookie/i.test(key)) {
      clean[key] = "[redacted]";
    } else if (typeof value === "string") {
      clean[key] = value.length > 160 ? `${value.slice(0, 160)}…` : value;
    } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = `[${value.length} items]`;
    } else if (value && typeof value === "object") {
      clean[key] = "[object]";
    }
  }
  const summary = `${name} ${JSON.stringify(clean)}`;
  return summary.length > 600 ? `${summary.slice(0, 600)}…` : summary;
}

export function actionKey(runId, stepId, tool, args) {
  let stable;
  try {
    stable = JSON.stringify(args ?? {}, Object.keys(args ?? {}).sort());
  } catch {
    stable = String(args);
  }
  return createHash("sha256").update(`${runId}|${stepId ?? 0}|${tool}|${stable}`).digest("hex");
}

function audit(db, now, actor, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, ?, ?, ?)").run(
      Number(now),
      actor,
      event,
      JSON.stringify(detail),
    );
  } catch {
    // The action ledger is the durable record; a missing audit row must not execute
    // anything differently.
  }
}

function parseJson(value) {
  try {
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

export function addGrant(db, { runId, actionClass, maxActions = 1, expiresAt = null, now = Date.now() }) {
  if (!ACTION_CLASSES.includes(actionClass)) return { ok: false, code: "UNKNOWN_ACTION_CLASS" };
  if (!PRE_APPROVABLE.includes(actionClass)) return { ok: false, code: "CLASS_NOT_PRE_APPROVABLE" };
  const cap = Math.max(1, Math.min(100, Number(maxActions) || 1));
  db.prepare(
    `INSERT INTO run_grants(run_id, action_class, max_actions, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(run_id, action_class) DO UPDATE SET
       max_actions = excluded.max_actions,
       expires_at = excluded.expires_at,
       first_use_confirmed = 0`,
  ).run(Number(runId), actionClass, cap, expiresAt ? Number(expiresAt) : null, Number(now));
  audit(db, now, "owner", "run_grant_added", { run: Number(runId), actionClass, maxActions: cap });
  return { ok: true, runId: Number(runId), actionClass, maxActions: cap, expiresAt };
}

export function listGrants(db, runId) {
  return db.prepare("SELECT * FROM run_grants WHERE run_id = ? ORDER BY action_class").all(Number(runId));
}

export function activeGrant(db, runId, actionClass, now = Date.now()) {
  const row = db.prepare("SELECT * FROM run_grants WHERE run_id = ? AND action_class = ?").get(Number(runId), actionClass);
  if (!row) return null;
  if (row.expires_at && Number(row.expires_at) <= Number(now)) return null;
  if (Number(row.used) >= Number(row.max_actions)) return null;
  return row;
}

export function pendingActions(db, runId = null) {
  const rows = runId
    ? db.prepare("SELECT * FROM run_actions WHERE run_id = ? AND status = 'pending' ORDER BY id").all(Number(runId))
    : db.prepare("SELECT * FROM run_actions WHERE status = 'pending' ORDER BY id").all();
  return rows.map((row) => ({ ...row, critic: parseJson(row.critic_json) }));
}

/**
 * The gate used immediately before a tool runs inside a goal.
 *
 * Returns `allow` only for read-only/internal work, drafting, or an action already
 * approved by the owner. `ask` means a pending row exists and the run must stop.
 * `deny` means the level forbids it; the model gets a refusal, not a pause.
 */
export function createActionGate({ db, now = Date.now, critic = null, rules = null } = {}) {
  async function authorize({ run, stepId = null, tool, args = {}, criticContext = null }) {
    const { actionClass, destructive } = classifyTool(tool, args);
    const summary = describeAction(tool, args);
    const key = actionKey(run.id, stepId, tool, args);
    const existing = db.prepare("SELECT * FROM run_actions WHERE idempotency_key = ?").get(key);

    if (existing?.status === "executed") {
      return { decision: "allow", actionClass, key, skip: true, summary, cached: existing.result_summary };
    }
    if (existing?.status === "executing") {
      return {
        decision: "deny",
        actionClass,
        key,
        code: "OUTCOME_UNKNOWN",
        message: "That action was already started but its outcome is unknown, so it will not be run again.",
      };
    }
    if (existing?.status === "rejected" || existing?.status === "expired" || existing?.status === "failed") {
      return {
        decision: "deny",
        actionClass,
        key,
        code: `ACTION_${existing.status.toUpperCase()}`,
        message: "The owner did not approve that action, so it was not done.",
      };
    }
    if (existing?.status === "pending") {
      return { decision: "ask", actionClass, key, summary, approvalId: existing.id, message: "That action is already waiting for the owner." };
    }

    // The owner's standing rules and per-app ceilings, when there are any. A hand-off rule or a
    // ceiling denial beats every grant; an "ask" ceiling means this one must wait for him.
    const ruled = Boolean(rules) && actionClass !== "read" && actionClass !== "internal";
    let mode = null;
    let forceAsk = false;
    if (ruled) {
      const appId = appForTool(tool);
      const ceiling = appId ? rules.ceilingFor(appId) : "act";
      const needsAct = (NEEDS_LEVEL[actionClass] || "act") === "act";
      const refuse = (code, message) => ({ decision: "deny", actionClass, key, summary, code, message });
      if (ceiling === "read") return refuse("APP_READ_ONLY", "That app is set to read only, so I can look but not change anything there.");
      if (ceiling === "draft" && needsAct)
        return refuse("APP_DRAFT_ONLY", "That app is set to draft only. I can prepare it and hand it to you.");
      mode = rules.modeFor(actionClass);
      if (mode === "handoff") return refuse("RULE_HAND_OFF", "You set this to hand off. Prepare it and hand it to him; do not do it.");
      forceAsk = CEILING_RANK[ceiling] < CEILING_RANK.act && needsAct;
    }

    const harmless =
      actionClass === "read" ||
      actionClass === "internal" ||
      ((actionClass === "draft" || actionClass === "write_local_files") &&
        RANK[run.autonomy] >= RANK.draft &&
        (!ruled || mode === "free"));
    if (harmless) return { decision: "allow", actionClass, key, summary };

    if (run.autonomy === "observe" || RANK[run.autonomy] < RANK.draft) {
      return {
        decision: "deny",
        actionClass,
        key,
        summary,
        code: "AUTONOMY_OBSERVE",
        message: "This run is observe-only, so it cannot take that action. Say what it would need instead.",
      };
    }

    // Shell, push and logged-in browser actions already have their own approval door in
    // their modules. Asking here too would make the owner approve the same command
    // twice, and the second approval would expire inside the run. The level still
    // applies (observe was refused above); the module owns the exact-action consent.
    if (["shell_command", "git_push", "browser_action_with_login"].includes(actionClass)) {
      // Draft means prepare, not execute. Only a run the owner set to act may reach the
      // module-owned approval door.
      if (RANK[run.autonomy] < RANK.act_with_approval) {
        return {
          decision: "deny",
          actionClass,
          key,
          summary,
          code: "AUTONOMY_DRAFT_ONLY",
          message: "A draft-level run can prepare that but cannot execute it. Say what it would do instead.",
        };
      }
      return { decision: "allow", actionClass, key, summary, passthrough: true };
    }

    // A critic's concern is friction, never permission: it can only send a call to the
    // owner. A missing critic is the same as a concern for a real side effect.
    let criticVerdict = null;
    if (critic) {
      try {
        criticVerdict = await critic.check({
          goal: run.goal,
          step: criticContext?.step || null,
          tool,
          actionClass,
          actionText: summary,
        });
      } catch {
        criticVerdict = { matches: false, concerns: ["the action check did not finish"] };
      }
    }
    const criticConcerns = criticVerdict?.matches === false || (criticVerdict?.concerns?.length ?? 0) > 0
      ? criticVerdict?.concerns?.length
        ? criticVerdict.concerns
        : ["the action does not clearly match the goal"]
      : [];

    const approved = existing?.status === "approved";
    if (approved && !criticConcerns.length) {
      return { decision: "allow", actionClass, key, summary, approvalId: existing.id };
    }
    if (approved && criticConcerns.length) {
      // The owner's yes stands for the action, but the advisory check says it is not
      // the action the goal asked for. Ask again with the concern attached.
      db.prepare(
        "UPDATE run_actions SET status = 'pending', decided_at = NULL, decided_via = NULL, critic_json = ? WHERE id = ? AND status = 'approved'",
      ).run(JSON.stringify({ matches: false, concerns: criticConcerns }), existing.id);
      return {
        decision: "ask",
        actionClass,
        key,
        summary,
        approvalId: existing.id,
        concerns: criticConcerns,
        message: "The action check raised a concern, so this needs your yes again.",
      };
    }

    // A standing "act freely" rule works like a grant with no cap and no expiry. A per-run grant
    // is ignored when the app's ceiling says this one must wait for him.
    const standing =
      ruled && mode === "free" && !destructive && !forceAsk && PRE_APPROVABLE.includes(actionClass) ? rules.ruleRow(actionClass) : null;
    const grant =
      destructive || forceAsk
        ? null
        : standing
          ? { id: null, standing: true, first_use_confirmed: standing.first_use_confirmed }
          : activeGrant(db, run.id, actionClass, now());
    const firstUse = Boolean(grant && !Number(grant.first_use_confirmed));
    const auto = Boolean(grant && !destructive && !criticConcerns.length && !firstUse);
    if (auto) {
      const approved = db.transaction(() => {
        if (!grant.standing) {
          const spent = db.prepare("UPDATE run_grants SET used = used + 1 WHERE id = ? AND used < max_actions").run(grant.id);
          if (spent.changes !== 1) return null;
        }
        const inserted = db
          .prepare(
            `INSERT INTO run_actions(run_id, step_id, tool, action_class, summary, idempotency_key, status, created_at, decided_at, decided_via, critic_json)
             VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?)`,
          )
          .run(
            run.id,
            stepId,
            tool,
            actionClass,
            summary,
            key,
            Number(now()),
            Number(now()),
            grant.standing ? "rule" : "grant",
            JSON.stringify({ matches: true, concerns: [] }),
          );
        return Number(inserted.lastInsertRowid);
      })();
      if (approved) return { decision: "allow", actionClass, key, summary, approvalId: approved, granted: true };
      // Another call spent the last grant between the check and the claim: ask.
    }

    const reason = destructive
      ? "This action is destructive or irreversible, so it always needs the owner."
      : forceAsk
        ? "That app is set to ask first, so this waits for the owner."
        : firstUse && grant?.standing
          ? "You set this to act freely, but the first one is shown to you."
          : firstUse
        ? "This class is pre-approved, but the first action in it is shown to the owner before it runs."
        : grant
          ? "That class has no grant left for this run."
          : "That action class is not pre-approved for this run.";
    const inserted = db
      .prepare(
        `INSERT INTO run_actions(run_id, step_id, tool, action_class, summary, idempotency_key, first_use, status, created_at, critic_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        run.id,
        stepId,
        tool,
        actionClass,
        summary,
        key,
        firstUse ? 1 : 0,
        Number(now()),
        criticVerdict ? JSON.stringify({ matches: criticVerdict.matches !== false, concerns: criticConcerns }) : null,
      );
    const approvalId = Number(inserted.lastInsertRowid);
    addRunEvent(db, run.id, now(), "approval_requested", { action: approvalId, actionClass, tool });
    audit(db, now(), `run:${run.id}`, "run_action_requested", {
      action: approvalId,
      actionClass,
      tool,
      destructive,
    });
    return {
      decision: "ask",
      actionClass,
      key,
      summary,
      approvalId,
      concerns: criticConcerns,
      message: reason,
    };
  }

  function finish({ key, ok, code = null, resultSummary = null, actor = null }) {
    const row = db.prepare("SELECT id, run_id FROM run_actions WHERE idempotency_key = ?").get(key);
    if (!row) return false;
    db.prepare(
      "UPDATE run_actions SET status = ?, executed_at = ?, result_summary = ?, error_code = ? WHERE id = ? AND status IN ('approved', 'executing')",
    ).run(ok ? "executed" : "failed", Number(now()), resultSummary ? String(resultSummary).slice(0, 300) : null, code, row.id);
    audit(db, now(), actor || `run:${row.run_id}`, ok ? "run_action_executed" : "run_action_failed", {
      action: row.id,
      code,
    });
    return true;
  }

  function claim(key) {
    const row = db.prepare("SELECT * FROM run_actions WHERE idempotency_key = ?").get(key);
    if (!row || row.status !== "approved") return null;
    const changed = db
      .prepare("UPDATE run_actions SET status = 'executing' WHERE id = ? AND status = 'approved'")
      .run(row.id);
    return changed.changes === 1 ? row : null;
  }

  return { authorize, finish, claim };
}

/** Approve one pending action and put its run back on the queue. */
export function approveRunAction(db, id, { now = Date.now(), via = "owner" } = {}) {
  const ts = Number(now);
  const row = db.prepare("SELECT * FROM run_actions WHERE id = ?").get(Number(id));
  if (!row) return { ok: false, code: "ACTION_UNKNOWN" };
  if (row.status !== "pending") return { ok: false, code: "ALREADY_DECIDED" };
  const changed = db
    .prepare("UPDATE run_actions SET status = 'approved', decided_at = ?, decided_via = ? WHERE id = ? AND status = 'pending'")
    .run(ts, via, Number(id));
  if (changed.changes !== 1) return { ok: false, code: "ALREADY_DECIDED" };
  if (row.first_use) {
    db.prepare("UPDATE run_grants SET first_use_confirmed = 1, used = used + 1 WHERE run_id = ? AND action_class = ?").run(
      row.run_id,
      row.action_class,
    );
    try {
      db.prepare("UPDATE standing_rules SET first_use_confirmed = 1 WHERE action_class = ?").run(row.action_class);
    } catch {
      // An older database has no standing rules, so there is nothing to confirm.
    }
  }
  // The step that was interrupted goes back to pending so it can be attempted again;
  // the approved row makes that attempt execute instead of asking.
  db.prepare("UPDATE run_steps SET status = 'pending', started_at = NULL WHERE run_id = ? AND status = 'active'").run(row.run_id);
  const run = db.prepare("SELECT * FROM runs WHERE id = ?").get(row.run_id);
  if (run?.state === "waiting_approval") {
    db.prepare("UPDATE runs SET state = 'queued', updated_at = ? WHERE id = ? AND state = 'waiting_approval'").run(ts, row.run_id);
    addRunEvent(db, row.run_id, ts, "state", { from: "waiting_approval", to: "queued", reason: "action_approved" });
  }
  audit(db, ts, via, "run_action_approved", { action: Number(id), run: row.run_id, actionClass: row.action_class });
  return { ok: true, id: Number(id), runId: row.run_id, actionClass: row.action_class };
}

/** Refuse one action; the run stays paused so he can resume it without that action. */
export function rejectRunAction(db, id, { now = Date.now(), via = "owner" } = {}) {
  const ts = Number(now);
  const row = db.prepare("SELECT * FROM run_actions WHERE id = ?").get(Number(id));
  if (!row) return { ok: false, code: "ACTION_UNKNOWN" };
  if (row.status !== "pending") return { ok: false, code: "ALREADY_DECIDED" };
  db.prepare("UPDATE run_actions SET status = 'rejected', decided_at = ?, decided_via = ? WHERE id = ? AND status = 'pending'").run(
    ts,
    via,
    Number(id),
  );
  db.prepare("UPDATE run_steps SET status = 'pending', started_at = NULL WHERE run_id = ? AND status = 'active'").run(row.run_id);
  transitionRun(db, row.run_id, "paused", { now: ts, reason: "action_rejected" });
  audit(db, ts, via, "run_action_rejected", { action: Number(id), run: row.run_id, actionClass: row.action_class });
  return { ok: true, id: Number(id), runId: row.run_id };
}

export function expireRunActions(db, now = Date.now(), ttlMs = 24 * 60 * 60 * 1000) {
  const cutoff = Number(now) - ttlMs;
  const result = db
    .prepare("UPDATE run_actions SET status = 'expired', decided_at = ? WHERE status = 'pending' AND created_at < ?")
    .run(Number(now), cutoff);
  return { ok: true, expired: result.changes };
}

/** Route only when the owner configured a critic; otherwise no call is made. */
export function criticEnabled(db, env = process.env) {
  if (env.SPECTRA_CRITIC === "off") return false;
  if (env.SPECTRA_CRITIC === "on") return true;
  if (String(env.SPECTRA_ROUTE_CRITIC || "").trim()) return true;
  try {
    const row = db?.prepare("SELECT models FROM provider_routes WHERE task = 'critic'").get();
    return Boolean(row?.models && row.models !== "[]");
  } catch {
    return false;
  }
}
