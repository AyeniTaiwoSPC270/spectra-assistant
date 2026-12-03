import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createRunManager } from "../lib/spectra/runner.js";
import {
  MAX_PLAN_REVISIONS,
  approvePlan,
  changePlan,
  createRun,
  getRun,
  onRunEvent,
  resolveBudgets,
  resumeRun,
} from "../lib/spectra/runs.js";
import { createRunTools } from "../lib/spectra/runTools.js";

const TZ = "Africa/Lagos";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-plan-review-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function clockAt(value) {
  const clock = { value };
  const now = () => clock.value;
  now.clock = clock;
  return now;
}

function fakeProvider(scripts) {
  const calls = [];
  return {
    calls,
    async generate(request) {
      calls.push(request);
      const isVerify = String(request.messages?.[0]?.content || "").startsWith("You are checking a finished job");
      const entry = scripts[isVerify ? "verify" : request.task];
      const next = Array.isArray(entry) ? entry.shift() : entry;
      if (next === undefined) throw new Error(`No scripted answer for ${isVerify ? "verify" : request.task}`);
      const text = typeof next === "string" ? next : next.text;
      return { text, toolCalls: [], model: "fake/model", usage: { prompt_tokens: 100, completion_tokens: 50 } };
    },
  };
}

// The runner asks for the verdict with task "plan" too, so planner calls are told apart by their prompt.
const planCalls = (provider) => provider.calls.filter((call) => String(call.messages?.[0]?.content).startsWith("You are planning"));

const planText = (count = 2) =>
  JSON.stringify({ summary: "Small steps", steps: Array.from({ length: count }, (_, i) => ({ title: `Step ${i + 1}`, instruction: `Do part ${i + 1}` })) });

const toolbox = { definitions: [], handles: () => false, execute: async () => ({ ok: true }) };

function managerFor(db, provider, now, notices = []) {
  return createRunManager({ db, provider, env: {}, now, timezone: TZ, toolbox, notify: async (text, meta) => notices.push({ text, meta }) });
}

test("a plan-review run plans, then holds for a go-ahead without starting", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 11, 3, 9, 0));
    const provider = fakeProvider({ plan: planText(2) });
    const notices = [];
    const manager = managerFor(db, provider, now, notices);
    const created = createRun(db, { goal: "Sort the invoices", now, budgets: resolveBudgets({}), planReview: true });
    assert.equal(await manager.runOnce(created.id), null);
    const run = getRun(db, created.id);
    assert.equal(run.state, "waiting_approval");
    assert.equal(run.plan_review, 1);
    assert.equal(run.steps.length, 2);
    assert.ok(run.steps.every((step) => step.status === "pending"));
    assert.equal(planCalls(provider).length, 1);
    assert.ok(notices.some((n) => n.meta.event === "approval_required" && n.meta.kind === "plan" && n.meta.runId === created.id));
    assert.equal(notices.some((n) => /^Starting/.test(n.text)), false, "a plan waiting for a yes has not started");
  });
});

test("going ahead runs the plan it showed, without planning again", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 11, 3, 9, 0));
    const provider = fakeProvider({
      plan: planText(1),
      step: [{ text: JSON.stringify({ note: "Did it", result: "Done it", done: true }) }],
      verify: JSON.stringify({ goalMet: true, report: "Checked.", achieved: ["it"], unverified: [] }),
    });
    const manager = managerFor(db, provider, now);
    const created = createRun(db, { goal: "Do one thing", now, budgets: resolveBudgets({}), planReview: true });
    await manager.runOnce(created.id);
    assert.deepEqual(approvePlan(db, created.id, now), { ok: true, id: created.id });
    assert.equal(getRun(db, created.id).state, "queued");
    assert.equal(await manager.runOnce(created.id), true);
    assert.equal(getRun(db, created.id).state, "done");
    assert.equal(planCalls(provider).length, 1);
  });
});

test("the hours a plan waits do not count against the run's time", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 11, 3, 22, 0));
    const manager = managerFor(db, fakeProvider({ plan: planText(1) }), now);
    const created = createRun(db, { goal: "Overnight", now, budgets: resolveBudgets({ SPECTRA_RUN_MAX_MINUTES: "30" }), planReview: true });
    await manager.runOnce(created.id);
    now.clock.value += 9 * 60 * 60 * 1000;
    assert.equal(approvePlan(db, created.id, now).ok, true, "approving in the morning is not 'out of time'");
    assert.ok(getRun(db, created.id).deadline_at > now());
  });
});

test("changing the plan sends the note to the planner and holds the new plan too", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 11, 3, 9, 0));
    const provider = fakeProvider({ plan: [planText(2), planText(1)] });
    const manager = managerFor(db, provider, now);
    const created = createRun(db, { goal: "Research it", now, budgets: resolveBudgets({}), planReview: true });
    await manager.runOnce(created.id);
    assert.deepEqual(changePlan(db, created.id, "Skip the second step, one is enough", now), { ok: true, id: created.id });
    assert.equal(getRun(db, created.id).state, "queued");
    assert.equal(getRun(db, created.id).steps.length, 0);
    await manager.runOnce(created.id);
    const run = getRun(db, created.id);
    assert.equal(run.state, "waiting_approval");
    assert.equal(run.steps.length, 1);
    assert.equal(run.plan_revisions, 1);
    const second = planCalls(provider)[1];
    assert.match(second.messages[1].content, /Skip the second step/);
  });
});

test("a plan can be changed three times, not four, and needs a note", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 11, 3, 9, 0));
    const provider = fakeProvider({ plan: Array.from({ length: 5 }, () => planText(1)) });
    const manager = managerFor(db, provider, now);
    const created = createRun(db, { goal: "Fussy", now, budgets: resolveBudgets({}), planReview: true });
    await manager.runOnce(created.id);
    assert.equal(changePlan(db, created.id, "   ", now).code, "NOTE_EMPTY");
    for (let i = 0; i < MAX_PLAN_REVISIONS; i += 1) {
      assert.equal(changePlan(db, created.id, `change ${i}`, now).ok, true);
      await manager.runOnce(created.id);
    }
    assert.equal(changePlan(db, created.id, "one more", now).code, "TOO_MANY_CHANGES");
  });
});

test("only a plan that is waiting can be approved or changed, and the old resume cannot skip the review", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 11, 3, 9, 0));
    const plain = createRun(db, { goal: "No review", now, budgets: resolveBudgets({}) });
    assert.equal(approvePlan(db, plain.id, now).code, "NO_PLAN_WAITING");
    assert.equal(approvePlan(db, 999, now).code, "RUN_UNKNOWN");
    const manager = managerFor(db, fakeProvider({ plan: planText(1) }), now);
    const reviewed = createRun(db, { goal: "Review me", now, budgets: resolveBudgets({}), planReview: true });
    assert.equal(approvePlan(db, reviewed.id, now).code, "PLAN_NOT_READY", "not planned yet");
    await manager.runOnce(reviewed.id);
    assert.equal(resumeRun(db, reviewed.id, now).code, "PLAN_NOT_APPROVED");
    assert.equal(getRun(db, reviewed.id).state, "waiting_approval");
  });
});

test("every run event is announced to listeners, and a listener that throws is ignored", async () => {
  await withDb(async (db) => {
    const seen = [];
    const off = onRunEvent((event) => seen.push(event.kind));
    const offBad = onRunEvent(() => {
      throw new Error("boom");
    });
    createRun(db, { goal: "Announce me", now: () => 5, budgets: resolveBudgets({}) });
    off();
    offBad();
    assert.ok(seen.includes("created"));
  });
});

test("start_goal can ask for the plan to be reviewed first", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 11, 3, 9, 0));
    const tools = createRunTools({ db, manager: { tick: async () => {} }, env: {}, now });
    const started = await tools.execute("start_goal", { goal: "Compare three options", review_plan: true });
    assert.equal(started.ok, true);
    assert.equal(getRun(db, started.id).plan_review, 1);
    assert.match(started.text, /plan/i);
  });
});
