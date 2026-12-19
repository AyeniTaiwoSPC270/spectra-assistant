// tests/pcAgentStop.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createPcAgent } from "../lib/spectra/pcAgent/index.js";
import { runOwnerStop } from "../lib/spectra/ownerStop.js";

/**
 * His "stop" is handled before the model, so it never reaches pc_stop. These tests prove the owner-stop
 * path itself ends a PC task that is in flight and turns auto mode off.
 */

const ENV = { SPECTRA_PC_TOKEN: "t".repeat(30), SPECTRA_PC_LINK_PORT: "0" };

function withDb(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-pc-stop-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(fn(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

test("his stop word ends a PC task mid-step: abort goes out, no act follows, auto mode is off", () =>
  withDb(async (db) => {
    const calls = [];
    const link = {
      status: () => ({ connected: true, lastSeenAt: 0 }),
      async request(type) {
        calls.push(type);
        if (type === "look") return { ok: true, jpeg: `shot${calls.length}`, width: 100, height: 100, screen: { width: 100, height: 100 }, window: "Notepad" };
        return { ok: true };
      },
      listen: async () => 0,
      close: async () => {},
    };
    let thinking;
    let release;
    const thought = new Promise((resolve) => (thinking = resolve));
    const decide = () => {
      thinking();
      return new Promise((resolve) => (release = resolve));
    };
    const pcAgent = createPcAgent({ env: ENV, db, link, decide });
    assert.equal((await pcAgent.tools.execute("pc_auto", { action: "start", minutes: 30 })).ok, true);
    assert.equal(pcAgent.auto.active(), true);
    const task = pcAgent.tools.execute("pc_do", { task: "open the file menu" });
    await thought;
    const outcome = await runOwnerStop({ db, intent: "stop", origin: "whatsapp", destination: "owner@s.whatsapp.net", now: 1, pcAgent });
    release({ ok: true, action: { kind: "click", x: 5, y: 5, label: "File" } });
    await task;
    assert.ok(calls.includes("abort"), "abort must reach the PC");
    assert.equal(calls.includes("act"), false, "no act may go out after his stop");
    assert.equal(pcAgent.auto.active(), false, "auto mode must be off after his stop");
    assert.match(outcome.message, /Stopped what I was doing on his PC\./);
  }));

test("the stop reply names the PC only when the PC agent is on", () =>
  withDb(async (db) => {
    const off = createPcAgent({ env: {}, db });
    const quiet = await runOwnerStop({ db, intent: "stop", origin: "web", destination: "app", now: 1, pcAgent: off });
    assert.doesNotMatch(quiet.message, /PC/);
    assert.match(quiet.message, /Nothing else is running\./);
    const none = await runOwnerStop({ db, intent: "stop", origin: "web", destination: "app2", now: 2 });
    assert.doesNotMatch(none.message, /PC/);

    const link = { status: () => ({ connected: false, lastSeenAt: null }), request: async () => ({ ok: false, code: "PC_OFFLINE" }), listen: async () => 0, close: async () => {} };
    const on = createPcAgent({ env: ENV, db, link });
    const named = await runOwnerStop({ db, intent: "stop", origin: "web", destination: "app3", now: 3, pcAgent: on });
    assert.match(named.message, /Stopped what I was doing on his PC\./);
  }));

test("a PC stop that throws never blocks the rest of his stop", () =>
  withDb(async (db) => {
    const broken = { enabled: true, async stopAll() { throw new Error("link exploded"); } };
    const outcome = await runOwnerStop({ db, intent: "stop", origin: "web", destination: "app", now: 1, pcAgent: broken });
    assert.equal(outcome.stopped, 0);
    assert.match(outcome.message, /Nothing else is running\./);
  }));

test("a continue does not touch the PC", () =>
  withDb(async (db) => {
    let stops = 0;
    const pcAgent = { enabled: true, async stopAll() { stops += 1; } };
    const stoppedAt = new Map();
    await runOwnerStop({ db, intent: "stop", origin: "web", destination: "app", now: 1, stoppedAt, pcAgent });
    const back = await runOwnerStop({ db, intent: "resume", origin: "web", destination: "app", now: 2, stoppedAt, pcAgent });
    assert.match(back.message, /Back\./);
    assert.equal(stops, 1);
  }));
