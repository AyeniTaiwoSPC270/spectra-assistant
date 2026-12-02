import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { getRun, listRunSteps } from "../lib/spectra/runs.js";
import {
  approveRoutine,
  createRoutine,
  createRoutineTools,
  dueRoutines,
  listRoutines,
  rejectRoutine,
  runRoutine,
  tickDueRoutines,
} from "../lib/spectra/routines.js";
import { createRunManager } from "../lib/spectra/runner.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);
const TZ = "Africa/Lagos";
const at = (value) => dayjs.tz(value, TZ).valueOf();

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-routine-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const steps = [
  { title: "Collect the numbers", instruction: "Read the week's figures." },
  { title: "Write the summary", instruction: "Write three lines from the figures." },
];

test("a routine is pending until the owner approves it, then runs with a fixed plan", async () => {
  await withDb(async (db) => {
    const created = createRoutine(db, { name: "Monday numbers", steps }, at("2026-11-24 10:00"));
    assert.equal(created.ok, true);
    assert.equal(created.status, "pending");
    assert.equal(runRoutine(db, created.id, { now: at("2026-11-24 10:01") }).ok, false);

    const approved = approveRoutine(db, created.id, at("2026-11-24 10:02"));
    assert.equal(approved.ok, true);
    assert.equal(listRoutines(db)[0].status, "active");

    const run = runRoutine(db, created.id, { now: at("2026-11-24 10:03") });
    assert.equal(run.ok, true);
    const row = getRun(db, run.id);
    assert.equal(row.origin, "routine");
    assert.equal(row.routine_id, created.id);
    assert.equal(row.plan_summary, "Fixed routine: Monday numbers");
    assert.deepEqual(
      listRunSteps(db, run.id).map((step) => step.title),
      ["Collect the numbers", "Write the summary"],
    );
    assert.equal(listRoutines(db)[0].run_count, 1);
  });
});

test("a routine run does not plan again: it executes the stored steps and records reliability", async () => {
  await withDb(async (db) => {
    const created = createRoutine(db, { name: "Weekly check", steps }, at("2026-11-24 10:00"));
    approveRoutine(db, created.id, at("2026-11-24 10:01"));
    const started = runRoutine(db, created.id, { now: at("2026-11-24 10:02") });
    const calls = [];
    const provider = {
      async generate(request) {
        calls.push(request.task);
        const system = String(request.messages?.[0]?.content || "");
        if (system.startsWith("You are checking a finished job")) {
          return {
            text: JSON.stringify({ goalMet: true, report: "Both steps done.", achieved: ["summary"], unverified: [] }),
            toolCalls: [],
            usage: { prompt_tokens: 20, completion_tokens: 10 },
          };
        }
        return {
          text: JSON.stringify({ note: "step finished", result: "figures read", done: true }),
          toolCalls: [],
          usage: { prompt_tokens: 20, completion_tokens: 10 },
        };
      },
    };
    const manager = createRunManager({
      db,
      provider,
      env: { SPECTRA_QUIET: "off" },
      now: () => at("2026-11-24 10:03"),
      notify: async () => {},
      log: () => {},
    });
    await manager.runOnce(started.id);
    assert.equal(getRun(db, started.id).state, "done");
    assert.equal(calls.filter((task) => task === "plan").length, 1, "only the verification uses the plan route; no planning pass");
    const routine = listRoutines(db)[0];
    assert.equal(routine.success_count, 1);
    assert.equal(routine.failure_count, 0);
  });
});

test("a weekly routine fires once per local day inside the catch-up window", async () => {
  await withDb(async (db) => {
    // 24 Nov 2026 is a Tuesday (day 2).
    const created = createRoutine(
      db,
      { name: "Tuesday report", steps, trigger: { kind: "weekly", day: 2, time: "09:00" } },
      at("2026-11-23 10:00"),
    );
    approveRoutine(db, created.id, at("2026-11-23 10:01"));
    assert.equal(dueRoutines(db, at("2026-11-24 08:00"), TZ).length, 0);
    assert.equal(dueRoutines(db, at("2026-11-24 09:10"), TZ).length, 1);
    assert.equal(dueRoutines(db, at("2026-11-24 09:20"), TZ).length, 0, "state key prevents a second run");
    assert.equal(dueRoutines(db, at("2026-11-25 09:10"), TZ).length, 0, "wrong weekday");
  });
});

test("rejection removes a proposed routine and the tools validate steps", async () => {
  await withDb(async (db) => {
    const tools = createRoutineTools({ db, now: () => at("2026-11-24 10:00") });
    assert.equal(tools.execute("create_routine", { name: "x", steps: [] }).ok, false);
    const created = tools.execute("create_routine", { name: "Empty-ish", steps });
    assert.equal(created.ok, true);
    assert.equal(rejectRoutine(db, created.id).ok, true);
    assert.equal(listRoutines(db).length, 0);
  });
});

test("tickDueRoutines starts the run and nudges the manager", async () => {
  await withDb(async (db) => {
    const created = createRoutine(
      db,
      { name: "Tuesday tick", steps, trigger: { kind: "weekly", day: 2, time: "09:00" } },
      at("2026-11-23 10:00"),
    );
    approveRoutine(db, created.id, at("2026-11-23 10:01"));
    let ticked = 0;
    const result = tickDueRoutines({
      db,
      now: () => at("2026-11-24 09:30"),
      timezone: TZ,
      manager: { tick: async () => { ticked += 1; } },
    });
    assert.equal(result.started.length, 1);
    assert.equal(ticked, 1);
  });
});

// --- Part B: a routine learned from a run that worked --------------------------------

import { createRun } from "../lib/spectra/runs.js";
import { saveRoutineFromRun } from "../lib/spectra/routines.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";

function finishedRun(db, { goal = "Check the weekly numbers", autonomy = "draft", origin = "goal", state = "done", steps: list = null } = {}) {
  const created = createRun(db, { goal, autonomy, origin });
  const rows = list || [
    { title: "Collect the numbers", instruction: "Read the week's figures.", note: "Read 3 sheets; total was 41" },
    { title: "Write the summary", instruction: "Write three lines from the figures.", note: "Wrote 3 lines" },
  ];
  rows.forEach((step, index) =>
    db
      .prepare("INSERT INTO run_steps(run_id, seq, title, instruction, status, note) VALUES (?, ?, ?, ?, 'done', ?)")
      .run(created.id, index + 1, step.title, step.instruction, step.note ?? null),
  );
  db.prepare("UPDATE runs SET state = ? WHERE id = ?").run(state, created.id);
  return created.id;
}

test("a finished run becomes a pending routine built from what it actually did", async () => {
  await withDb(async (db) => {
    const runId = finishedRun(db);
    const saved = saveRoutineFromRun(db, runId, {});
    assert.equal(saved.ok, true);
    assert.equal(saved.status, "pending");
    const [routine] = listRoutines(db);
    assert.equal(routine.status, "pending", "nothing is active until he approves it");
    assert.equal(routine.name, "Check the weekly numbers");
    assert.equal(routine.autonomy, "draft");
    assert.equal(routine.steps.length, 2);
    assert.match(routine.steps[0].instruction, /^Read the week's figures\./);
    assert.match(routine.steps[0].instruction, /Last time: Read 3 sheets; total was 41/);
    assert.ok(routine.steps.every((step) => step.instruction.length <= 1200));
    assert.match(saved.confirmation, new RegExp(`/approve routine ${saved.id}`));
  });
});

test("only a run that finished well, once, and was not itself a routine can be saved", async () => {
  await withDb(async (db) => {
    assert.equal(saveRoutineFromRun(db, 999, {}).code, "RUN_UNKNOWN");
    assert.equal(saveRoutineFromRun(db, finishedRun(db, { state: "failed" }), {}).code, "RUN_NOT_DONE");
    assert.equal(saveRoutineFromRun(db, finishedRun(db, { origin: "routine" }), {}).code, "ALREADY_A_ROUTINE");
    assert.equal(saveRoutineFromRun(db, finishedRun(db, { steps: [] }), {}).code, "RUN_HAS_NO_STEPS");
    const runId = finishedRun(db);
    assert.equal(saveRoutineFromRun(db, runId, {}).ok, true);
    const again = saveRoutineFromRun(db, runId, {});
    assert.equal(again.ok, false);
    assert.equal(again.code, "ALREADY_SAVED");
    assert.equal(listRoutines(db).length, 1);
  });
});

test("a pre-approved run is saved as act-with-approval: a routine never inherits a grant", async () => {
  await withDb(async (db) => {
    const saved = saveRoutineFromRun(db, finishedRun(db, { autonomy: "pre_approved" }), { name: "  My weekly check  " });
    assert.equal(saved.ok, true);
    const [routine] = listRoutines(db);
    assert.equal(routine.autonomy, "act_with_approval");
    assert.equal(routine.name, "My weekly check");
  });
});

test("/routine save and the save_routine_from_run tool both propose, and neither activates", async () => {
  await withDb(async (db) => {
    const first = finishedRun(db, { goal: "Look at the football table" });
    const reply = await handleDirectCommand({ command: "routine", args: ["save", String(first), "League", "check"], db, now: Date.now(), timezone: TZ, transport: "telegram" });
    assert.match(reply, /Routine #\d+ "League check"/);
    assert.match(reply, /\/approve routine/);

    const second = finishedRun(db, { goal: "Draft the Friday note" });
    const tools = createRoutineTools({ db });
    assert.equal(tools.handles("save_routine_from_run"), true);
    const result = tools.execute("save_routine_from_run", { run_id: second });
    assert.equal(result.ok, true);
    assert.deepEqual(listRoutines(db).map((row) => row.status), ["pending", "pending"]);
  });
});

test("a finished goal offers to be kept; a routine's own run and a failure do not", async () => {
  await withDb(async (db) => {
    const sent = [];
    const verdict = (goalMet, achieved = ["x"]) => JSON.stringify({ goalMet, report: "Report.", achieved, unverified: [] });
    const run = async (goal, origin, goalMet, achieved) => {
      const scripts = {
        plan: JSON.stringify({ summary: "s", steps: [{ title: "Do it", instruction: "Do it." }] }),
        step: [{ text: JSON.stringify({ note: "ok", result: "x", done: true }) }],
        verify: verdict(goalMet, achieved),
      };
      const provider = {
        async generate(request) {
          const isVerify = String(request.messages?.[0]?.content || "").startsWith("You are checking a finished job");
          const entry = scripts[isVerify ? "verify" : request.task];
          const next = Array.isArray(entry) ? entry.shift() : entry;
          return typeof next === "string"
            ? { text: next, toolCalls: [], model: "m", usage: { prompt_tokens: 1, completion_tokens: 1 } }
            : { toolCalls: [], model: "m", usage: { prompt_tokens: 1, completion_tokens: 1 }, ...next };
        },
      };
      const manager = createRunManager({
        db, provider, env: {}, now: Date.UTC(2026, 11, 2, 9, 0),
        toolbox: { definitions: [], handles: () => false, execute: async () => ({}) },
        notify: async (text, metadata) => sent.push({ text, metadata }),
      });
      const created = createRun(db, { goal, origin, now: Date.UTC(2026, 11, 2, 9, 0) });
      await manager.runOnce(created.id);
      return { id: created.id, report: sent.filter(({ metadata }) => metadata.event === "finished").at(-1)?.text || "" };
    };
    const good = await run("A goal that works", "goal", true, ["x"]);
    assert.match(good.report, new RegExp(`/routine save ${good.id}`));
    const viaRoutine = await run("Routine: weekly", "routine", true, ["x"]);
    assert.doesNotMatch(viaRoutine.report, /routine save/);
    const failed = await run("A goal that fails", "goal", false, []);
    assert.doesNotMatch(failed.report, /routine save/);
  });
});
