import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createRun, getRun, pauseRun, transitionRun } from "../lib/spectra/runs.js";
import { createRunManager } from "../lib/spectra/runner.js";
import { createRoutine, approveRoutine, tickDueRoutines } from "../lib/spectra/routines.js";
import { createProactivity } from "../lib/spectra/proactivity.js";
import { createPauseSwitch } from "../lib/spectra/pause.js";
import { applyReset, previewReset } from "../lib/spectra/reset.js";
import { createRules } from "../lib/spectra/rules.js";
import { rememberLesson } from "../lib/spectra/lessons.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-pause-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const T = 1_800_000_000_000;
const newRun = (db) => createRun(db, { goal: "Look into the thing", now: T }).id;
const count = (db, sql) => db.prepare(sql).get().n;

test("pausing parks queued and running runs, and resuming brings back only those", async () => {
  await withDb(async (db) => {
    const queued = newRun(db);
    const running = newRun(db);
    transitionRun(db, running, "running", { now: T });
    const done = newRun(db);
    transitionRun(db, done, "running", { now: T });
    transitionRun(db, done, "done", { now: T });
    const byHand = newRun(db);
    pauseRun(db, byHand, T, "owner");

    const pause = createPauseSwitch({ db, now: () => T });
    assert.equal(pause.isPaused(), false);
    const on = pause.set(true);
    assert.deepEqual(on, { paused: true, runsChanged: 2 });
    assert.equal(pause.isPaused(), true);
    assert.equal(pause.since(), T);
    assert.equal(getRun(db, queued).state, "paused");
    assert.equal(getRun(db, running).state, "paused");
    assert.equal(getRun(db, done).state, "done");

    const off = pause.set(false);
    assert.equal(off.paused, false);
    assert.equal(off.runsChanged, 2);
    assert.equal(pause.isPaused(), false);
    assert.equal(getRun(db, queued).state, "queued");
    assert.equal(getRun(db, running).state, "queued");
    assert.equal(getRun(db, byHand).state, "paused", "a run he paused himself stays paused");
  });
});

test("pausing twice keeps what the first pause remembered", async () => {
  await withDb(async (db) => {
    const first = newRun(db);
    const pause = createPauseSwitch({ db, now: () => T });
    pause.set(true);
    const second = newRun(db);
    pause.set(true);
    pause.set(false);
    assert.equal(getRun(db, first).state, "queued");
    assert.equal(getRun(db, second).state, "queued");
  });
});

test("while paused nothing starts on its own", async () => {
  await withDb(async (db) => {
    const pause = createPauseSwitch({ db, now: () => T });
    pause.set(true);

    const queued = newRun(db);
    const manager = createRunManager({
      db,
      provider: { generate: async () => ({ text: "{}" }) },
      toolbox: { definitions: [], execute: async () => ({ ok: true }) },
      env: { SPECTRA_QUIET: "off" },
      now: () => T,
      notify: async () => {},
      retryDelayMs: 0,
      pause,
    });
    const ticked = await manager.tick();
    assert.equal(ticked.paused, true);
    assert.equal(ticked.started, 0);
    assert.equal(getRun(db, queued).state, "queued", "a new run waits for the switch");

    const routine = createRoutine(db, { name: "Weekly look", steps: [{ title: "Look", instruction: "Look at the thing" }], trigger: { kind: "weekly", day: 0, time: "00:00" } }, T);
    approveRoutine(db, routine.id, T);
    const before = count(db, "SELECT COUNT(*) n FROM runs");
    const routines = tickDueRoutines({ db, env: {}, now: () => T + 86_400_000, timezone: "UTC", pause });
    assert.equal(routines.paused, true);
    assert.deepEqual(routines.started, []);
    assert.equal(count(db, "SELECT COUNT(*) n FROM runs"), before);

    const sent = [];
    const proactivity = createProactivity({
      db,
      env: { SPECTRA_QUIET: "off" },
      now: () => T,
      notify: async (text) => sent.push(text),
      pause,
    });
    const proactive = await proactivity.tick();
    assert.deepEqual(proactive, { paused: true });
    assert.equal(sent.length, 0);
  });
});

test("a reset preview counts what would go and removes nothing", async () => {
  await withDb(async (db) => {
    db.prepare("INSERT INTO memories(content, tags, created_at, updated_at, kind) VALUES ('He likes tea', '', ?, ?, 'fact')").run(T, T);
    db.prepare("INSERT INTO memories(content, tags, created_at, updated_at, kind) VALUES ('Works at night', '', ?, ?, 'profile')").run(T, T);
    rememberLesson(db, { kind: "correction", text: "Keep it short" }, T);
    const rules = createRules(db, { now: () => T });
    rules.setMode("send_message", "free");
    rules.setCeiling("mail", "read");

    const memory = previewReset(db, "memory");
    assert.equal(memory.ok, true);
    assert.equal(memory.counts.memories, 1);
    assert.equal(memory.counts.lessons, 1);
    assert.equal(memory.counts.profile, 0, "the memory level does not touch the profile");
    assert.equal(memory.counts.rules, 0);

    const everything = previewReset(db, "everything");
    assert.equal(everything.counts.profile, 1);
    assert.equal(everything.counts.rules, 1);
    assert.equal(everything.counts.ceilings, 1);
    assert.equal(count(db, "SELECT COUNT(*) n FROM memories"), 2, "a preview deletes nothing");
    assert.deepEqual(previewReset(db, "nonsense"), { ok: false, code: "INVALID_LEVEL" });
  });
});

test("forgetting what she learned keeps the profile, routines and rules, and logs counts only", async () => {
  await withDb(async (db) => {
    db.prepare("INSERT INTO memories(content, tags, created_at, updated_at, kind) VALUES ('He likes tea', '', ?, ?, 'fact')").run(T, T);
    db.prepare("INSERT INTO memories(content, tags, created_at, updated_at, kind) VALUES ('Works at night', '', ?, ?, 'profile')").run(T, T);
    rememberLesson(db, { kind: "correction", text: "Keep it short" }, T);
    createRoutine(db, { name: "Keep me", steps: [{ title: "a", instruction: "b" }] }, T);
    createRules(db, { now: () => T }).setMode("send_message", "free");

    const result = applyReset(db, "memory", T);
    assert.equal(result.ok, true);
    assert.equal(result.deleted.memories, 1);
    assert.equal(result.deleted.lessons, 1);
    assert.equal(count(db, "SELECT COUNT(*) n FROM memories WHERE kind = 'profile'"), 1);
    assert.equal(count(db, "SELECT COUNT(*) n FROM routines"), 1);
    assert.equal(count(db, "SELECT COUNT(*) n FROM standing_rules"), 1);

    const row = db.prepare("SELECT detail FROM audit_log WHERE event = 'memories_reset'").get();
    const detail = JSON.parse(row.detail);
    assert.ok(Object.values(detail).every((value) => typeof value === "number"), "counts only");
    assert.equal(JSON.stringify(detail).includes("tea"), false);
  });
});

test("resetting everything leaves chat, pairing, connections and the team alone", async () => {
  await withDb(async (db) => {
    db.prepare("INSERT INTO memories(content, tags, created_at, updated_at, kind) VALUES ('He likes tea', '', ?, ?, 'fact')").run(T, T);
    db.prepare("INSERT INTO memories(content, tags, created_at, updated_at, kind) VALUES ('Works at night', '', ?, ?, 'profile')").run(T, T);
    createRoutine(db, { name: "Drop me", steps: [{ title: "a", instruction: "b" }] }, T);
    db.prepare("INSERT INTO watchers(kind, target, label, created_at, updated_at) VALUES ('web', 'https://example.com', 'x', ?, ?)").run(T, T);
    const rules = createRules(db, { now: () => T });
    rules.setMode("send_message", "free");
    rules.setCeiling("mail", "read");
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', 'hello', 'web', ?)").run(T);
    db.prepare("INSERT INTO devices(token_hash, name, created_at, last_seen_at) VALUES ('h', 'Pixel', ?, ?)").run(T, T);

    const before = {
      conversations: count(db, "SELECT COUNT(*) n FROM conversations"),
      devices: count(db, "SELECT COUNT(*) n FROM devices"),
    };
    const result = applyReset(db, "everything", T);
    assert.equal(result.ok, true);
    for (const table of ["memories", "routines", "watchers", "standing_rules", "app_ceilings", "run_grants"])
      assert.equal(count(db, `SELECT COUNT(*) n FROM ${table}`), 0, table);
    assert.equal(count(db, "SELECT COUNT(*) n FROM conversations"), before.conversations);
    assert.equal(count(db, "SELECT COUNT(*) n FROM devices"), before.devices);
    assert.deepEqual(applyReset(db, "nonsense", T), { ok: false, code: "INVALID_LEVEL" });
  });
});
