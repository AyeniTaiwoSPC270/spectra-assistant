import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createRunManager } from "../lib/spectra/runner.js";
import { createRun, getRun, listRunSteps, listRunEvents } from "../lib/spectra/runs.js";

const PLAN = JSON.stringify({ summary: "Two steps", steps: [{ title: "First", instruction: "Do one" }, { title: "Second", instruction: "Do two" }] });
const GOOD = JSON.stringify({ note: "done", result: "ok", done: true });
const VERIFIED = JSON.stringify({ goalMet: true, report: "Checked.", achieved: ["both"], unverified: [] });

// `stepPlan` is the order of outcomes for step calls: true succeeds, a string throws with that code.
function build(stepPlan) {
  const prompts = [];
  const provider = {
    async generate(request) {
      const isVerify = String(request.messages?.[0]?.content || "").startsWith("You are checking a finished job");
      const usage = { prompt_tokens: 1, completion_tokens: 1 };
      if (isVerify) return { text: VERIFIED, toolCalls: [], model: "fake/model", usage };
      if (request.task === "plan") return { text: PLAN, toolCalls: [], model: "fake/model", usage };
      prompts.push(String(request.messages?.[1]?.content || ""));
      const outcome = stepPlan.shift();
      if (outcome === undefined) throw new Error("unscripted step call");
      if (outcome !== true) throw Object.assign(new Error("the step broke"), { code: outcome });
      return { text: GOOD, toolCalls: [], model: "fake/model", usage };
    },
  };
  return { provider, prompts };
}

async function withManager(stepPlan, body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-retry-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const sent = [];
    const { provider, prompts } = build(stepPlan);
    const now = () => Date.UTC(2026, 11, 10, 9, 0);
    const manager = createRunManager({
      db,
      provider,
      now,
      toolbox: { definitions: [], handles: () => false, execute: async () => ({ ok: true }) },
      notify: async (text, metadata) => sent.push({ text, ...metadata }),
    });
    const created = createRun(db, { goal: "Two part job", now });
    await body({ db, manager, sent, prompts, id: created.id });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a step that fails once is retried with the failure in front of it, and the owner is told once", () =>
  withManager(["STEP_BROKEN", true, true], async ({ db, manager, sent, prompts, id }) => {
    await manager.runOnce(id);
    await manager.runOnce(id);
    assert.equal(getRun(db, id).state, "done", "the retry got it through");
    assert.match(prompts[1], /STEP_BROKEN|previousFailure/, "the retry is told what went wrong so it can change approach");
    assert.equal(sent.filter((entry) => entry.event === "step_retry").length, 1, "one note about the retry");
    assert.equal(listRunSteps(db, id)[0].attempts, 2);
  }));

test("the same step failing twice pauses the job and asks instead of failing it", () =>
  withManager(["STEP_BROKEN", "STEP_BROKEN"], async ({ db, manager, sent, id }) => {
    await manager.runOnce(id);
    await manager.runOnce(id);
    const run = getRun(db, id);
    assert.equal(run.state, "paused");
    assert.equal(run.failure_reason, "step_failed_twice");
    assert.equal(sent.filter((entry) => entry.event === "step_blocked").length, 1);
    assert.ok(listRunEvents(db, id, 100).some((event) => event.kind === "step_blocked"));
  }));
