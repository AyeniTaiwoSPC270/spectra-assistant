import { estimateCostUsd } from "./usage.js";

/**
 * Persistent goal runs: creation, budgets, state transitions and accounting.
 *
 * The runner is the only writer of most columns, but every transition goes through
 * `transitionRun` so the state check and the event trail cannot drift apart. A
 * transition is a compare-and-set in SQL, which is what makes two ticks racing for
 * the same queued run safe.
 */

export const RUN_STATES = ["queued", "running", "waiting_approval", "paused", "done", "failed", "cancelled"];
export const TERMINAL_STATES = new Set(["done", "failed", "cancelled"]);
export const AUTONOMY_LEVELS = ["observe", "draft", "act_with_approval", "pre_approved"];

const TRANSITIONS = {
  queued: ["running", "paused", "cancelled"],
  running: ["waiting_approval", "paused", "done", "failed", "cancelled"],
  waiting_approval: ["running", "paused", "cancelled"],
  paused: ["queued", "cancelled"],
  done: [],
  failed: [],
  cancelled: [],
};

export const MAX_PLAN_REVISIONS = 3;

const runEventListeners = new Set();

/** Hear every run event as it is written (the app's live cards). A listener that throws is ignored. */
export function onRunEvent(listener) {
  runEventListeners.add(listener);
  return () => runEventListeners.delete(listener);
}

const BUDGET_LIMITS = {
  maxSteps: [1, 300],
  maxModelCalls: [1, 500],
  maxToolCalls: [1, 1000],
  maxMinutes: [1, 2880],
  maxCostUsd: [0.01, 100],
};

function clampNumber(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** The budgets a run is created with; stored on the row so config drift cannot widen it. */
export function resolveBudgets(env = process.env, overrides = {}) {
  const pick = (name, fallback) => {
    const [min, max] = BUDGET_LIMITS[name];
    return clampNumber(overrides[name] ?? env[`SPECTRA_RUN_${name.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`], min, max, fallback);
  };
  return {
    maxSteps: pick("maxSteps", 25),
    maxModelCalls: pick("maxModelCalls", 60),
    maxToolCalls: pick("maxToolCalls", 75),
    maxMinutes: pick("maxMinutes", 30),
    maxCostUsd: pick("maxCostUsd", 0.5),
    concurrency: clampNumber(env.SPECTRA_RUN_CONCURRENCY, 1, 5, 2),
    dailySpendUsd: clampNumber(env.SPECTRA_DAILY_RUN_SPEND_USD, 0.1, 1000, 5),
  };
}

function nowMs(now) {
  return Number(typeof now === "function" ? now() : now);
}

function parseBudget(row) {
  try {
    return JSON.parse(row?.budget_json || "{}");
  } catch {
    return {};
  }
}

/**
 * The plan-review fields of a run. They live in their own table (see migration 033), with a row
 * only for a run that asked to be reviewed, and are merged in under the names callers read.
 */
function planOf(db, id) {
  const row = db.prepare("SELECT * FROM run_plans WHERE run_id = ?").get(Number(id));
  return {
    plan_review: row ? row.review : 0,
    plan_approved_at: row?.approved_at ?? null,
    plan_feedback: row?.feedback ?? null,
    plan_revisions: row?.revisions ?? 0,
  };
}

function audit(db, ts, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(
      Number(ts),
      event,
      JSON.stringify(detail),
    );
  } catch {
    // A missing audit row must not stop the run's own event trail.
  }
}

export function addRunEvent(db, runId, now, kind, detail = null) {
  const ts = nowMs(now);
  db.prepare("INSERT INTO run_events(run_id, ts, kind, detail) VALUES (?, ?, ?, ?)").run(
    Number(runId),
    ts,
    String(kind).slice(0, 60),
    detail === null ? null : JSON.stringify(detail).slice(0, 4000),
  );
  for (const listener of runEventListeners) {
    try {
      listener({ runId: Number(runId), kind: String(kind).slice(0, 60), ts });
    } catch {
      // A listener must never be able to break a run.
    }
  }
}

/**
 * Move a run from one state to another, but only if it is still in `from` (or, with
 * `from` omitted, in any non-terminal state that lists `to`). Returns the fresh row
 * or null when another actor got there first.
 */
export function transitionRun(db, id, to, { from = null, now = Date.now(), reason = null } = {}) {
  const ts = nowMs(now);
  if (!RUN_STATES.includes(to)) throw new TypeError(`Unknown run state: ${to}`);
  const row = db.prepare("SELECT * FROM runs WHERE id = ?").get(id);
  if (!row) return null;
  const fromState = from || row.state;
  if (!TRANSITIONS[fromState]?.includes(to)) return null;
  const finished = TERMINAL_STATES.has(to) ? ts : null;
  const started = to === "running" ? ts : null;
  const result = db
    .prepare(
      "UPDATE runs SET state = ?, updated_at = ?, finished_at = COALESCE(?, finished_at), " +
        "started_at = COALESCE(started_at, ?), heartbeat_at = CASE WHEN ? IS NULL THEN heartbeat_at ELSE ? END " +
        "WHERE id = ? AND state = ?",
    )
    .run(to, ts, finished, started, started, ts, id, fromState);
  if (result.changes !== 1) return null;
  addRunEvent(db, id, ts, "state", { from: fromState, to, reason });
  audit(db, ts, "run_state", { run: id, from: fromState, to, reason });
  return db.prepare("SELECT * FROM runs WHERE id = ?").get(id);
}

export function createRun(
  db,
  { goal, autonomy = "act_with_approval", budgets = null, origin = "goal", deadlineAt = null, now = Date.now, planReview = false } = {},
) {
  const clean = String(goal || "").trim();
  if (!clean) return { ok: false, code: "GOAL_EMPTY", message: "A goal needs a sentence saying what to achieve." };
  if (clean.length > 2000) return { ok: false, code: "GOAL_TOO_LONG", message: "Keep the goal under 2000 characters." };
  if (!AUTONOMY_LEVELS.includes(autonomy)) return { ok: false, code: "AUTONOMY_INVALID", message: "That autonomy level is not available." };
  const ts = nowMs(now);
  const resolved = budgets || resolveBudgets(process.env);
  const byBudget = ts + Math.round(resolved.maxMinutes * 60_000);
  // A deadline can bring work forward, never extend the operator's time cap.
  const requested = Number(deadlineAt);
  const deadline = Number.isFinite(requested) && requested > ts ? Math.min(byBudget, requested) : byBudget;
  const result = db
    .prepare(
      `INSERT INTO runs(goal, origin, autonomy, state, budget_json, created_at, updated_at, deadline_at)
       VALUES (?, ?, ?, 'queued', ?, ?, ?, ?)`,
    )
    .run(
      clean,
      origin,
      autonomy,
      JSON.stringify({ ...resolved, maxMinutes: Math.max(1, Math.round((deadline - ts) / 60_000)) }),
      ts,
      ts,
      deadline,
    );
  const id = Number(result.lastInsertRowid);
  if (planReview) db.prepare("INSERT INTO run_plans(run_id, review) VALUES (?, 1)").run(id);
  addRunEvent(db, id, ts, "created", { origin, autonomy, budgets: resolved, planReview: Boolean(planReview) });
  audit(db, ts, "run_created", { run: id, origin, autonomy });
  return { ok: true, id, deadline_at: deadline };
}

export function getRun(db, id) {
  const row = db.prepare("SELECT * FROM runs WHERE id = ?").get(Number(id));
  if (!row) return null;
  return { ...row, ...planOf(db, id), budgets: parseBudget(row), steps: listRunSteps(db, id) };
}

export function listRunSteps(db, runId) {
  return db.prepare("SELECT * FROM run_steps WHERE run_id = ? ORDER BY seq").all(Number(runId));
}

/** Runs worth showing: open ones first, then the last day's finished ones. */
export function listRuns(db, { limit = 30, finishedSince = 0 } = {}) {
  const open = db
    .prepare("SELECT * FROM runs WHERE state IN ('queued', 'running', 'waiting_approval', 'paused') ORDER BY created_at, id")
    .all();
  const finished = finishedSince
    ? db
        .prepare("SELECT * FROM runs WHERE state IN ('done', 'failed', 'cancelled') AND updated_at >= ? ORDER BY updated_at DESC")
        .all(Number(finishedSince))
    : [];
  return [...open, ...finished].slice(0, limit).map((row) => ({ ...row, ...planOf(db, row.id), budgets: parseBudget(row) }));
}

export function listRunEvents(db, runId, limit = 40) {
  return db
    .prepare("SELECT ts, kind, detail FROM run_events WHERE run_id = ? ORDER BY id DESC LIMIT ?")
    .all(Number(runId), Number(limit))
    .reverse()
    .map((row) => {
      let detail = row.detail;
      try {
        detail = row.detail ? JSON.parse(row.detail) : null;
      } catch {
        // A corrupt detail is shown as it was stored, never as an instruction.
      }
      return { ts: row.ts, kind: row.kind, detail };
    });
}

export function pauseRun(db, id, now = Date.now(), reason = "owner") {
  const row = transitionRun(db, id, "paused", { now, reason });
  if (!row) return { ok: false, code: "RUN_NOT_RUNNING" };
  addRunEvent(db, id, now, "paused", { reason });
  return { ok: true, id: Number(id) };
}

/**
 * Picks a run up again. `owner` is the owner's own deliberate tap (the app or the dashboard): it may also
 * retry a failed run, and when the old time window has run out it grants a fresh one, because he chose
 * to continue. Anything else resuming a run keeps the strict rules: the original deadline, paused only.
 */
export function resumeRun(db, id, now = Date.now(), { fromStep = null, owner = false } = {}) {
  const ts = nowMs(now);
  const row = db.prepare("SELECT * FROM runs WHERE id = ?").get(Number(id));
  const resumable = row && (row.state === "paused" || row.state === "waiting_approval" || (owner && row.state === "failed"));
  if (!resumable) return { ok: false, code: "RUN_NOT_PAUSED" };
  // The old resume must not be a way round the review: an unapproved plan needs approvePlan.
  const review = planOf(db, id);
  if (review.plan_review && !review.plan_approved_at && db.prepare("SELECT 1 FROM run_steps WHERE run_id = ? LIMIT 1").get(Number(id)))
    return { ok: false, code: "PLAN_NOT_APPROVED" };
  if (fromStep) {
    // Starting again from a named step is a new attempt at it and everything after;
    // earlier results stay, because they are the evidence the later steps build on.
    db.prepare(
      "UPDATE run_steps SET status = 'pending', note = NULL, result = NULL, started_at = NULL, finished_at = NULL WHERE run_id = ? AND seq >= ?",
    ).run(Number(id), Number(fromStep));
    db.prepare("UPDATE runs SET steps_used = ? WHERE id = ?").run(
      db.prepare("SELECT COUNT(*) AS n FROM run_steps WHERE run_id = ? AND status = 'done' AND seq < ?").get(Number(id), Number(fromStep)).n,
      Number(id),
    );
    addRunEvent(db, id, ts, "resumed_from_step", { seq: Number(fromStep) });
  } else if (row.state === "waiting_approval" || row.state === "failed") {
    // A resume without a named step must not skip the step that was interrupted while
    // waiting for a yes (or by the failure); otherwise the run would jump straight to verification.
    db.prepare("UPDATE run_steps SET status = 'pending', started_at = NULL WHERE run_id = ? AND status IN ('active', 'failed')").run(Number(id));
  }
  const budgets = parseBudget(row);
  let deadline = Number(row.deadline_at);
  const remaining = deadline - ts;
  if (!Number.isFinite(remaining) || remaining <= 0) {
    // Pausing is not a way to buy time, so other callers are refused. The owner choosing to continue gets one fresh window.
    if (!owner) return { ok: false, code: "RUN_OUT_OF_TIME" };
    deadline = ts + Math.max(1, Number(budgets.maxMinutes) || 30) * 60_000;
  }
  const result = db
    .prepare(
      "UPDATE runs SET state = 'queued', updated_at = ?, deadline_at = ?, finished_at = NULL, failure_reason = NULL WHERE id = ? AND state IN ('paused', 'waiting_approval', 'failed')",
    )
    .run(ts, deadline, Number(id));
  if (result.changes !== 1) return { ok: false, code: "RUN_NOT_PAUSED" };
  addRunEvent(db, id, ts, "state", { from: row.state, to: "queued", reason: "resumed" });
  audit(db, ts, "run_state", { run: Number(id), from: row.state, to: "queued", reason: "resumed" });
  return { ok: true, id: Number(id), deadline_at: deadline, budgets };
}

function waitingPlan(db, id) {
  const found = db.prepare("SELECT * FROM runs WHERE id = ?").get(Number(id));
  if (!found) return { error: { ok: false, code: "RUN_UNKNOWN" } };
  const row = { ...found, ...planOf(db, id) };
  if (!row.plan_review || row.plan_approved_at) return { error: { ok: false, code: "NO_PLAN_WAITING" } };
  const steps = db.prepare("SELECT COUNT(*) AS n FROM run_steps WHERE run_id = ?").get(row.id).n;
  if (!["waiting_approval", "paused"].includes(row.state) || !steps) return { error: { ok: false, code: "PLAN_NOT_READY" } };
  return { row, steps };
}

/**
 * He said go ahead. The hours the plan waited are not work time, so the clock starts again
 * from the approval with the same window the run was created with.
 */
export function approvePlan(db, id, now = Date.now()) {
  const ts = nowMs(now);
  const found = waitingPlan(db, id);
  if (found.error) return found.error;
  const window = Math.max(1, Number(parseBudget(found.row).maxMinutes) || 30);
  db.transaction(() => {
    db.prepare("UPDATE run_plans SET approved_at = ? WHERE run_id = ? AND approved_at IS NULL").run(ts, found.row.id);
    db.prepare("UPDATE runs SET deadline_at = ?, updated_at = ? WHERE id = ?").run(ts + window * 60_000, ts, found.row.id);
  })();
  addRunEvent(db, found.row.id, ts, "plan_approved", { steps: found.steps });
  audit(db, ts, "run_plan_approved", { run: found.row.id });
  const resumed = resumeRun(db, found.row.id, ts);
  return resumed.ok ? { ok: true, id: found.row.id } : resumed;
}

/** He wants it done differently. The plan is thrown away and made again with his note, then held again. */
export function changePlan(db, id, note, now = Date.now()) {
  const ts = nowMs(now);
  const text = String(note || "").trim().slice(0, 600);
  if (!text) return { ok: false, code: "NOTE_EMPTY" };
  const found = waitingPlan(db, id);
  if (found.error) return found.error;
  if (Number(found.row.plan_revisions) >= MAX_PLAN_REVISIONS) return { ok: false, code: "TOO_MANY_CHANGES" };
  const window = Math.max(1, Number(parseBudget(found.row).maxMinutes) || 30);
  db.transaction(() => {
    db.prepare("DELETE FROM run_steps WHERE run_id = ?").run(found.row.id);
    db.prepare("UPDATE run_plans SET feedback = ?, revisions = revisions + 1 WHERE run_id = ?").run(text, found.row.id);
    db.prepare("UPDATE runs SET plan_summary = NULL, deadline_at = ?, state = 'queued', updated_at = ? WHERE id = ?").run(
      ts + window * 60_000,
      ts,
      found.row.id,
    );
  })();
  addRunEvent(db, found.row.id, ts, "plan_change_requested", { revision: Number(found.row.plan_revisions) + 1 });
  addRunEvent(db, found.row.id, ts, "state", { from: found.row.state, to: "queued", reason: "plan_change" });
  audit(db, ts, "run_plan_change", { run: found.row.id });
  return { ok: true, id: found.row.id };
}

export function cancelRun(db, id, now = Date.now(), reason = "owner") {
  const ts = nowMs(now);
  const row = db.prepare("SELECT state FROM runs WHERE id = ?").get(Number(id));
  if (!row || TERMINAL_STATES.has(row.state)) return { ok: false, code: "RUN_CLOSED" };
  const result = db
    .prepare(
      "UPDATE runs SET state = 'cancelled', updated_at = ?, finished_at = ?, failure_reason = COALESCE(failure_reason, ?) WHERE id = ? AND state NOT IN ('done', 'failed', 'cancelled')",
    )
    .run(ts, ts, `cancelled: ${String(reason).slice(0, 120)}`, Number(id));
  if (result.changes !== 1) return { ok: false, code: "RUN_CLOSED" };
  addRunEvent(db, id, ts, "state", { from: row.state, to: "cancelled", reason });
  audit(db, ts, "run_state", { run: Number(id), from: row.state, to: "cancelled", reason });
  return { ok: true, id: Number(id) };
}

/**
 * Cancel every run that could still act. One place, because his stop and /stop
 * must always mean the same thing, whichever channel he said it on.
 */
export function stopAllRuns(db, now = Date.now(), reason = "owner-stop-all") {
  const rows = db
    .prepare("SELECT id FROM runs WHERE state IN ('queued', 'running', 'waiting_approval', 'paused')")
    .all();
  let stopped = 0;
  for (const row of rows) if (cancelRun(db, row.id, now, reason).ok) stopped += 1;
  return stopped;
}

export function budgetBreach(run, now = Date.now()) {
  const budgets = run.budgets || parseBudget(run);
  if (run.steps_used >= budgets.maxSteps) return { code: "MAX_STEPS", limit: budgets.maxSteps };
  if (run.model_calls_used >= budgets.maxModelCalls) return { code: "MAX_MODEL_CALLS", limit: budgets.maxModelCalls };
  if (run.tool_calls_used >= budgets.maxToolCalls) return { code: "MAX_TOOL_CALLS", limit: budgets.maxToolCalls };
  if (Number(run.cost_usd) >= budgets.maxCostUsd) return { code: "MAX_COST", limit: budgets.maxCostUsd };
  if (run.deadline_at && nowMs(now) >= run.deadline_at) return { code: "MAX_MINUTES", limit: budgets.maxMinutes };
  return null;
}

/** True when one more tool call would exceed the tool-call budget. */
export function toolBudgetLeft(run) {
  const budgets = run.budgets || parseBudget(run);
  return Number(run.tool_calls_used) < budgets.maxToolCalls;
}

export function recordUsage(db, runId, { model, usage } = {}, env = process.env) {
  const prompt = Number(usage?.prompt_tokens ?? 0) || 0;
  const completion = Number(usage?.completion_tokens ?? 0) || 0;
  // OpenRouter can report the real charge; otherwise a configured price table gives
  // an estimate; otherwise the spend is marked unknown rather than assumed zero.
  const reported = Number(usage?.cost);
  const estimated = Number.isFinite(reported) ? reported : estimateCostUsd(model, usage, env);
  const known = Number.isFinite(estimated) ? 1 : 0;
  const cost = known ? estimated : 0;
  db.prepare(
    `UPDATE runs SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ?, cost_usd = cost_usd + ?,
       cost_known = CASE WHEN ? = 1 THEN cost_known ELSE 0 END, updated_at = ?
     WHERE id = ?`,
  ).run(prompt, completion, cost, known, Date.now(), Number(runId));
  return { prompt, completion, cost: known ? cost : null, known: Boolean(known) };
}

export function dailyRunSpend(db, dayStart) {
  try {
    return Number(db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS total FROM runs WHERE created_at >= ?").get(Number(dayStart)).total) || 0;
  } catch {
    return 0;
  }
}

/** Runs left mid-flight by a crash or restart, oldest first. */
export function unfinishedRuns(db) {
  return db
    .prepare("SELECT * FROM runs WHERE state IN ('queued', 'running', 'waiting_approval') ORDER BY created_at, id")
    .all();
}

/** Mark a running row as resumable without changing its step rows. */
export function markInterrupted(db, id, now = Date.now(), staleMs = 120_000) {
  const ts = nowMs(now);
  const row = db.prepare("SELECT * FROM runs WHERE id = ?").get(Number(id));
  if (!row || row.state !== "running") return null;
  // A run whose heartbeat is fresh is still being worked on by another tick.
  if (Number(row.heartbeat_at || 0) > ts - Math.max(1, Number(staleMs) || 0)) return null;
  const result = db
    .prepare("UPDATE runs SET state = 'queued', updated_at = ? WHERE id = ? AND state = 'running'")
    .run(ts, Number(id));
  if (result.changes !== 1) return null;
  // The active step goes back to pending; its partial work is discarded, because the
  // step's result was never committed. Re-running it is the safe choice.
  db.prepare("UPDATE run_steps SET status = 'pending', started_at = NULL WHERE run_id = ? AND status = 'active'").run(Number(id));
  addRunEvent(db, id, ts, "recovered", { note: "interrupted by a restart" });
  audit(db, ts, "run_recovered", { run: Number(id) });
  return db.prepare("SELECT * FROM runs WHERE id = ?").get(Number(id));
}
