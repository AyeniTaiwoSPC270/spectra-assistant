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
    // The first click is "Start"; later ones are different things, so only the screen-change check is under test here.
    decide: async (input) => (asked.push(input.feedback), { ok: true, action: kind === "click" ? { kind: "click", x: 500, y: 500, label: asked.length === 1 ? "Start" : `Item ${asked.length}` } : { kind: "key", text: "enter" } }),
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

// The sixth live run: Chrome opened and she clicked the search box, then never typed. She alternated clicks for 25
// steps. A person presses ctrl+l, types, presses enter; she could not press ctrl+l, and nothing planned the task.
import { keyFor } from "../pc-helper/windows.js";
import { keyCodes } from "../pc-helper/native-windows.js";
import { planTask } from "../lib/spectra/pcAgent/vision.js";

test("browser navigation keys are allowed in both layers, and keys that change things still are not", () => {
  for (const key of ["ctrl+l", "ctrl+t", "ctrl+n", "ctrl+r", "ctrl+tab", "f5", "f6", "alt+left", "alt+right"]) {
    assert.ok(keyFor(key), `PowerShell layer knows ${key}`);
    assert.ok(keyCodes(key), `native layer knows ${key}`);
  }
  assert.deepEqual(keyCodes("ctrl+l"), [0x11, 0x4c]);
  assert.deepEqual(keyCodes("f5"), [0x74]);
  assert.deepEqual(keyCodes("alt+left"), [0x12, 0x25]);
  // The PowerShell fallback keeps its short list. The native layer takes any ordinary shortcut (see pcHotkeys.test.js),
  // so only what reaches the system is still refused there.
  for (const key of ["ctrl+w", "alt+f4", "win+r", "ctrl+shift+delete", "ctrl+alt+delete"]) assert.equal(keyFor(key), null, key);
  for (const key of ["win+r", "ctrl+alt+delete"]) assert.equal(keyCodes(key), null, key);
});

test("the task is planned once with a text-only call that prefers shortcuts, and a failed plan is an empty one", async () => {
  let request;
  const plan = await planTask({ provider: { generate: async (r) => ((request = r), { text: '  1. open_app chrome\n2. key ctrl+l\n3. type "spectra"\n4. key enter  ' }) }, task: "open Chrome and search for spectra" });
  assert.equal(plan, '1. open_app chrome\n2. key ctrl+l\n3. type "spectra"\n4. key enter');
  assert.equal(request.task, "vision");
  assert.equal(request.responseSchema, undefined, "a plan is prose, not a JSON action");
  assert.equal(typeof request.messages[1].content, "string", "no screenshot goes into the plan call");
  assert.match(request.messages[0].content, /ctrl\+l/);
  assert.match(request.messages[0].content, /Never plan a click when a key does the job/);
  assert.equal(await planTask({ provider: { generate: async () => Promise.reject(new Error("down")) }, task: "x y z" }), "");
  assert.equal((await planTask({ provider: { generate: async () => ({ text: "x".repeat(2000) }) }, task: "x y z" })).length, 700);
});

test("the plan is made once per task and handed to every step", async () => {
  const plans = [];
  let made = 0;
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type) {
      if (type === "look") return { ok: true, jpeg: `p${Math.random()}`, width: 100, height: 100, screen: { width: 100, height: 100 }, window: "Desktop", changed: 50 };
      return { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  let steps = 0;
  const loop = createPcLoop({
    link,
    plan: async () => ((made += 1), "1. key ctrl+l\n2. type hello"),
    decide: async (input) => (plans.push(input.plan), steps++ < 2 ? { ok: true, action: { kind: "key", text: "ctrl+l" } } : { ok: true, action: { kind: "done", summary: "ok" } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  assert.equal((await loop.run({ task: "do something on screen please" })).status, "done");
  assert.equal(made, 1);
  assert.deepEqual(plans, ["1. key ctrl+l\n2. type hello", "1. key ctrl+l\n2. type hello", "1. key ctrl+l\n2. type hello"]);
  // A planner that throws, or none at all, never stops the task.
  const broken = createPcLoop({ link, plan: async () => Promise.reject(new Error("boom")), decide: async (input) => (plans.push(input.plan), { ok: true, action: { kind: "done", summary: "ok" } }), judge: judgeAction, auto, approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
  assert.equal((await broken.run({ task: "do something on screen please" })).status, "done");
  assert.equal(plans.at(-1), "");
});

test("the step prompt names the plan, the new keys and the rule that a click on a text box is followed by typing", async () => {
  let system = "";
  let text = "";
  const provider = { generate: async (request) => ((system = request.messages[0].content), (text = request.messages[1].content[0].text), { text: '{"kind":"stuck","reason":"x"}' }) };
  const shot = { jpeg: "AAAA", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "x" };
  await decideNext({ provider, task: "t", history: [], shot, plan: "1. key ctrl+l" });
  assert.match(system, /ctrl\+l ctrl\+t/);
  assert.match(system, /next action is type/);
  assert.equal(JSON.parse(text).plan, "1. key ctrl+l");
});

// The seventh live run: given the right plan (open chrome, ctrl+l, type, enter), the step model still clicked the
// search box instead of pressing ctrl+l. The plan's concrete steps now run as written, and the screen decides after.
import { parsePlan } from "../lib/spectra/pcAgent/vision.js";

test("a plan's leading open, key and type steps become actions; the first step that needs looking ends the list", () => {
  const plan = '1. open_app chrome\n2. key ctrl+l\n3. type "spectra"\n4. key enter\n5. click the first result';
  assert.deepEqual(parsePlan(plan, "open Chrome and search for spectra"), [
    { kind: "open_app", app: "chrome" },
    { kind: "key", text: "ctrl+l" },
    { kind: "type", text: "spectra", field: "" },
    { kind: "key", text: "enter" },
  ]);
  assert.deepEqual(parsePlan("- open_app notepad\n- type hello", "open notepad and type hello").map((a) => a.kind), ["open_app", "type"]);
  assert.deepEqual(parsePlan('1. type "say \\"hi\\" now"', 'type say "hi" now'), [{ kind: "type", text: 'say "hi" now', field: "" }]);
});

test("a plan cannot make her type something the owner did not ask for, press a key outside the list, or run past a click", () => {
  assert.deepEqual(parsePlan('1. open_app chrome\n2. type "my secret password"', "open chrome"), [{ kind: "open_app", app: "chrome" }]);
  assert.deepEqual(parsePlan("1. key win+r\n2. type cmd", "type cmd"), []);
  assert.deepEqual(parsePlan("1. click the box\n2. key enter", "x"), []);
  assert.deepEqual(parsePlan("1. type hello world", "type hello world"), [], "unquoted text with spaces is ambiguous, so the screen decides");
  assert.deepEqual(parsePlan("", "x"), []);
  assert.deepEqual(parsePlan(undefined, "x"), []);
  assert.deepEqual(parsePlan("1. something else entirely", "x"), []);
});

test("the loop runs the plan's concrete steps itself, with no model call for them, then asks the model what is left", async () => {
  const acts = [];
  const asked = [];
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type, payload) {
      if (type === "look") return { ok: true, jpeg: `p${Math.random()}`, width: 100, height: 100, screen: { width: 100, height: 100 }, window: "New Tab - Google Chrome", changed: 50 };
      if (type === "act") acts.push([payload.kind, payload.app ?? payload.text]);
      return { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({
    link,
    plan: async () => '1. open_app chrome\n2. key ctrl+l\n3. type "spectra"\n4. key enter',
    decide: async (input) => (asked.push(input.history.length), { ok: true, action: { kind: "done", summary: "Searched." } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  const result = await loop.run({ task: "open Google Chrome and search for spectra" });
  assert.equal(result.status, "done");
  assert.deepEqual(acts, [["open_app", "chrome"], ["key", "ctrl+l"], ["type", "spectra"], ["key", "enter"]]);
  assert.deepEqual(asked, [4], "the model was asked once, after all four steps, and says done");
});

test("a queued step that needs a yes asks, and resumes with the rest of the plan after it", async () => {
  const acts = [];
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type, payload) {
      if (type === "look") return { ok: true, jpeg: `p${Math.random()}`, width: 100, height: 100, screen: { width: 100, height: 100 }, window: "Untitled - Notepad", changed: 50 };
      if (type === "act") acts.push([payload.kind, payload.app ?? payload.text]);
      return { ok: true };
    },
  };
  const loop = createPcLoop({
    link,
    plan: async () => '1. open_app notepad\n2. type "hello"',
    decide: async () => ({ ok: true, action: { kind: "done", summary: "ok" } }),
    judge: judgeAction,
    auto: createAutoMode({ now: () => 0 }),
    approvals: createApprovals({ now: () => 0 }),
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  const asked = await loop.run({ task: "open notepad and type hello" });
  assert.equal(asked.status, "needs_approval");
  assert.deepEqual(acts, []);
  const afterFirst = await loop.resume(asked.approvalId, "yes");
  assert.equal(afterFirst.status, "needs_approval", "the typing step asks next, since auto mode is off");
  assert.deepEqual(acts, [["open_app", "notepad"]]);
  assert.equal((await loop.resume(afterFirst.approvalId, "yes")).status, "done");
  assert.deepEqual(acts, [["open_app", "notepad"], ["type", "hello"]]);
});

// The eighth live run: open, ctrl+l and type ran in four seconds and the task then ended with "the screen stopped
// changing" before enter, because two looks in a row caught the same frame before the browser had redrawn.
test("a fast helper that looks twice before the screen redraws does not end the task for an identical picture", async () => {
  const acts = [];
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type, payload) {
      // The same picture every time, and the helper says nothing changed: a window that has not drawn yet.
      if (type === "look") return { ok: true, jpeg: "SAME", width: 100, height: 100, screen: { width: 100, height: 100 }, window: "New Tab - Google Chrome", changed: 0 };
      if (type === "act") acts.push([payload.kind, payload.app ?? payload.text]);
      return { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({
    link,
    plan: async () => '1. open_app chrome\n2. key ctrl+l\n3. type "spectra"\n4. key enter',
    decide: async () => ({ ok: true, action: { kind: "done", summary: "Searched." } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  const result = await loop.run({ task: "open Google Chrome and search for spectra" });
  assert.equal(result.status, "done", result.summary);
  assert.deepEqual(acts, [["open_app", "chrome"], ["key", "ctrl+l"], ["type", "spectra"], ["key", "enter"]]);
});

// The ninth live run: Chrome opened on its profile chooser, and the plan's ctrl+l, text and enter went out blindly into
// whatever was in front. Queued keys and text now wait for the program that was just opened to be the front window.
function guardRig({ windows, plan = '1. open_app chrome\n2. key ctrl+l\n3. type "spectra"\n4. key enter', task = "open Chrome and search for spectra" }) {
  const acts = [];
  const asked = [];
  let looks = 0;
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type, payload) {
      if (type === "look") {
        const window = windows[Math.min(looks, windows.length - 1)];
        looks += 1;
        return { ok: true, jpeg: `p${Math.random()}`, width: 100, height: 100, screen: { width: 100, height: 100 }, window, changed: 50 };
      }
      if (type === "act") acts.push([payload.kind, payload.app ?? payload.text]);
      return { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({
    link,
    plan: async () => plan,
    decide: async (input) => (asked.push(input.history.at(-1)), { ok: true, action: { kind: "done", summary: "ok" } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  return { loop, acts, asked, task };
}

test("keys and text from the plan wait until the program that was opened is the front window", async () => {
  // Chrome opens behind the editor for two looks, then comes to the front.
  const rig = guardRig({ windows: ["approvals.js - Visual Studio Code", "approvals.js - Visual Studio Code", "approvals.js - Visual Studio Code", "New Tab - Google Chrome"] });
  const result = await rig.loop.run({ task: rig.task });
  assert.equal(result.status, "done");
  assert.deepEqual(rig.acts, [["open_app", "chrome"], ["key", "ctrl+l"], ["type", "spectra"], ["key", "enter"]]);
});

test("if the program never comes to the front, nothing is typed into whatever is, and the screen decides", async () => {
  const rig = guardRig({ windows: ["approvals.js - Visual Studio Code"] });
  const result = await rig.loop.run({ task: rig.task });
  assert.deepEqual(rig.acts, [["open_app", "chrome"]], "no key and no text went to the editor");
  assert.equal(result.status, "done");
  assert.deepEqual(rig.asked, ["the program I opened is not showing a page yet"], "the model was asked, with the reason in its history");
});

test("Chrome's profile chooser (a window just called Google Chrome) is not a page, so nothing is typed into it", async () => {
  const rig = guardRig({ windows: ["Google Chrome"] });
  await rig.loop.run({ task: rig.task });
  assert.deepEqual(rig.acts, [["open_app", "chrome"]]);
});

// The tenth live run: Chrome with several profiles titles its window "New Tab - Google Chrome - <profile>", which the guard
// did not accept, so the plan was dropped and she then clicked the taskbar's Chrome icon 14 times (each click minimises or
// restores the window, so the screen changed every time and the "nothing changed" check never fired).
test("Chrome's title with a profile name counts as a page, and the profile chooser still does not", async () => {
  for (const title of ["New Tab - Google Chrome", "Inbox (3) - Google Chrome - Ayeni", "spectra - Google Search - Google Chrome - Person 1"]) {
    const rig = guardRig({ windows: [title] });
    await rig.loop.run({ task: rig.task });
    assert.deepEqual(rig.acts.map((a) => a[0]), ["open_app", "key", "type", "key"], title);
  }
  for (const title of ["Google Chrome", "Who's using Chrome?", "approvals.js - Visual Studio Code"]) {
    const rig = guardRig({ windows: [title] });
    await rig.loop.run({ task: rig.task });
    assert.deepEqual(rig.acts.map((a) => a[0]), ["open_app"], title);
  }
});

test("when the plan is dropped, the front window's title (cut short) is recorded so the reason can be seen", async () => {
  const audits = [];
  const rig = guardRig({ windows: ["a very long window title that goes on and on past forty characters"] });
  // guardRig has no audit hook, so build the same loop with one.
  const link = { status: () => ({ connected: true, lastSeenAt: 0 }), async request(type) { return type === "look" ? { ok: true, jpeg: `p${Math.random()}`, width: 10, height: 10, screen: { width: 10, height: 10 }, window: "a very long window title that goes on and on past forty characters", changed: 50 } : { ok: true }; } };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({ link, plan: async () => rig.plan ?? '1. open_app chrome\n2. key ctrl+l', decide: async () => ({ ok: true, action: { kind: "done", summary: "ok" } }), judge: judgeAction, auto, approvals: createApprovals({ now: () => 0 }), audit: (event, detail) => audits.push([event, detail]), settleMs: 0, sleep: async () => {}, now: () => 0 });
  await loop.run({ task: "open Chrome and search for spectra" });
  const dropped = audits.find(([event]) => event === "pc_queue_dropped");
  assert.ok(dropped);
  assert.equal(dropped[1].window.length, 40);
});

test("the same click four times is a loop, even when the screen changes every time", async () => {
  const acts = [];
  const link = { status: () => ({ connected: true, lastSeenAt: 0 }), async request(type, payload) { if (type === "act") acts.push(payload.kind); return type === "look" ? { ok: true, jpeg: `p${Math.random()}`, width: 10, height: 10, screen: { width: 10, height: 10 }, window: "Desktop", changed: 60 } : { ok: true }; } };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({ link, decide: async () => ({ ok: true, action: { kind: "click", x: 500, y: 990, label: "Chrome icon" } }), judge: judgeAction, auto, approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
  const result = await loop.run({ task: "do something on screen please" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /kept clicking "Chrome icon"/);
  assert.equal(acts.length, 3, "three clicks ran, the fourth was refused");
  // Different targets are fine: clicking three things twice each is not a loop.
  let n = 0;
  const targets = ["File", "Edit", "View", "File", "Edit", "View"];
  const varied = createPcLoop({ link, decide: async () => (n < 6 ? { ok: true, action: { kind: "click", x: 500, y: 500, label: targets[n++] } } : { ok: true, action: { kind: "done", summary: "ok" } }), judge: judgeAction, auto, approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
  assert.equal((await varied.run({ task: "do something on screen please" })).status, "done");
});

// The twelfth live run, loop side: a task that arrives while the line is down waits for it before saying offline.
test("a task that arrives while the line is down waits for it to come back before saying offline", async () => {
  let connected = false;
  const waited = [];
  const link = {
    status: () => ({ connected, lastSeenAt: 0 }),
    waitForConnection: async (ms) => (waited.push(ms), (connected = true)),
    async request(type) {
      if (!connected) return { ok: false, code: "PC_OFFLINE" };
      return type === "look" ? { ok: true, jpeg: "p", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "Desktop", changed: 50 } : { ok: true };
    },
  };
  const loop = createPcLoop({ link, decide: async () => ({ ok: true, action: { kind: "done", summary: "ok" } }), judge: judgeAction, auto: createAutoMode({ now: () => 0 }), approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
  const result = await loop.run({ task: "do something on screen please" });
  assert.equal(result.status, "done");
  assert.deepEqual(waited, [15000]);
  // A link that never comes back still ends as offline, after the wait.
  const dead = { status: () => ({ connected: false, lastSeenAt: 0 }), waitForConnection: async () => false, request: async () => ({ ok: false, code: "PC_OFFLINE" }) };
  const none = createPcLoop({ link: dead, decide: async () => ({ ok: false, code: "X" }), judge: judgeAction, auto: createAutoMode({ now: () => 0 }), approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
  assert.equal((await none.run({ task: "do something on screen please" })).status, "offline");
});

// The thirteenth live run: on a PC short of memory a new Chrome window stays titled just "Google Chrome" for ten seconds or
// more, the guard gave up after six, and the model then clicked a shortcut tile and typed "spectra" into the address bar
// seven times without pressing enter.
test("a Chrome window that takes ten looks to finish loading still gets the plan's keys and text", async () => {
  const loading = Array.from({ length: 10 }, () => "Google Chrome");
  const rig = guardRig({ windows: [...loading, "New Tab - Google Chrome"] });
  const result = await rig.loop.run({ task: rig.task });
  assert.equal(result.status, "done");
  assert.deepEqual(rig.acts.map((a) => a[0]), ["open_app", "key", "type", "key"]);
});

test("typing the same text a third time ends the task instead of piling it into the box", async () => {
  const acts = [];
  const link = { status: () => ({ connected: true, lastSeenAt: 0 }), async request(type, payload) { if (type === "act") acts.push([payload.kind, payload.text]); return type === "look" ? { ok: true, jpeg: `p${Math.random()}`, width: 10, height: 10, screen: { width: 10, height: 10 }, window: "Desktop", changed: 40 } : { ok: true }; } };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({ link, decide: async () => ({ ok: true, action: { kind: "type", text: "spectra", field: "address bar" } }), judge: judgeAction, auto, approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
  const result = await loop.run({ task: "do something on screen please" });
  assert.equal(result.status, "stuck");
  assert.match(result.summary, /typed the same text again and again/);
  assert.equal(acts.length, 2, "two went in, the third was refused");
  // Different texts are fine.
  const texts = ["one", "two", "three", "four"];
  let n = 0;
  const varied = createPcLoop({ link, decide: async () => (n < 4 ? { ok: true, action: { kind: "type", text: texts[n++], field: "box" } } : { ok: true, action: { kind: "done", summary: "ok" } }), judge: judgeAction, auto, approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
  assert.equal((await varied.run({ task: "do something on screen please" })).status, "done");
});

test("the step prompt says to press enter after typing a search", async () => {
  let system = "";
  const provider = { generate: async (request) => ((system = request.messages[0].content), { text: '{"kind":"stuck","reason":"x"}' }) };
  await decideNext({ provider, task: "t", history: [], shot: { jpeg: "AAAA", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "x" } });
  assert.match(system, /next action is key enter/);
});

// The fifteenth live run: Chrome started from fully closed took about twenty-five seconds to put up a window; the guard had
// given up after twelve looks and she improvised for ten useless clicks.
test("a cold start that takes twenty looks, with an empty title first, still gets the plan's keys and text", async () => {
  const loading = [...Array.from({ length: 8 }, () => ""), ...Array.from({ length: 12 }, () => "Google Chrome")];
  const rig = guardRig({ windows: [...loading, "New Tab - Google Chrome"] });
  const result = await rig.loop.run({ task: rig.task });
  assert.equal(result.status, "done");
  assert.deepEqual(rig.acts.map((a) => a[0]), ["open_app", "key", "type", "key"]);
});

test("the wait is also bounded by the clock: a window that never comes is given up on after a minute, whatever the look count", async () => {
  let t = 0;
  let looks = 0;
  const acts = [];
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type, payload) {
      if (type === "look") { looks += 1; return { ok: true, jpeg: `p${looks}`, width: 10, height: 10, screen: { width: 10, height: 10 }, window: "Google Chrome", changed: 50 }; }
      if (type === "act") acts.push(payload.kind);
      return { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  // Each wait is a long ten seconds here, so the minute runs out after about six looks, long before the thirty-look cap.
  const loop = createPcLoop({
    link,
    plan: async () => '1. open_app chrome\n2. key ctrl+l\n3. type "spectra"',
    decide: async () => ({ ok: true, action: { kind: "done", summary: "ok" } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    settleMs: 0,
    sleep: async (ms) => { t += ms === 1000 ? 10_000 : 0; },
    now: () => t,
  });
  await loop.run({ task: "open Chrome and search for spectra" });
  assert.deepEqual(acts, ["open_app"], "nothing was pressed or typed into the wrong window");
  assert.ok(looks < 15, `gave up after ${looks} looks, well before the 30-look cap`);
});

// The sixteenth live run: the plan (open, ctrl+l, type, enter) ran in ten seconds, but the model looked half a second after
// enter, saw the page before it had loaded, and went on typing again and clicking the taskbar until the step cap.
test("after enter the loop waits for the page to load, and an ordinary key does not get that wait", async () => {
  const waits = [];
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type) {
      return type === "look" ? { ok: true, jpeg: `p${Math.random()}`, width: 10, height: 10, screen: { width: 10, height: 10 }, window: "New Tab - Google Chrome", changed: 50 } : { ok: true };
    },
  };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  const loop = createPcLoop({
    link,
    plan: async () => '1. open_app chrome\n2. key ctrl+l\n3. type "spectra"\n4. key enter',
    decide: async () => ({ ok: true, action: { kind: "done", summary: "ok" } }),
    judge: judgeAction,
    auto,
    approvals: createApprovals({ now: () => 0 }),
    settleMs: 500,
    sleep: async (ms) => { waits.push(ms); },
    now: () => 0,
  });
  await loop.run({ task: "open Chrome and search for spectra" });
  // open_app waits 2500; ctrl+l and typing the normal 500; enter, which loads a page, 3000.
  assert.deepEqual(waits.filter((ms) => ms !== 1000), [2500, 500, 500, 3000]);
});

test("the step prompt tells the model to say done once every planned step is in its history", async () => {
  let system = "";
  const provider = { generate: async (request) => ((system = request.messages[0].content), { text: '{"kind":"done","summary":"x"}' }) };
  await decideNext({ provider, task: "t", history: [], shot: { jpeg: "AAAA", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "x" } });
  assert.match(system, /every step of the plan already appears in steps_so_far/);
  assert.match(system, /reply done/);
});

// The seventeenth live run: the search worked and the model reported it with the word "stuck" ("the search results are
// already showing, nothing more needed clicking"), so the loop called a success a failure.
function stuckRig(reason) {
  const link = { status: () => ({ connected: true, lastSeenAt: 0 }), async request(type) { return type === "look" ? { ok: true, jpeg: `p${Math.random()}`, width: 10, height: 10, screen: { width: 10, height: 10 }, window: "spectra - Google Search - Google Chrome", changed: 50 } : { ok: true }; } };
  const auto = createAutoMode({ now: () => 0 });
  auto.start(30);
  return createPcLoop({ link, decide: async () => ({ ok: true, action: { kind: "stuck", reason } }), judge: judgeAction, auto, approvals: createApprovals({ now: () => 0 }), settleMs: 0, sleep: async () => {}, now: () => 0 });
}

test("a 'stuck' reply that plainly says the task is already finished is a success", async () => {
  for (const reason of ["The search results are already showing, nothing more needed.", "The search for spectra is already done.", "The task is complete: results are displayed.", "Results are showing in Chrome."]) {
    const result = await stuckRig(reason).run({ task: "open Chrome and search for spectra" });
    assert.equal(result.status, "done", reason);
    assert.equal(result.summary, reason);
  }
});

test("a stuck reply that is a real failure, however it is worded, stays a failure", async () => {
  for (const reason of ["I cannot find the search box.", "Chrome shows a Relaunch to update prompt and I cannot continue.", "Nothing else I can do here.", "The page did not load.", "I am unable to complete the task.", ""]) {
    const result = await stuckRig(reason).run({ task: "open Chrome and search for spectra" });
    assert.equal(result.status, "stuck", reason);
  }
});

test("the step prompt says done also covers a screen that already shows the result", async () => {
  let system = "";
  const provider = { generate: async (request) => ((system = request.messages[0].content), { text: '{"kind":"done","summary":"x"}' }) };
  await decideNext({ provider, task: "t", history: [], shot: { jpeg: "AAAA", width: 10, height: 10, screen: { width: 10, height: 10 }, window: "x" } });
  assert.match(system, /including when the screen already shows the result/);
  assert.match(system, /never stuck/);
});
