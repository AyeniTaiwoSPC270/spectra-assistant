// tests/pcAgentLoop.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createApprovals } from "../lib/spectra/pcAgent/approvals.js";
import { createAutoMode } from "../lib/spectra/pcAgent/auto.js";
import { createPcLoop } from "../lib/spectra/pcAgent/loop.js";
import { decideNext } from "../lib/spectra/pcAgent/vision.js";
import { judgeAction } from "../lib/spectra/pcAgent/policy.js";

const click = (label, extra = {}) => ({ kind: "click", x: 100, y: 50, label, ...extra });
const done = { kind: "done", summary: "All done." };

function rig({ decisions, auto = false, window = "Notepad", maxSteps = 25, sameShot = false, replies = {}, status, onDecide } = {}) {
  const holder = {};
  const calls = [];
  const timeouts = [];
  const sleeps = [];
  const audits = [];
  const ctx = { window };
  const approvals = createApprovals({ now: () => 0 });
  const autoMode = createAutoMode({ now: () => 0 });
  if (auto) autoMode.start(30);
  const link = {
    status: () => status ?? { connected: true, lastSeenAt: 0 },
    async request(type, payload, timeoutMs) {
      calls.push([type, payload]);
      timeouts.push([type, timeoutMs]);
      if (replies[type]) {
        const answer = replies[type](payload, calls);
        if (answer) return answer;
      }
      if (type === "look") return { ok: true, jpeg: sameShot ? "same" : `shot${calls.length}`, width: 1000, height: 500, screen: { width: 2000, height: 1000 }, window: ctx.window };
      return { ok: true };
    },
  };
  const loop = createPcLoop({
    link,
    decide: async () => {
      if (onDecide) await onDecide(holder.loop);
      const next = decisions.shift();
      return next.ok === false ? next : { ok: true, action: next };
    },
    judge: judgeAction,
    auto: autoMode,
    approvals,
    audit: (event, detail) => audits.push([event, detail]),
    maxSteps,
    settleMs: 7,
    sleep: async (ms) => { sleeps.push(ms); },
    now: () => 120_000,
  });
  holder.loop = loop;
  return { loop, calls, audits, ctx, approvals, timeouts, sleeps };
}
const types = (calls) => calls.map(([type]) => type);

test("a task is session, look, act, look, done, session; clicks go through the 0-1000 grid to the real screen", async () => {
  const { loop, calls } = rig({ decisions: [click("File"), done], auto: true });
  const result = await loop.run({ task: "open the file menu" });
  assert.deepEqual({ status: result.status, summary: result.summary, steps: result.steps }, { status: "done", summary: "All done.", steps: 1 });
  assert.deepEqual(types(calls), ["session", "look", "act", "look", "session"]);
  assert.deepEqual([calls[2][1].x, calls[2][1].y, calls[2][1].approved], [200, 50, false]);
  assert.equal(calls.at(-1)[1].action, "stop");
});

test("without auto an ordinary step waits for a yes, and runs only after it", async () => {
  const { loop, calls } = rig({ decisions: [click("File"), done] });
  const asked = await loop.run({ task: "open the file menu" });
  assert.equal(asked.status, "needs_approval");
  assert.match(asked.summary, /click "File"/);
  assert.equal(types(calls).includes("act"), false);
  const finished = await loop.resume(asked.approvalId, "yes");
  assert.equal(finished.status, "done");
  const act = calls.find(([type]) => type === "act")[1];
  assert.equal(act.approved, true);
});

test("a waiting step is reported without taking it, and is gone once answered", async () => {
  const { loop } = rig({ decisions: [click("File"), done] });
  assert.equal(loop.pending(), null);
  const asked = await loop.run({ task: "open the file menu" });
  const waiting = loop.pending();
  assert.equal(waiting.approvalId, asked.approvalId);
  assert.equal(waiting.status, "needs_approval");
  assert.match(waiting.summary, /click "File"/);
  assert.equal(waiting.task, "open the file menu");
  const finished = await loop.resume(waiting.approvalId, "yes");
  assert.equal(finished.status, "done");
  assert.equal(loop.pending(), null);
});

test("a pause is reported as waiting too, with the task it belongs to", async () => {
  const replies = { act: () => ({ ok: false, code: "USER_INPUT" }) };
  const { loop } = rig({ decisions: [click("File")], auto: true, replies });
  const paused = await loop.run({ task: "tidy the desktop" });
  const waiting = loop.pending();
  assert.equal(waiting.status, "paused");
  assert.equal(waiting.approvalId, paused.approvalId);
  assert.equal(waiting.task, "tidy the desktop");
  assert.match(waiting.summary, /paused/);
});

test("a no ends the task and nothing runs", async () => {
  const { loop, calls } = rig({ decisions: [click("File")] });
  const asked = await loop.run({ task: "x" });
  const result = await loop.resume(asked.approvalId, "no");
  assert.equal(result.status, "stopped");
  assert.equal(types(calls).includes("act"), false);
  assert.equal((await loop.resume(asked.approvalId, "yes")).status, "expired");
});

test("a risky step asks even in auto", async () => {
  const { loop, calls } = rig({ decisions: [click("Send")], auto: true });
  const result = await loop.run({ task: "email it" });
  assert.equal(result.status, "needs_approval");
  assert.equal(types(calls).includes("act"), false);
});

test("a hard stop is refused and never reaches the PC, even in auto", async () => {
  const { loop, calls } = rig({ decisions: [click("Pay now")], auto: true, window: "Checkout - Shop" });
  const result = await loop.run({ task: "buy it" });
  assert.equal(result.status, "refused");
  assert.match(result.summary, /payment|password|bank|security/i);
  assert.equal(types(calls).includes("act"), false);
});

test("if the window in front changed after the yes, she asks again instead of acting", async () => {
  const { loop, calls, ctx } = rig({ decisions: [click("File")] });
  const asked = await loop.run({ task: "x" });
  ctx.window = "Excel";
  const again = await loop.resume(asked.approvalId, "yes");
  assert.equal(again.status, "needs_approval");
  assert.notEqual(again.approvalId, asked.approvalId);
  assert.equal(types(calls).includes("act"), false);
});

test("a window that became a bank after the yes is refused", async () => {
  const { loop, ctx } = rig({ decisions: [click("File")] });
  const asked = await loop.run({ task: "x" });
  ctx.window = "GTBank Online";
  assert.equal((await loop.resume(asked.approvalId, "yes")).status, "refused");
});

test("the step cap stops a runaway task", async () => {
  const scrolls = Array.from({ length: 10 }, () => ({ kind: "scroll", text: "down" }));
  const { loop } = rig({ decisions: scrolls, maxSteps: 3 });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /3 steps/);
});

test("a screen that stops changing stops the task", async () => {
  const scrolls = Array.from({ length: 10 }, () => ({ kind: "scroll", text: "down" }));
  const { loop } = rig({ decisions: scrolls, sameShot: true });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /stopped changing/);
});

test("the owner using the PC pauses her, and a go-ahead carries on", async () => {
  let first = true;
  const replies = { act: () => (first ? ((first = false), { ok: false, code: "USER_INPUT" }) : null) };
  const { loop } = rig({ decisions: [click("File"), click("File"), done], auto: true, replies });
  const paused = await loop.run({ task: "x" });
  assert.equal(paused.status, "paused");
  assert.match(paused.summary, /paused/i);
  assert.equal((await loop.resume(paused.approvalId, "yes")).status, "done");
});

test("when the PC is not connected she says so and says when it was last seen", async () => {
  const { loop } = rig({
    decisions: [],
    status: { connected: false, lastSeenAt: 0 },
    replies: { session: () => ({ ok: false, code: "PC_OFFLINE" }) },
  });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "offline");
  assert.match(result.summary, /not connected.*2 minutes ago/);
  assert.match(result.summary, /Your PC helper/);

  const never = rig({ decisions: [], status: { connected: false, lastSeenAt: null }, replies: { session: () => ({ ok: false, code: "PC_OFFLINE" }) } });
  assert.match((await never.loop.run({ task: "x" })).summary, /has not connected/);
});

test("the text for the owner is second person and names no empty window", async () => {
  const { loop } = rig({ decisions: [{ kind: "open_app", app: "notepad" }], window: "" });
  const asked = await loop.run({ task: "x" });
  assert.equal(asked.summary, "open notepad");
  const titled = rig({ decisions: [{ kind: "open_app", app: "notepad" }], window: "Desktop" });
  assert.equal((await titled.loop.run({ task: "x" })).summary, 'open notepad in "Desktop"');
  const again = rig({ decisions: [click("File")] });
  const first = await again.loop.run({ task: "x" });
  again.ctx.window = "Excel";
  const second = await again.loop.resume(first.approvalId, "yes");
  assert.match(second.summary, /your yes/);
  assert.doesNotMatch(second.summary, / (his|him|he) /i);
});

test("a missing vision model is named plainly", async () => {
  const { loop } = rig({ decisions: [{ ok: false, code: "NO_VISION_MODEL" }] });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /read the screen/);
});

test("what was typed never reaches the audit or the history she keeps", async () => {
  const { loop, audits } = rig({ decisions: [{ kind: "type", text: "SECRET-TEXT", field: "document" }, done], auto: true });
  await loop.run({ task: "x" });
  assert.equal(JSON.stringify(audits).includes("SECRET-TEXT"), false);
  assert.ok(audits.some(([event]) => event === "pc_step"));
});

test("stop aborts and clears anything waiting", async () => {
  const { loop, calls } = rig({ decisions: [click("File")] });
  const asked = await loop.run({ task: "x" });
  const result = await loop.stop();
  assert.equal(result.status, "stopped");
  assert.ok(types(calls).includes("abort"));
  assert.equal((await loop.resume(asked.approvalId, "yes")).status, "expired");
});

test("a stop that arrives while the model is thinking sends no act", async () => {
  const { loop, calls } = rig({ decisions: [click("File"), done], auto: true, onDecide: (l) => l.stop() });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "stopped");
  assert.equal(types(calls).includes("act"), false);
});

test("a stop between the yes and the act sends no act", async () => {
  let looks = 0;
  const replies = { look: () => { looks += 1; if (looks === 2) loop2.stop(); return null; } };
  const r = rig({ decisions: [click("File"), done], replies });
  const loop2 = r.loop;
  const asked = await r.loop.run({ task: "x" });
  const result = await r.loop.resume(asked.approvalId, "yes");
  assert.equal(result.status, "stopped");
  assert.equal(types(r.calls).includes("act"), false);
});

test("waiting counts toward the step cap", async () => {
  const waits = Array.from({ length: 10 }, () => ({ kind: "wait", seconds: 1 }));
  const { loop } = rig({ decisions: waits, auto: true, maxSteps: 3 });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /3 steps/);
});

test("a stop during the model call for an ask-level step creates no approval", async () => {
  const r = rig({ decisions: [click("File"), done], onDecide: (l) => l.stop() });
  const result = await r.loop.run({ task: "x" });
  assert.equal(result.status, "stopped");
  assert.equal(result.approvalId, undefined);
  assert.equal(r.approvals.size(), 0);
  assert.equal(types(r.calls).includes("act"), false);
});

test("a stop plus a window change during the resume look is stopped, not a new ask", async () => {
  let looks = 0;
  let r;
  const replies = { look: () => { looks += 1; if (looks === 2) { r.ctx.window = "Excel"; r.loop.stop(); } return null; } };
  r = rig({ decisions: [click("File"), done], replies });
  const asked = await r.loop.run({ task: "x" });
  const result = await r.loop.resume(asked.approvalId, "yes");
  assert.equal(result.status, "stopped");
  assert.equal(r.approvals.size(), 0);
  assert.equal(types(r.calls).includes("act"), false);
});

test("a stop while an act is in flight that comes back as the owner using the PC leaves no approval", async () => {
  let r;
  const replies = { act: () => { r.loop.stop(); return { ok: false, code: "USER_INPUT" }; } };
  r = rig({ decisions: [click("File"), click("File"), done], auto: true, replies });
  const result = await r.loop.run({ task: "x" });
  assert.equal(result.status, "stopped");
  assert.equal(r.approvals.size(), 0);
  const afterAct = types(r.calls).slice(types(r.calls).indexOf("act") + 1);
  assert.equal(afterAct.includes("act") || afterAct.includes("look"), false);
});

test("a picture of a blocked or payment window is never sent to the vision model", async () => {
  for (const window of ["Bitwarden", "Checkout - Shop"]) {
    let asked = 0;
    const { loop } = rig({ decisions: [done], window, onDecide: () => asked++ });
    const result = await loop.run({ task: "look around" });
    assert.equal(result.status, "refused");
    assert.equal(asked, 0);
  }
});

test("a blocked window reported by the helper reaches the user as the existing text", async () => {
  const { loop } = rig({ decisions: [done], replies: { look: () => ({ ok: false, code: "FOREGROUND_BLOCKED" }) } });
  const result = await loop.run({ task: "look around" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /shell, a password manager or a bank/);
});

test("a model call that throws ends the PC session instead of leaving it on", async () => {
  const calls = [];
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type, payload) {
      calls.push([type, payload]);
      return type === "look" ? { ok: true, jpeg: "a", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "Notepad" } : { ok: true };
    },
  };
  const loop = createPcLoop({ link, decide: async () => { throw new Error("boom"); }, judge: judgeAction, auto: createAutoMode({ now: () => 0 }), approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /did not work on the PC/);
  assert.deepEqual(calls.at(-1), ["session", { action: "stop" }]);
});

test("a look with no screen size ends the task and the session, and sends no act", async () => {
  const { loop, calls } = rig({ decisions: [click("File"), done], auto: true, replies: { look: () => ({ ok: true, jpeg: "x", width: 0, height: 0, window: "Notepad" }) } });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "stuck");
  assert.equal(types(calls).includes("act"), false);
  assert.deepEqual(calls.at(-1), ["session", { action: "stop" }]);
});

test("Stop pressed on the PC mid-task is told as his stop, not as a session that was never on", async () => {
  for (const type of ["act", "look"]) {
    let looks = 0;
    const replies = type === "act" ? { act: () => ({ ok: false, code: "SESSION_OFF" }) } : { look: () => (++looks === 2 ? { ok: false, code: "SESSION_OFF" } : null) };
    const { loop } = rig({ decisions: [click("File"), click("Edit"), done], auto: true, replies });
    const result = await loop.run({ task: "x" });
    assert.equal(result.status, "stopped", type);
    assert.equal(result.summary, "You pressed Stop on the PC, so I stopped.", type);
  }
});

test("look and act wait up to 75 s for the PC; session and abort keep the default", async () => {
  const { loop, timeouts } = rig({ decisions: [click("File"), done], auto: true });
  await loop.run({ task: "x" });
  for (const [type, timeoutMs] of timeouts) assert.equal(timeoutMs, type === "look" || type === "act" ? 120_000 : undefined, type);
  assert.ok(timeouts.some(([type]) => type === "act"));
  await loop.stop();
  assert.equal(timeouts.at(-1)[0], "abort");
  assert.equal(timeouts.at(-1)[1], undefined);
});

test("after open_app she waits 2.5 s before the next look; after other steps the normal settle", async () => {
  const { loop, sleeps } = rig({ decisions: [{ kind: "open_app", app: "notepad" }, { kind: "key", text: "enter" }, done], auto: true });
  await loop.run({ task: "x" });
  assert.deepEqual(sleeps, [2500, 7]);
});

test("two unreadable replies end the task, and the audit records why without any typed text", async () => {
  const detail = { reason: "no JSON object found", length: 21, shape: "I think you should cl" };
  const { loop, audits, calls } = rig({ decisions: [{ ok: false, code: "VISION_UNREADABLE", detail }] });
  const result = await loop.run({ task: "x" });
  assert.equal(result.status, "stuck");
  assert.deepEqual(audits.find(([event]) => event === "pc_vision_failed")[1], { code: "VISION_UNREADABLE", ...detail });
  assert.deepEqual(audits.find(([event]) => event === "pc_task_end")[1], { status: "stuck", steps: 0, code: "VISION_UNREADABLE" });
  assert.deepEqual(calls.at(-1), ["session", { action: "stop" }]);
});

test("a task that ends well records no code, and a missing vision model records its code but no vision detail", async () => {
  const good = rig({ decisions: [done] });
  await good.loop.run({ task: "x" });
  assert.deepEqual(good.audits.find(([event]) => event === "pc_task_end")[1], { status: "done", steps: 0 });
  const none = rig({ decisions: [{ ok: false, code: "NO_VISION_MODEL" }] });
  await none.loop.run({ task: "x" });
  assert.equal(none.audits.some(([event]) => event === "pc_vision_failed"), false);
  assert.equal(none.audits.find(([event]) => event === "pc_task_end")[1].code, "NO_VISION_MODEL");
});

test("a failed vision reply with typed text in it leaves only its shape in the audit", async () => {
  const reply = '{"kind":"type","text":"hunter2-secret","field":"' + "x".repeat(200) + '"}';
  const r = rig({ decisions: [] });
  const shot = { jpeg: "a", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "Notepad" };
  const out = await decideNext({ provider: { generate: async () => ({ text: reply }) }, task: "t", shot });
  const audits = [];
  const loop = createPcLoop({ link: { status: () => ({ connected: true }), request: async (type) => (type === "look" ? { ok: true, ...shot } : { ok: true }) }, decide: async () => out, judge: judgeAction, auto: createAutoMode({ now: () => 0 }), approvals: createApprovals({ now: () => 0 }), audit: (event, detail) => audits.push([event, detail]), settleMs: 0, sleep: async () => {}, now: () => 0 });
  await loop.run({ task: "x" });
  assert.deepEqual(audits.find(([event]) => event === "pc_vision_failed")[1].shape, { kind: "type", keys: ["kind", "text", "field"], issues: [["field"]] });
  assert.equal(JSON.stringify(audits).includes("hunter2-secret"), false);
  assert.ok(r.loop);
});
