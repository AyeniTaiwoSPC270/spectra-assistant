import test from "node:test";
import assert from "node:assert/strict";
import { createPcHelper } from "../pc-helper/helper.js";
import { allowedApp, createWindowsExec } from "../pc-helper/windows.js";
import { createApprovals } from "../lib/spectra/pcAgent/approvals.js";
import { createAutoMode } from "../lib/spectra/pcAgent/auto.js";
import { createPcLoop } from "../lib/spectra/pcAgent/loop.js";
import { judgeAction } from "../lib/spectra/pcAgent/policy.js";
import { decideNext, parseAction } from "../lib/spectra/pcAgent/vision.js";

// The first live run: the model said open_app "Google Chrome", which was not on the helper's list, so the step
// threw and she only said "that did not work". Common names now map to the listed program.
test("what people call a program maps to the listed name, and shells still never do", () => {
  assert.equal(allowedApp("Google Chrome"), "chrome");
  assert.equal(allowedApp("Microsoft Word"), "winword");
  assert.equal(allowedApp("visual studio code"), "code");
  assert.equal(allowedApp("Calculator"), "calc");
  assert.equal(allowedApp("Notepad"), "notepad");
  for (const bad of ["powershell", "cmd", "Windows PowerShell", "constructor", "toString", "C:\\Windows\\notepad.exe", ""]) assert.equal(allowedApp(bad), null, bad);
  // An alias to a program the owner took off the list is still refused.
  assert.equal(allowedApp("Google Chrome", ["notepad"]), null);
});

test("a program not on the list is reported as APP_NOT_ALLOWED, and a friendly name for a listed one runs it", async () => {
  const ran = [];
  const exec = createWindowsExec({ run: async (script, env) => (ran.push(env?.SPECTRA_APP), "") });
  const helper = createPcHelper({ token: "t".repeat(30), exec: { open_app: exec.open_app } });
  helper.start();
  assert.deepEqual(await helper.step({ kind: "open_app", app: "Frobnicator 3000" }), { ok: false, code: "APP_NOT_ALLOWED" });
  assert.deepEqual(await helper.step({ kind: "open_app", app: "Google Chrome" }), { ok: true });
  assert.deepEqual(ran, ["chrome"]);
  helper.stop();
});

test("near-valid JSON from a model is read: single quotes, bare keys, a trailing comma; nonsense still is not", () => {
  assert.deepEqual(parseAction("{'kind': 'click', 'x': 640, 'y': 360, 'label': 'Google Chrome'}"), { kind: "click", x: 640, y: 360, label: "Google Chrome" });
  assert.equal(parseAction("{kind: \"open_app\", app: \"notepad\"}").kind, "open_app");
  assert.equal(parseAction('{"kind":"key","text":"enter",}').text, "enter");
  // Still schema-checked after the repair.
  assert.equal(parseAction("{'kind': 'format_disk'}"), null);
  assert.equal(parseAction("{'kind': 'click', 'x': -5, 'y': 1}"), null);
  assert.equal(parseAction("The window is already open."), null);
});

test("the vision call asks for JSON only, and its prompt names the programs she may open", async () => {
  let seen;
  const provider = { generate: async (request) => ((seen = request), { text: '{"kind":"done","summary":"ok"}' }) };
  const shot = { jpeg: "AAAA", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "x" };
  await decideNext({ provider, task: "t", history: [], shot });
  assert.ok(seen.responseSchema, "a response schema is what makes the provider request JSON mode");
  assert.equal(seen.responseSchema.safeParse({ kind: "done" }).success, true);
  assert.equal(seen.responseSchema.safeParse([]).success, false);
  assert.match(seen.messages[0].content, /chrome/);
  assert.match(seen.messages[0].content, /strict JSON/);
});

test("a reply with braces but no readable JSON leaves its layout, never its words or numbers", async () => {
  const reply = "{ 'kind': 'type', 'text': 'hunter2-secret-4417' ,, 'field': }";
  const provider = { generate: async () => ({ text: reply }) };
  const shot = { jpeg: "AAAA", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "x" };
  const out = await decideNext({ provider, task: "t", history: [], shot });
  assert.equal(out.ok, false);
  assert.equal(out.code, "VISION_UNREADABLE");
  const written = JSON.stringify(out.detail);
  // Every letter run became "a" and every digit run "0": only punctuation and layout survive.
  assert.equal(out.detail.shape.skeleton, "{ 'a': 'a', 'a': 'a0-a-0' ,, 'a': }");
  assert.match(out.detail.shape.skeleton, /^[^b-zA-Z1-9]*$/);
  assert.equal(written.includes("hunter2"), false);
  assert.equal(written.includes("4417"), false);
});

function loopRig({ replies }) {
  const audits = [];
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type) {
      if (type === "look") return replies.look ?? { ok: true, jpeg: `s${Math.random()}`, width: 100, height: 100, screen: { width: 100, height: 100 }, window: "Notepad" };
      if (type === "act") return replies.act ?? { ok: true };
      return { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({
    link,
    decide: async () => ({ ok: true, action: { kind: "open_app", app: "Frobnicator" } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    audit: (event, detail) => audits.push([event, detail]),
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  return { loop, audits };
}

test("a program that is not on the list is told to her in plain words, and the code is recorded", async () => {
  const { loop, audits } = loopRig({ replies: { act: { ok: false, code: "APP_NOT_ALLOWED" } } });
  const result = await loop.run({ task: "open the thing" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /not on the list of programs/);
  assert.ok(audits.some(([event, detail]) => event === "pc_task_end" && detail.code === "APP_NOT_ALLOWED"));
});

test("when the helper could not take the picture, the coarse reason is recorded with the failure", async () => {
  const { loop, audits } = loopRig({ replies: { look: { ok: false, code: "STEP_FAILED", why: "capture_failed" } } });
  const result = await loop.run({ task: "x y z" });
  assert.equal(result.status, "stuck");
  const end = audits.find(([event]) => event === "pc_task_end")[1];
  assert.deepEqual([end.code, end.why], ["STEP_FAILED", "capture_failed"]);
});

// The second live run: "open Chrome" ended up opening VLC because a click was aimed from a picture. A plain
// "open <program>" for a listed program now starts with open_app itself and never guesses from the screenshot.
import { openAppShortcut } from "../lib/spectra/pcAgent/loop.js";

test("'open <program>' for a listed program becomes open_app, including the first half of a longer task", () => {
  assert.deepEqual(openAppShortcut("open Chrome"), { kind: "open_app", app: "chrome" });
  assert.deepEqual(openAppShortcut("Open Google Chrome"), { kind: "open_app", app: "chrome" });
  assert.deepEqual(openAppShortcut("please open Notepad and type hello"), { kind: "open_app", app: "notepad" });
  assert.deepEqual(openAppShortcut("Launch the calculator."), { kind: "open_app", app: "calc" });
  assert.deepEqual(openAppShortcut("open Google Chrome and search for specstar"), { kind: "open_app", app: "chrome" });
  assert.deepEqual(openAppShortcut("open Word on my PC"), { kind: "open_app", app: "winword" });
  // Not a listed program, not an "open" task, or a shell: no shortcut, the picture decides.
  for (const task of ["open VLC", "open the file menu", "click the start button", "open powershell", "open cmd and run dir", "type hello", ""]) assert.equal(openAppShortcut(task), null, task);
});

test("the loop's first step for 'open chrome' is open_app and the vision model is never asked for it", async () => {
  const acts = [];
  let asked = 0;
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type, payload) {
      if (type === "look") return { ok: true, jpeg: `s${Math.random()}`, width: 100, height: 100, screen: { width: 100, height: 100 }, window: "Desktop" };
      if (type === "act") acts.push(payload);
      return { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({
    link,
    decide: async () => ((asked += 1), { ok: true, action: { kind: "done", summary: "Chrome is open." } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  const result = await loop.run({ task: "open Chrome" });
  assert.equal(result.status, "done");
  assert.equal(acts.length, 1);
  assert.deepEqual([acts[0].kind, acts[0].app], ["open_app", "chrome"]);
  assert.equal(asked, 1, "the model is asked once, after the program is open, to confirm it is done; never to pick a click");
});

// The third live run: she kept pausing with "you were using the PC" while nobody was. The helper read the clock
// BEFORE the slow PowerShell idle call returned, so every reading was skewed by that call's latency (1 to 14 s on a
// real PC), and two readings with different latencies looked like input between them.
import { createPcHelper as makeHelper } from "../pc-helper/helper.js";
import { createPcLinkClient } from "../pc-helper/link.js";

class FakeSocket {
  static last = null;
  readyState = 1;
  sent = [];
  listeners = {};
  constructor() {
    FakeSocket.last = this;
    queueMicrotask(() => this.emit("open", {}));
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  emit(type, event) {
    for (const fn of this.listeners[type] ?? []) fn(event);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {}
}

async function userInputRig(latencies) {
  let t = 1_000_000;
  let lastInput = t - 60_000;
  let call = 0;
  const done = [];
  const exec = {
    foreground: async () => "Notepad",
    // The PowerShell call takes time; the idle value it returns is measured when it finishes.
    idleMs: async () => {
      t += latencies[call++ % latencies.length];
      return t - lastInput;
    },
    click: async (step) => done.push([step.x, step.y]),
  };
  const helper = makeHelper({ token: "t".repeat(30), exec, now: () => t });
  const client = createPcLinkClient({ url: "ws://x", token: "t".repeat(30), helper, exec, now: () => t, WebSocketImpl: FakeSocket, minMs: 1_000_000 });
  client.start();
  await new Promise((resolve) => setImmediate(resolve));
  const socket = FakeSocket.last;
  const ask = async (body) => {
    const id = String(socket.sent.length + 1000);
    socket.emit("message", { data: JSON.stringify({ id, ...body }) });
    for (let i = 0; i < 40 && !socket.sent.some((m) => m.id === id); i += 1) await new Promise((resolve) => setImmediate(resolve));
    return socket.sent.find((m) => m.id === id);
  };
  socket.emit("message", { data: JSON.stringify({ type: "welcome" }) });
  return { ask, done, client, touch: () => (lastInput = t - 50), advance: (ms) => (t += ms) };
}

test("a slow, uneven PowerShell idle call is not mistaken for the owner touching the PC", async () => {
  // First reading slow (3.6 s), the next ones fast (1.2 s): the old code saw 2.4 s of "input" in between.
  const r = await userInputRig([3600, 1200, 1200, 900, 2500]);
  assert.equal((await r.ask({ type: "session", action: "start" })).ok, true);
  const act = await r.ask({ type: "act", kind: "click", x: 5, y: 6 });
  assert.equal(act.ok, true, JSON.stringify(act));
  assert.deepEqual(r.done, [[5, 6]]);
  r.client.stop();
});

test("real input between steps is still caught, and the reply says how long ago, so a false alarm is visible", async () => {
  const r = await userInputRig([1200]);
  await r.ask({ type: "session", action: "start" });
  assert.equal((await r.ask({ type: "act", kind: "click", x: 1, y: 1 })).ok, true);
  r.advance(10_000);
  r.touch();
  const paused = await r.ask({ type: "act", kind: "click", x: 2, y: 2 });
  assert.equal(paused.code, "USER_INPUT");
  assert.ok(paused.gapMs > 1500, `gapMs ${paused.gapMs}`);
  assert.deepEqual(r.done, [[1, 1]]);
  r.client.stop();
});

test("a pause records how big the gap was", async () => {
  const { loop, audits } = loopRig({ replies: { act: { ok: false, code: "USER_INPUT", gapMs: 4200 } } });
  const result = await loop.run({ task: "click something please" });
  assert.equal(result.status, "paused");
  assert.ok(audits.some(([event, detail]) => event === "pc_paused" && detail.gapMs === 4200));
});

// The fourth live run: a task ended with "could not tell which window is in front" 30 s after the last click. The
// one PowerShell call that reads the front window hung while Chrome was loading, and one hung call ended the task.
import { readForeground } from "../pc-helper/helper.js";

test("one slow or hung foreground read is retried once; two failures say why, never what the error said", async () => {
  let calls = 0;
  assert.deepEqual(await readForeground({ foreground: async () => (calls++ === 0 ? Promise.reject(new Error("powershell timed out")) : "Chrome") }), { title: "Chrome" });
  assert.equal(calls, 2);
  assert.deepEqual(await readForeground({ foreground: async () => Promise.reject(new Error("powershell timed out")) }), { why: "timed_out" });
  assert.deepEqual(await readForeground({ foreground: async () => Promise.reject(new Error("C:/secret/path blew up")) }), { why: "failed" });
});

test("a look survives one failed foreground read, and a step does too", async () => {
  let reads = 0;
  const exec = { foreground: async () => (reads++ % 2 === 0 ? Promise.reject(new Error("powershell timed out")) : "Notepad"), click: async () => {} };
  const helper = makeHelper({ token: "t".repeat(30), exec });
  helper.start();
  assert.deepEqual(await helper.step({ kind: "click", x: 1, y: 2 }), { ok: true });
  const dead = makeHelper({ token: "t".repeat(30), exec: { foreground: async () => Promise.reject(new Error("powershell timed out")), click: async () => {} } });
  dead.start();
  assert.deepEqual(await dead.step({ kind: "click", x: 1, y: 2 }), { ok: false, code: "FOREGROUND_UNKNOWN", why: "timed_out" });
});

// The fifth live run: ten clicks that changed nothing, and the exact-match "screen unchanged" check never fired
// because a live desktop is never pixel-identical (a clock, a progress bar). The helper now measures the change.
function effectRig(changes, { kind = "click" } = {}) {
  const asked = [];
  const audits = [];
  let lookNumber = 0;
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type) {
      if (type === "look") {
        const changed = changes[Math.min(lookNumber, changes.length - 1)];
        lookNumber += 1;
        return { ok: true, jpeg: `p${Math.random()}`, width: 100, height: 100, screen: { width: 100, height: 100 }, window: "Desktop", ...(changed === undefined ? {} : { changed }) };
      }
      return { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({
    link,
    decide: async (input) => (asked.push(input.feedback), { ok: true, action: kind === "click" ? { kind: "click", x: 500, y: 500, label: "Start" } : { kind: "key", text: "enter" } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    audit: (event, detail) => audits.push([event, detail]),
    maxSteps: 25,
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  return { loop, asked, audits };
}

test("a click that changed nothing is told to the model, and three in a row end the task", async () => {
  const { loop, asked } = effectRig([null, 0, 0.1, 0.0]);
  const result = await loop.run({ task: "do something on screen please" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /last three steps changed nothing/);
  assert.equal(result.steps, 3);
  assert.equal(asked[0], undefined, "the first decision has no previous step to report on");
  assert.deepEqual(asked[1], { step: 'click "Start"', screen_changed: false });
});

test("a step that did change the screen resets the count, and a helper with no change figure never trips it", async () => {
  // Two idle steps, then a real change, over and over: never three idle in a row, so it runs to the step cap.
  const progressing = effectRig([null, ...Array.from({ length: 60 }, (_, i) => (i % 3 === 2 ? 20 : 0))]);
  const first = await progressing.loop.run({ task: "do something on screen please" });
  assert.match(first.summary, /25 steps/);
  const legacy = effectRig([undefined]);
  const second = await legacy.loop.run({ task: "do something on screen please" });
  assert.match(second.summary, /25 steps/, "without a figure (the PowerShell path) only the old checks apply");
  assert.ok(legacy.asked.every((feedback) => feedback === undefined));
});

test("the click's label, never typed text, is kept in the audit", async () => {
  const { loop, audits } = effectRig([null, 50, 50, 50, 50, 50], { kind: "click" });
  await loop.run({ task: "do something on screen please" });
  const step = audits.find(([event]) => event === "pc_step")[1];
  assert.deepEqual(step, { kind: "click", label: "Start" });
});

test("the model is told what the last step did to the screen", async () => {
  let text = "";
  const provider = { generate: async (request) => ((text = request.messages[1].content[0].text), { text: '{"kind":"stuck","reason":"x"}' }) };
  const shot = { jpeg: "AAAA", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "x" };
  await decideNext({ provider, task: "t", history: [], shot, feedback: { step: 'click "Start"', screen_changed: false } });
  assert.deepEqual(JSON.parse(text).previous_step_result, { step: 'click "Start"', screen_changed: false });
  await decideNext({ provider, task: "t", history: [], shot });
  assert.equal("previous_step_result" in JSON.parse(text), false);
});
