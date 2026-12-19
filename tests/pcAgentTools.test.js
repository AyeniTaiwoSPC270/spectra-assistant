import test from "node:test";
import assert from "node:assert/strict";
import { createAutoMode } from "../lib/spectra/pcAgent/auto.js";
import { createPcAgentTools } from "../lib/spectra/pcAgent/tools.js";
import { createPcAgent } from "../lib/spectra/pcAgent/index.js";

function rig(results = {}) {
  const calls = [];
  let waiting = null;
  const loop = {
    pending: () => waiting,
    run: async (args) => (calls.push(["run", args]), results.run ?? { status: "done", summary: "Saved it.", steps: 2 }),
    resume: async (id, decision) => (calls.push(["resume", id, decision]), results.resume ?? { status: "done", summary: "Finished.", steps: 3 }),
    stop: async () => (calls.push(["stop"]), { status: "stopped", summary: "Stopped. Nothing more will happen on your PC.", steps: 0 }),
  };
  const auto = createAutoMode({ now: () => 0 });
  return {
    tools: createPcAgentTools({ enabled: true, loop, auto }),
    calls,
    auto,
    setWaiting: (entry) => {
      waiting = entry;
    },
  };
}

test("not configured means every tool says so and nothing runs", async () => {
  const tools = createPcAgentTools({ enabled: false, loop: null, auto: createAutoMode() });
  for (const [name, args] of [["pc_do", { task: "open notepad" }], ["pc_approve", { id: "pc1", decision: "yes" }], ["pc_auto", { action: "start", minutes: 30 }], ["pc_stop", {}]]) {
    assert.equal((await tools.execute(name, args)).code, "PC_NOT_CONFIGURED", name);
  }
});

test("pc_do reports a finished task in plain words", async () => {
  const { tools, calls } = rig();
  const result = await tools.execute("pc_do", { task: "save the note" });
  assert.deepEqual([result.ok, result.confirmation], [true, "Saved it."]);
  assert.deepEqual(calls[0], ["run", { task: "save the note" }]);
});

test("a step that needs a yes tells the owner what waits and tells the model how to carry on", async () => {
  const { tools } = rig({ run: { status: "needs_approval", approvalId: "pc7", summary: 'click "Send" in "Mail"', steps: 1 } });
  const result = await tools.execute("pc_do", { task: "email it" });
  assert.equal(result.ok, true);
  assert.equal(result.status, "needs_approval");
  assert.equal(result.approvalId, "pc7");
  assert.match(result.confirmation, /your yes/);
  assert.match(result.confirmation, /click "Send"/);
  assert.equal(result.text, result.confirmation);
  assert.match(result.instruction, /ask him/i);
  assert.match(result.instruction, /pc_approve/);
  assert.match(result.instruction, /pc7/);
});

test("what the owner sees never holds the model's instructions or third person", async () => {
  for (const run of [
    { status: "needs_approval", approvalId: "pc7", summary: "open notepad", steps: 1 },
    { status: "paused", approvalId: "pc8", summary: "You used the PC, so I paused. Say go ahead and I will carry on from a fresh look.", steps: 1 },
  ]) {
    const { tools } = rig({ run });
    const result = await tools.execute("pc_do", { task: "do it" });
    for (const field of [result.confirmation, result.text]) {
      assert.doesNotMatch(field, /pc_approve/);
      assert.doesNotMatch(field, /ask him/i);
      assert.doesNotMatch(field, / (his|him|he) /i);
    }
    assert.match(result.instruction, /pc_approve/);
    assert.match(result.instruction, new RegExp(run.approvalId));
  }
});

test("a task that could not finish is a refusal she can say, not a success", async () => {
  for (const [status, code] of [["stuck", "PC_STUCK"], ["refused", "PC_REFUSED"], ["offline", "PC_OFFLINE"], ["busy", "PC_BUSY"], ["expired", "PC_EXPIRED"]]) {
    const { tools } = rig({ run: { status, summary: `said ${status}`, steps: 0 } });
    const result = await tools.execute("pc_do", { task: "x y z" });
    assert.deepEqual([result.ok, result.code, result.message], [false, code, `said ${status}`], status);
  }
});

test("pc_do for the task already waiting returns the waiting step instead of starting over", async () => {
  const { tools, calls, setWaiting } = rig();
  setWaiting({ status: "needs_approval", approvalId: "pc9", summary: 'click "Save" in "Notepad"', task: "Open Notepad", steps: 2 });
  const same = await tools.execute("pc_do", { task: "  open   notepad. " });
  assert.equal(same.status, "needs_approval");
  assert.equal(same.approvalId, "pc9");
  assert.match(same.instruction, /pc_approve/);
  assert.match(same.instruction, /pc9/);
  assert.deepEqual(calls, []);
  assert.equal(tools.pending().approvalId, "pc9");
  // A different task still starts a new run.
  const other = await tools.execute("pc_do", { task: "open Calculator" });
  assert.equal(other.ok, true);
  assert.deepEqual(calls[0], ["run", { task: "open Calculator" }]);
});

test("pc_approve passes the id and the decision, and rejects anything else", async () => {
  const { tools, calls } = rig();
  assert.equal((await tools.execute("pc_approve", { id: "pc1", decision: "yes" })).ok, true);
  assert.deepEqual(calls[0], ["resume", "pc1", "yes"]);
  assert.equal((await tools.execute("pc_approve", { id: "pc1", decision: "maybe" })).code, "INVALID_TOOL_ARGS");
});

test("auto mode starts for the minutes asked, says what still stops, refuses bad durations and stops", async () => {
  const { tools, auto } = rig();
  const on = await tools.execute("pc_auto", { action: "start", minutes: 30 });
  assert.equal(on.ok, true);
  assert.match(on.confirmation, /30 minutes/);
  assert.match(on.confirmation, /payments/i);
  assert.equal(auto.active(), true);
  assert.equal((await tools.execute("pc_auto", { action: "start", minutes: 500 })).code, "BAD_DURATION");
  assert.equal((await tools.execute("pc_auto", { action: "start" })).code, "INVALID_TOOL_ARGS");
  assert.equal((await tools.execute("pc_auto", { action: "stop" })).ok, true);
  assert.equal(auto.active(), false);
});

test("pc_stop stops", async () => {
  const { tools, calls } = rig();
  assert.equal((await tools.execute("pc_stop", {})).ok, true);
  assert.deepEqual(calls[0], ["stop"]);
});

test("createPcAgent is off without a long token and a link port, and on with both", () => {
  assert.equal(createPcAgent({ env: {} }).enabled, false);
  assert.equal(createPcAgent({ env: { SPECTRA_PC_TOKEN: "short", SPECTRA_PC_LINK_PORT: "3996" } }).enabled, false);
  assert.equal(createPcAgent({ env: { SPECTRA_PC_TOKEN: "t".repeat(30) } }).enabled, false);
  const off = createPcAgent({ env: {} });
  assert.equal(off.pending(), null);
  assert.equal(createPcAgent({ env: { SPECTRA_PC_TOKEN: "t".repeat(30), SPECTRA_PC_LINK_PORT: "3996" } }).enabled, true);
});
