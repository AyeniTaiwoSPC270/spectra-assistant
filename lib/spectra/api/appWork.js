import { MAX_PLAN_REVISIONS, dailyRunSpend, getRun, listRunEvents, listRunSteps, listRuns } from "../runs.js";
import { describeAction } from "../autonomy.js";
import { startOfLocalDay } from "../proactivity.js";

/**
 * What the phone shows about her work: a timeline of what happened, a card per task, one task in
 * detail, and everything waiting for a yes. Reads only; the controls are the routes in server.js.
 * Shapes are documented in docs/superpowers/plans/2026-12-03-spectra-app-agentic.md (Task S3).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_MAX = 600;

function clip(text, max) {
  const flat = String(text ?? "").replace(/[ \t]+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

const money = (row) => (row.cost_known ? Number(Number(row.cost_usd).toFixed(4)) : null);

/** A table an older database does not have simply has nothing in it. */
function rowsOf(run) {
  try {
    return run();
  } catch {
    return [];
  }
}

function stepCounts(db, runId) {
  const steps = listRunSteps(db, runId);
  return { steps, done: steps.filter((step) => step.status === "done").length };
}

export function buildTimeline(db, { since = 0, now = Date.now(), timezone = "Africa/Lagos", limit = 60 } = {}) {
  const from = Number(since) > 0 ? Number(since) : Number(now) - DAY_MS;
  const entries = [];
  for (const run of rowsOf(() => db.prepare("SELECT * FROM runs WHERE updated_at >= ? ORDER BY updated_at DESC, id DESC LIMIT ?").all(from, limit))) {
    const { steps, done } = stepCounts(db, run.id);
    entries.push({
      type: "run",
      id: `run:${run.id}`,
      runId: run.id,
      ts: run.updated_at,
      goal: run.goal,
      state: run.state,
      stepsDone: done,
      stepsTotal: steps.length,
      costUsd: money(run),
      summary: clip(run.result || run.plan_summary || "", 400),
      failure: run.failure_reason || null,
    });
  }
  // A run's own notices (started, finished, the plan being ready) are told by its run entry.
  for (const notice of rowsOf(() =>
    db.prepare("SELECT * FROM app_notices WHERE ts >= ? AND kind NOT IN ('run', 'plan') ORDER BY id DESC LIMIT ?").all(from, limit),
  )) {
    entries.push({
      type: "notice",
      id: `notice:${notice.id}`,
      noticeId: notice.id,
      ts: notice.ts,
      kind: notice.kind,
      urgent: Boolean(notice.urgent),
      text: clip(notice.text, 500),
    });
  }
  entries.sort((a, b) => b.ts - a.ts || String(b.id).localeCompare(String(a.id)));
  const dayStart = startOfLocalDay(now, timezone);
  const today = rowsOf(() => [db.prepare("SELECT COUNT(*) AS n FROM runs WHERE created_at >= ?").get(dayStart).n])[0] ?? 0;
  return {
    generatedAt: Number(now),
    since: from,
    spend: { todayUsd: Number(dailyRunSpend(db, dayStart).toFixed(4)), runsToday: today },
    entries: entries.slice(0, limit),
  };
}

const waitingForPlan = (run, stepsTotal) =>
  Boolean(run.plan_review && !run.plan_approved_at && run.state === "waiting_approval" && stepsTotal > 0);

export function buildRunCards(db, { now = Date.now() } = {}) {
  return rowsOf(() => listRuns(db, { finishedSince: Number(now) - DAY_MS, limit: 30 })).map((run) => {
    const { steps, done } = stepCounts(db, run.id);
    return {
      id: run.id,
      goal: run.goal,
      state: run.state,
      plan: run.plan_summary || null,
      stepsDone: done,
      stepsTotal: steps.length,
      current: steps.find((step) => step.status === "active")?.title ?? null,
      costUsd: money(run),
      waitingForPlan: waitingForPlan(run, steps.length),
      updatedAt: run.updated_at,
    };
  });
}

export function buildRunDetail(db, id) {
  const run = getRun(db, id);
  if (!run) return null;
  const steps = listRunSteps(db, run.id);
  return {
    run: {
      id: run.id,
      goal: run.goal,
      state: run.state,
      plan: run.plan_summary || null,
      planReview: Boolean(run.plan_review),
      planApproved: Boolean(run.plan_approved_at),
      revisions: Number(run.plan_revisions) || 0,
      canChange: waitingForPlan(run, steps.length) && Number(run.plan_revisions) < MAX_PLAN_REVISIONS,
      steps: steps.map((step) => ({ seq: step.seq, title: step.title, status: step.status, note: step.note || null })),
      costUsd: money(run),
      budgetUsd: run.budgets?.maxCostUsd ?? null,
      failure: run.failure_reason || null,
      result: run.result || null,
      createdAt: run.created_at,
      updatedAt: run.updated_at,
    },
    // Only when and what kind: the contents of an event are for the audit log, not the phone.
    events: listRunEvents(db, run.id, 30).map(({ ts, kind }) => ({ ts, kind })),
    actions: rowsOf(() =>
      db
        .prepare("SELECT id, tool, action_class, summary FROM run_actions WHERE run_id = ? AND status = 'pending' ORDER BY id")
        .all(run.id)
        .map((action) => ({ id: action.id, tool: action.tool, actionClass: action.action_class, summary: clip(action.summary, PREVIEW_MAX) })),
    ),
  };
}

const ACTION_TITLES = {
  send_message: "Send a message",
  send_email: "Send an email",
  calendar_write: "Change your calendar",
  shell_command: "Run a command",
  git_push: "Push code",
  write_local_files: "Save a file",
  external_mcp_write: "Make a change in another app",
  draft: "Prepare a draft",
};

const DRAFT_TITLES = { send_message: "Send a message", send_email: "Send an email", mcp_call: "Make a change in another app" };

function redacted(value) {
  if (Array.isArray(value)) return value.map(redacted);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, /secret|token|password|key/i.test(key) ? "[redacted]" : redacted(inner)]));
  return value;
}

function draftPreview(kind, payload) {
  if (kind === "send_message") return `To ${payload.recipient}: ${payload.text}`;
  if (kind === "send_email") return `To ${payload.to}: ${payload.subject}\n${payload.text}`;
  if (kind === "mcp_call") return describeAction(`${payload.server}__${payload.tool}`, payload.args);
  return `${kind}: ${JSON.stringify(redacted(payload))}`;
}

function parse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

const cut = (text) => (String(text).length > PREVIEW_MAX ? `${String(text).slice(0, PREVIEW_MAX - 1).trimEnd()}…` : String(text));

export function buildApprovals(db, { now = Date.now() } = {}) {
  const items = [];
  for (const run of rowsOf(() =>
    db
      .prepare(
        "SELECT r.* FROM runs r JOIN run_plans p ON p.run_id = r.id " +
          "WHERE p.review = 1 AND p.approved_at IS NULL AND r.state = 'waiting_approval' ORDER BY r.updated_at, r.id",
      )
      .all(),
  )) {
    const steps = listRunSteps(db, run.id);
    if (!steps.length) continue;
    items.push({
      kind: "plan",
      id: run.id,
      runId: run.id,
      title: `Plan for: ${clip(run.goal, 120)}`,
      preview: cut(`${run.plan_summary || ""}\n\n${steps.map((step) => `${step.seq}. ${step.title}`).join("\n")}`.trim()),
      actionClass: null,
      createdAt: run.updated_at,
      expiresAt: null,
    });
  }
  for (const action of rowsOf(() => db.prepare("SELECT * FROM run_actions WHERE status = 'pending' ORDER BY id").all())) {
    items.push({
      kind: "action",
      id: action.id,
      runId: action.run_id,
      title: ACTION_TITLES[action.action_class] || "Do something",
      preview: cut(action.summary),
      actionClass: action.action_class,
      createdAt: action.created_at,
      expiresAt: null,
    });
  }
  for (const draft of rowsOf(() =>
    db.prepare("SELECT * FROM pending_actions WHERE status = 'pending' AND expires_at > ? ORDER BY id").all(Number(now)),
  )) {
    items.push({
      kind: "message",
      id: draft.id,
      runId: null,
      title: DRAFT_TITLES[draft.kind] || draft.kind,
      preview: cut(draftPreview(draft.kind, parse(draft.payload))),
      actionClass: draft.kind,
      createdAt: draft.created_at,
      expiresAt: draft.expires_at,
    });
  }
  // Oldest first, and a stable sort so two made at the same moment keep the order they were made in.
  return items.sort((a, b) => a.createdAt - b.createdAt);
}
