import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createRun } from "../lib/spectra/runs.js";
import { createRunTools } from "../lib/spectra/runTools.js";
import { createRunManager } from "../lib/spectra/runner.js";
import { ringWhenSettled, wantsRingWhenDone } from "../lib/spectra/jobAlarm.js";

function withDb(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-jobalarm-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(body(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

test("asking to be rung when a job is done is remembered with the job, and cleared once used", () =>
  withDb(async (db) => {
    const tools = createRunTools({ db, env: {}, now: Date.now, manager: { tick() {} } });
    const started = await tools.execute("start_goal", { goal: "Build the thing", ring_me_when_done: true });
    assert.equal(started.ok, true);
    assert.equal(wantsRingWhenDone(db, started.id), true);
    const plain = await tools.execute("start_goal", { goal: "Another, quieter job" });
    assert.equal(wantsRingWhenDone(db, plain.id), false);

    const asked = [];
    const phone = { ask: async (capability, args) => asked.push([capability, args]) };
    // 14:05 in Lagos is 13:05 UTC; the alarm is one minute later, in his own time.
    const now = () => Date.UTC(2027, 0, 14, 13, 5, 10);
    await ringWhenSettled({ db, phone, timezone: "Africa/Lagos", now }, { id: started.id, goal: "Build the thing", state: "done" });
    assert.deepEqual(asked, [["alarm", { time: "14:06", label: "Done: Build the thing" }]]);
    assert.equal(wantsRingWhenDone(db, started.id), false, "it rings once");
    await ringWhenSettled({ db, phone, timezone: "Africa/Lagos", now }, { id: started.id, goal: "Build the thing", state: "done" });
    assert.equal(asked.length, 1);
    await ringWhenSettled({ db, phone, timezone: "Africa/Lagos", now }, { id: plain.id, goal: "x", state: "done" });
    assert.equal(asked.length, 1, "a job that did not ask never rings");
  }));

test("a failed job rings too, and says so, and a phone that cannot be reached does not break the job", () =>
  withDb(async (db) => {
    const tools = createRunTools({ db, env: {}, now: Date.now, manager: { tick() {} } });
    const { id } = await tools.execute("start_goal", { goal: "Deploy it", ring_me_when_done: true });
    const asked = [];
    await ringWhenSettled({ db, phone: { ask: async (c, a) => asked.push(a.label) }, timezone: "Africa/Lagos", now: () => Date.UTC(2027, 0, 1, 0, 0, 0) }, { id, goal: "Deploy it", state: "failed" });
    assert.deepEqual(asked, ["Stuck: Deploy it"]);
    const second = (await tools.execute("start_goal", { goal: "Deploy again", ring_me_when_done: true })).id;
    await assert.doesNotReject(
      ringWhenSettled({ db, phone: { ask: async () => Promise.reject(new Error("phone off")) }, timezone: "Africa/Lagos", now: Date.now }, { id: second, goal: "Deploy again", state: "done" }),
    );
  }));

test("the runner tells its owner when a job finishes or fails, once, and a hook that throws cannot break the job", async () => {
  await withDb(async (db) => {
    const settled = [];
    const plan = JSON.stringify({ summary: "One step", steps: [{ title: "Only", instruction: "Do it" }] });
    const good = JSON.stringify({ note: "done", result: "ok", done: true });
    const verified = JSON.stringify({ goalMet: true, report: "Checked.", achieved: ["it"], unverified: [] });
    const manager = createRunManager({
      db,
      provider: {
        async generate(request) {
          const isVerify = String(request.messages?.[0]?.content || "").startsWith("You are checking a finished job");
          const text = isVerify ? verified : request.task === "plan" ? plan : good;
          return { text, toolCalls: [], model: "fake/model", usage: { prompt_tokens: 1, completion_tokens: 1 } };
        },
      },
      now: () => Date.UTC(2027, 0, 1, 9, 0),
      toolbox: { definitions: [], handles: () => false, execute: async () => ({ ok: true }) },
      notify: async () => {},
      onSettled: async (info) => {
        settled.push(info);
        throw new Error("the hook broke");
      },
    });
    const made = createRun(db, { goal: "Tell me when done", now: () => Date.UTC(2027, 0, 1, 9, 0) });
    await manager.runOnce(made.id);
    assert.equal(settled.length, 1);
    assert.deepEqual({ id: settled[0].id, goal: settled[0].goal, state: settled[0].state }, { id: made.id, goal: "Tell me when done", state: "done" });
  });
});
