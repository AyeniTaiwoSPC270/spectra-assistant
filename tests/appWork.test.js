import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createNoticeFeed } from "../lib/spectra/appNotices.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { addRunEvent, createRun, getRun, resolveBudgets } from "../lib/spectra/runs.js";
import { buildApprovals, buildRunCards, buildRunDetail, buildTimeline } from "../lib/spectra/api/appWork.js";
import { withAppApi } from "./helpers/appApi.js";

const NOW = Date.UTC(2026, 11, 3, 9, 0); // 10:00 in Lagos
const HOUR = 60 * 60 * 1000;
const TZ = "Africa/Lagos";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-app-work-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A run in a given state at a given time, with steps, straight into the tables. */
function seedRun(db, { goal, state = "queued", at = NOW, cost = 0, steps = [], planReview = false, planApproved = false, summary = null, revisions = 0, result = null }) {
  const created = createRun(db, { goal, now: () => at, budgets: resolveBudgets({}), planReview });
  db.prepare("UPDATE runs SET state = ?, cost_usd = ?, plan_summary = ?, result = ?, updated_at = ?, finished_at = ? WHERE id = ?").run(
    state,
    cost,
    summary,
    result,
    at,
    ["done", "failed", "cancelled"].includes(state) ? at : null,
    created.id,
  );
  if (planReview) db.prepare("UPDATE run_plans SET approved_at = ?, revisions = ? WHERE run_id = ?").run(planApproved ? at : null, revisions, created.id);
  steps.forEach((step, index) =>
    db
      .prepare("INSERT INTO run_steps(run_id, seq, title, instruction, status, note) VALUES (?, ?, ?, ?, ?, ?)")
      .run(created.id, index + 1, step.title, `Do ${step.title}`, step.status ?? "pending", step.note ?? null),
  );
  return created.id;
}

let actionKey = 0;
const seedAction = (db, runId, { tool = "post_message", actionClass = "send_message", summary = "post_message to Ada", status = "pending" } = {}) =>
  Number(
    db
      .prepare("INSERT INTO run_actions(run_id, tool, action_class, summary, idempotency_key, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(runId, tool, actionClass, summary, `key-${(actionKey += 1)}`, status, NOW).lastInsertRowid,
  );

const seedDraft = (db, { kind = "send_message", payload, expiresAt = NOW + HOUR, status = "pending" }) =>
  Number(
    db
      .prepare("INSERT INTO pending_actions(kind, payload, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(kind, JSON.stringify(payload), status, NOW - HOUR, expiresAt).lastInsertRowid,
  );

test("the timeline lists runs and what she told him, newest first, with today's spend", async () => {
  await withDb(async (db) => {
    const done = seedRun(db, { goal: "Sort the invoices", state: "done", at: NOW - 2 * HOUR, cost: 0.012, steps: [{ title: "a", status: "done" }, { title: "b", status: "done" }], result: "Sorted 12 invoices into three folders." });
    const failed = seedRun(db, { goal: "Book the venue", state: "failed", at: NOW - 5 * HOUR });
    seedRun(db, { goal: "An old one", state: "done", at: NOW - 30 * HOUR, cost: 9 });
    const feed = (ts) => createNoticeFeed(db, { now: () => ts });
    feed(NOW - HOUR).add({ kind: "run", event: "finished", runId: done, text: "Done: Sort the invoices" });
    feed(NOW - 90 * 60 * 1000).add({ kind: "plan", event: "approval_required", runId: done, text: "Plan ready for it" });
    const brief = feed(NOW - 3 * HOUR).add({ kind: "morning_brief", text: "Good morning. Two things need you." });

    const timeline = buildTimeline(db, { now: NOW, timezone: TZ });
    assert.deepEqual(timeline.entries.map((entry) => entry.id), [`run:${done}`, `notice:${brief.id}`, `run:${failed}`]);
    const first = timeline.entries[0];
    assert.equal(first.type, "run");
    assert.equal(first.stepsDone, 2);
    assert.equal(first.stepsTotal, 2);
    assert.equal(first.costUsd, 0.012);
    assert.match(first.summary, /Sorted 12 invoices/);
    assert.equal(timeline.entries[1].type, "notice");
    assert.equal(timeline.entries[1].kind, "morning_brief");
    assert.equal(timeline.spend.todayUsd, 0.012, "yesterday's run is not today's spend");
    assert.equal(timeline.spend.runsToday, 2);
    assert.equal(timeline.since, NOW - 24 * HOUR);
  });
});

test("run cards show progress, put open work first and mark a plan that is waiting", async () => {
  await withDb(async (db) => {
    const waiting = seedRun(db, { goal: "Plan the trip", state: "waiting_approval", at: NOW - 3 * HOUR, planReview: true, summary: "Three steps", steps: [{ title: "One" }, { title: "Two" }] });
    const working = seedRun(db, {
      goal: "Research suppliers",
      state: "running",
      at: NOW - 2 * HOUR,
      steps: [{ title: "Search", status: "done" }, { title: "Compare", status: "active" }, { title: "Write up" }],
    });
    const finished = seedRun(db, { goal: "Old news", state: "done", at: NOW - HOUR });
    seedRun(db, { goal: "Very old", state: "done", at: NOW - 40 * HOUR });

    const cards = buildRunCards(db, { now: NOW });
    assert.deepEqual(cards.map((card) => card.id), [waiting, working, finished], "open work first (oldest first), then what finished today; nothing older than a day");
    const progress = cards.find((card) => card.id === working);
    assert.equal(progress.stepsDone, 1);
    assert.equal(progress.stepsTotal, 3);
    assert.equal(progress.current, "Compare");
    assert.equal(cards.find((card) => card.id === waiting).waitingForPlan, true);
    assert.equal(progress.waitingForPlan, false);
  });
});

test("run detail carries the plan, its steps and what is waiting, but no event contents", async () => {
  await withDb(async (db) => {
    const id = seedRun(db, {
      goal: "Plan the trip",
      state: "waiting_approval",
      at: NOW,
      planReview: true,
      summary: "Three steps",
      revisions: 1,
      steps: [{ title: "Search", note: "found two" }, { title: "Book" }],
    });
    addRunEvent(db, id, NOW, "planned", { steps: 2, secret: "never shown" });
    const action = seedAction(db, id);
    seedAction(db, id, { status: "approved" });
    const other = seedRun(db, { goal: "Elsewhere" });
    seedAction(db, other);

    assert.equal(buildRunDetail(db, 9999), null);
    const detail = buildRunDetail(db, id);
    assert.equal(detail.run.goal, "Plan the trip");
    assert.equal(detail.run.plan, "Three steps");
    assert.equal(detail.run.planReview, true);
    assert.equal(detail.run.planApproved, false);
    assert.equal(detail.run.revisions, 1);
    assert.equal(detail.run.canChange, true);
    assert.deepEqual(detail.run.steps, [
      { seq: 1, title: "Search", status: "pending", note: "found two" },
      { seq: 2, title: "Book", status: "pending", note: null },
    ]);
    assert.deepEqual(detail.actions.map((entry) => entry.id), [action], "only this run's pending actions");
    assert.deepEqual(Object.keys(detail.events[0]).sort(), ["kind", "ts"]);
    assert.equal(JSON.stringify(detail).includes("never shown"), false);

    db.prepare("UPDATE run_plans SET revisions = 3 WHERE run_id = ?").run(id);
    assert.equal(buildRunDetail(db, id).run.canChange, false, "three changes is the limit");
    db.prepare("UPDATE run_plans SET revisions = 0, approved_at = ? WHERE run_id = ?").run(NOW, id);
    assert.equal(buildRunDetail(db, id).run.canChange, false, "an approved plan cannot be changed");
  });
});

test("approvals list every kind of yes she is waiting for, oldest first, with the exact words", async () => {
  await withDb(async (db) => {
    const run = seedRun(db, { goal: "Plan the trip", state: "waiting_approval", at: NOW - 3 * HOUR, planReview: true, summary: "A short trip", steps: [{ title: "Search" }, { title: "Compare" }] });
    const action = seedAction(db, run, { summary: "post_message to Ada: running late" });
    seedAction(db, run, { status: "rejected" });
    const draft = seedDraft(db, { payload: { recipient: "Ada", recipientJid: "1@s.whatsapp.net", text: "Running late" } });
    seedDraft(db, { payload: { recipient: "Bo", recipientJid: "2@s.whatsapp.net", text: "Old" }, expiresAt: NOW - 1 });
    seedDraft(db, { payload: { recipient: "Cy", recipientJid: "3@s.whatsapp.net", text: "Done" }, status: "sent" });
    const email = seedDraft(db, { kind: "send_email", payload: { to: "ada@example.com", subject: "Re: Invoice", text: "Paid today." } });

    const items = buildApprovals(db, { now: NOW });
    // Oldest first: the plan (3 h ago), the two drafts (1 h ago, in the order they were made), then the action (now).
    assert.deepEqual(items.map((item) => [item.kind, item.id]), [["plan", run], ["message", draft], ["message", email], ["action", action]]);

    const [plan, message, mail, step] = items;
    assert.equal(plan.runId, run);
    assert.equal(plan.title, "Plan for: Plan the trip");
    assert.equal(plan.preview, "A short trip\n\n1. Search\n2. Compare");
    assert.equal(message.preview, "To Ada: Running late");
    assert.equal(message.expiresAt, NOW + HOUR);
    assert.equal(mail.preview, "To ada@example.com: Re: Invoice\nPaid today.");
    assert.equal(step.runId, run);
    assert.equal(step.actionClass, "send_message");
    assert.equal(step.preview, "post_message to Ada: running late");
  });
});

test("a draft preview never shows a secret and is clipped", async () => {
  await withDb(async (db) => {
    seedDraft(db, { kind: "mcp_call", payload: { server: "crm", tool: "update", args: { note: "x".repeat(2000), api_key: "sk-123" } } });
    const [item] = buildApprovals(db, { now: NOW });
    assert.equal(item.kind, "message");
    assert.equal(item.preview.includes("sk-123"), false);
    assert.ok(item.preview.length <= 600);
  });
});

test("the routes start a task with its plan held, go ahead, change it, and read it all back", async () => {
  await withAppApi(async ({ db, get, post }) => {
    const started = await post("/api/app/runs", { goal: "Sort the invoices" });
    assert.equal(started.status, 201);
    const { id } = await started.json();
    assert.equal(getRun(db, id).plan_review, 1, "an app task holds its plan unless told not to");
    const direct = await (await post("/api/app/runs", { goal: "Just do it", review_plan: false })).json();
    assert.equal(getRun(db, direct.id).plan_review, 0);
    assert.equal((await post("/api/app/runs", { goal: "   " })).status, 400);
    assert.equal((await post("/api/app/runs", {})).status, 400);

    // Make the first one look planned and waiting, as the runner leaves it.
    db.prepare("INSERT INTO run_steps(run_id, seq, title, instruction) VALUES (?, 1, 'One', 'Do one'), (?, 2, 'Two', 'Do two')").run(id, id);
    db.prepare("UPDATE runs SET state = 'waiting_approval', plan_summary = 'Two steps' WHERE id = ?").run(id);

    const approvals = await (await get("/api/app/approvals")).json();
    assert.deepEqual(approvals.items.map((item) => [item.kind, item.id]), [["plan", id]]);
    const detail = await (await get(`/api/app/runs/${id}`)).json();
    assert.equal(detail.run.steps.length, 2);
    assert.equal(detail.run.canChange, true);
    assert.equal((await get("/api/app/runs/9999")).status, 404);
    assert.equal((await get("/api/app/runs/abc")).status, 400);
    const runs = await (await get("/api/app/runs")).json();
    assert.ok(runs.items.some((card) => card.id === id && card.waitingForPlan));
    const timeline = await (await get("/api/app/timeline")).json();
    assert.ok(timeline.entries.some((entry) => entry.runId === id));

    assert.equal((await post(`/api/app/runs/${id}/change`, {})).status, 400);
    assert.equal((await post(`/api/app/runs/${id}/change`, { note: "shorter please" })).status, 200);
    assert.equal(getRun(db, id).state, "queued");
    assert.equal(getRun(db, id).steps.length, 0);
    assert.equal((await post(`/api/app/runs/${id}/go`, {})).status, 409, "nothing is waiting any more");
    assert.equal((await post(`/api/app/runs/9999/go`, {})).status, 404);

    db.prepare("INSERT INTO run_steps(run_id, seq, title, instruction) VALUES (?, 1, 'One', 'Do one')").run(id);
    db.prepare("UPDATE runs SET state = 'waiting_approval' WHERE id = ?").run(id);
    db.prepare("UPDATE run_plans SET revisions = 3 WHERE run_id = ?").run(id);
    const refused = await post(`/api/app/runs/${id}/change`, { note: "again" });
    assert.equal(refused.status, 409);
    assert.equal((await refused.json()).error.code, "TOO_MANY_CHANGES");
    assert.equal((await post(`/api/app/runs/${id}/go`, {})).status, 200);
    assert.equal(getRun(db, id).state, "queued");
  });
});

test("starting a task is refused while long-running work is switched off", async () => {
  await withAppApi(
    async ({ post }) => {
      const response = await post("/api/app/runs", { goal: "Sort the invoices" });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error.code, "AUTONOMY_OFF");
    },
    { env: { SPECTRA_AUTONOMY_KILL: "1" } },
  );
});

test("a chat reply carries the run it started", async () => {
  await withAppApi(async ({ db, get }) => {
    const channels = createChannelStore(db);
    const channel = channels.create({ name: "jobs" });
    const first = channels.addMessage(channel.id, { role: "user", text: "do the thing" }, NOW);
    const reply = channels.addMessage(channel.id, { role: "assistant", text: "Started goal #1." }, NOW + 1);
    const run = seedRun(db, { goal: "The thing" });
    db.prepare("INSERT INTO message_runs(channel_id, message_id, run_id) VALUES (?, ?, ?)").run(String(channel.id), reply, run);
    const page = await (await get(`/api/app/channels/${channel.id}/messages`)).json();
    assert.deepEqual(page.items.map((item) => [item.id, item.runId]), [[first, null], [reply, run]]);

    const user = Number(db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', 'hi', 'web', ?)").run(NOW).lastInsertRowid);
    const assistant = Number(db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'On it', 'web', ?)").run(NOW + 1).lastInsertRowid);
    db.prepare("INSERT INTO message_runs(channel_id, message_id, run_id) VALUES ('general', ?, ?)").run(assistant, run);
    const general = await (await get("/api/app/channels/general/messages")).json();
    assert.deepEqual(general.items.map((item) => [item.id, item.runId]), [[user, null], [assistant, run]]);
  });
});

