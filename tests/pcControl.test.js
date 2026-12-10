import test from "node:test";
import assert from "node:assert/strict";
import { createPcTools } from "../lib/spectra/pcControl.js";

function setup(answers, env = { SPECTRA_PC_URL: "http://100.1.2.3:3997", SPECTRA_PC_TOKEN: "t".repeat(30) }) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, token: options.headers["x-spectra-pc-token"], body: JSON.parse(options.body) });
    const next = typeof answers === "function" ? answers(calls.at(-1)) : answers.shift();
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next));
  };
  return { tools: createPcTools({ env, fetchImpl }), calls };
}

test("without a configured PC she says so and calls nothing", async () => {
  const { tools, calls } = setup([], {});
  const result = await tools.execute("pc_control", { action: "start" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "PC_NOT_CONFIGURED");
  assert.equal(calls.length, 0);
});

test("start, a step and stop go to the helper with the token, and say what happened", async () => {
  const { tools, calls } = setup([{ ok: true }, { ok: true }, { ok: true }]);
  assert.match((await tools.execute("pc_control", { action: "start" })).confirmation, /session is on.*Stop/);
  const step = await tools.execute("pc_control", { action: "step", kind: "open_app", app: "notepad" });
  assert.equal(step.ok, true);
  assert.match(step.confirmation, /Done/);
  assert.match((await tools.execute("pc_control", { action: "stop" })).confirmation, /over/);
  assert.deepEqual(calls.map((c) => c.url), ["http://100.1.2.3:3997/session", "http://100.1.2.3:3997/step", "http://100.1.2.3:3997/session"]);
  assert.ok(calls.every((c) => c.token === "t".repeat(30)));
  assert.deepEqual(calls[1].body, { kind: "open_app", app: "notepad" });
});

test("each refusal tells her what to do next, and a payment is not a step she can name", async () => {
  const answers = [
    { ok: false, code: "NEEDS_APPROVAL" },
    { ok: false, code: "NEVER_ALLOWED" },
    { ok: false, code: "FOREGROUND_BLOCKED" },
    { ok: false, code: "SESSION_OFF" },
    { ok: false, code: "STEP_FAILED" },
    { ok: false, code: "UNAUTHORIZED" },
  ];
  const { tools } = setup(answers);
  const say = async (args) => (await tools.execute("pc_control", { action: "step", ...args })).confirmation ?? "";
  assert.match(await say({ kind: "send" }), /his yes first.*approved/s);
  assert.match(await say({ kind: "type", field: "Password" }), /refused for good/);
  assert.match(await say({ kind: "type", text: "x" }), /shell|bank|password manager/i);
  assert.match(await say({ kind: "scroll" }), /No session|start one/i);
  assert.match(await say({ kind: "click", x: 1, y: 1 }), /did not work/i);
  assert.match(await say({ kind: "scroll" }), /token/i);
  assert.equal((await tools.execute("pc_control", { action: "step", kind: "pay" })).code, "INVALID_TOOL_ARGS");
});

test("an unreachable PC is a clear failure, never a claim that it worked", async () => {
  const { tools } = setup([new Error("connect ECONNREFUSED")]);
  const result = await tools.execute("pc_control", { action: "start" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "PC_UNREACHABLE");
});
