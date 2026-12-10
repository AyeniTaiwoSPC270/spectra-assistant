import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createRunManager } from "../lib/spectra/runner.js";
import { createRun, getRun, listRunEvents, resolveBudgets } from "../lib/spectra/runs.js";

// Each model call reports a real charge, so spend moves with the script.
function provider(scripts) {
  return {
    async generate(request) {
      const isVerify = String(request.messages?.[0]?.content || "").startsWith("You are checking a finished job");
      const entry = scripts[isVerify ? "verify" : request.task];
      const next = Array.isArray(entry) ? entry.shift() : entry;
      if (next === undefined) throw new Error(`No scripted answer for ${request.task}`);
      return { text: next.text ?? next, toolCalls: [], model: "fake/model", usage: { prompt_tokens: 10, completion_tokens: 10, cost: next.cost ?? 0 } };
    },
  };
}

test("a job is warned about once at 80 percent of its ceiling and paused at the ceiling", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-spend-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const now = () => Date.UTC(2026, 11, 10, 9, 0);
    const sent = [];
    const plan = JSON.stringify({
      summary: "Three steps",
      steps: [1, 2, 3].map((n) => ({ title: `Step ${n}`, instruction: `Do ${n}` })),
    });
    const step = (cost) => ({ text: JSON.stringify({ note: "done", result: "ok", done: true }), cost });
    const manager = createRunManager({
      db,
      // Plan costs 0; step 1 brings spend to 0.42 of a 0.50 ceiling (84 percent); step 2 reaches 0.50.
      provider: provider({ plan, step: [step(0.42), step(0.08), step(0.01)] }),
      now,
      toolbox: { definitions: [], handles: () => false, execute: async () => ({ ok: true }) },
      notify: async (text, metadata) => sent.push({ text, ...metadata }),
    });
    const created = createRun(db, { goal: "A costly job", now, budgets: resolveBudgets({}, { maxCostUsd: 0.5 }) });
    await manager.runOnce(created.id);

    const warnings = sent.filter((entry) => /80%/.test(entry.text));
    assert.equal(warnings.length, 1, "warned once");
    assert.equal(listRunEvents(db, created.id, 100).filter((event) => event.kind === "spend_warning").length, 1);
    const run = getRun(db, created.id);
    assert.equal(run.state, "paused", "paused at the ceiling");
    assert.equal(run.failure_reason, "budget: MAX_COST");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
