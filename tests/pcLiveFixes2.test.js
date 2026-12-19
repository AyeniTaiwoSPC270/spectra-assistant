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
