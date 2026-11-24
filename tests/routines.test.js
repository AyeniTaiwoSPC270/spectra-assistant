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
