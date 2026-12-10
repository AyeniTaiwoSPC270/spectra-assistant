import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createRunManager } from "../lib/spectra/runner.js";
import { createRun, getRun, listRunEvents, transitionRun } from "../lib/spectra/runs.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function setup(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-nag-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const clock = { value: 1_800_000_000_000 };
  const sent = [];
  const manager = createRunManager({
    db,
    provider: {
      generate: async () => {
        throw new Error("no model call expected");
      },
    },
    now: () => clock.value,
    sendText: async (text, metadata) => sent.push({ text, ...metadata }),
    env: { SPECTRA_RUN_TICK_MS: "5000" },
  });
  return Promise.resolve(run({ db, clock, sent, manager })).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

function waitingRun(db, clock) {
  const made = createRun(db, { goal: "Write the report", now: () => clock.value });
  transitionRun(db, made.id, "running", { now: clock.value });
  transitionRun(db, made.id, "waiting_approval", { now: clock.value, reason: "action_approval" });
  return made.id;
}

test("a job waiting on a yes is left alone for an hour, reminded, parked at 24 hours, then reminded daily", () =>
  setup(async ({ db, clock, sent, manager }) => {
    const id = waitingRun(db, clock);
    const start = clock.value;
    const reminders = () => sent.filter((entry) => entry.event === "approval_reminder").length;
    const parks = () => sent.filter((entry) => entry.event === "approval_parked").length;

    clock.value = start + 30 * 60_000;
    await manager.tick();
    assert.equal(sent.length, 0, "nothing in the first hour");

    clock.value = start + HOUR;
    await manager.tick();
    assert.equal(reminders(), 1);
    clock.value = start + 2 * HOUR;
    await manager.tick();
    assert.equal(reminders(), 1, "not nagged again within the day");

    clock.value = start + DAY;
    await manager.tick();
    assert.equal(parks(), 1);
    assert.equal(getRun(db, id).state, "paused", "parked: saved, and the owner can resume it");
    clock.value = start + DAY + HOUR;
    await manager.tick();
    assert.equal(parks(), 1, "parked once");

    clock.value = start + 2 * DAY + HOUR;
    await manager.tick();
    assert.equal(reminders(), 2, "a parked job is reminded daily");
    const kinds = listRunEvents(db, id, 50).map((event) => event.kind);
    assert.ok(kinds.includes("approval_reminder") && kinds.includes("approval_parked"));
  }));

test("a job that is not waiting on a yes is never nagged", () =>
  setup(async ({ db, clock, sent, manager }) => {
    const made = createRun(db, { goal: "Just paused", now: () => clock.value });
    transitionRun(db, made.id, "paused", { now: clock.value });
    clock.value += 3 * DAY;
    await manager.tick();
    assert.equal(sent.filter((entry) => /approval/.test(String(entry.event))).length, 0);
  }));
