import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop, normaliseCalls } from "../lib/spectra/coding/loop.js";
import { createProvider } from "../lib/spectra/providers/index.js";

function setup(provider) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-shape-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "a.js"), "export const a = 1;\n");
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: "r", mode: "plan" }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const loop = createCodeLoop({ provider, tools, sessions, shell: { execute: async () => ({ ok: true }) }, db });
  return { dir, db, sessions, session, loop };
}
const finish = ({ dir, db }) => (db.close(), rmSync(dir, { recursive: true, force: true }));
const results = (ctx) => ctx.sessions.events(ctx.session.id).filter((event) => event.kind === "tool_result").map((event) => [event.tool, event.result_code]);

test("providers answer { id, name, args } and the loop runs it and replays it in the shape a provider accepts", async () => {
  const seen = [];
  const replies = [
    { text: "", toolCalls: [{ id: "call_1", name: "read_file", args: { path: "src/a.js" } }] },
    { text: "It exports one constant.", toolCalls: [] },
  ];
  const ctx = setup({ async generate({ messages }) { seen.push(JSON.parse(JSON.stringify(messages))); return replies.shift(); } });
  try {
    const result = await ctx.loop.run({ session: ctx.session, goal: "what is in a.js?", system: "s", mode: "plan", root: ctx.dir });
    assert.equal(result.status, "done");
    assert.deepEqual(results(ctx), [["read_file", "OK"]], "the tool really ran");
    const assistant = seen[1].find((message) => message.role === "assistant");
    assert.deepEqual(assistant.tool_calls, [{ id: "call_1", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "src/a.js" }) } }]);
    const tool = seen[1].find((message) => message.role === "tool");
    assert.equal(tool.tool_call_id, "call_1", "the result is matched to the call that asked for it");
  } finally {
    finish(ctx);
  }
});

test("a call with no id is given one, and its result carries the same id", async () => {
  const seen = [];
  const replies = [{ text: "", toolCalls: [{ name: "glob", args: { pattern: "src/*.js" } }] }, { text: "ok", toolCalls: [] }];
  const ctx = setup({ async generate({ messages }) { seen.push(JSON.parse(JSON.stringify(messages))); return replies.shift(); } });
  try {
    await ctx.loop.run({ session: ctx.session, goal: "g", system: "s", mode: "plan", root: ctx.dir });
    const assistant = seen[1].find((message) => message.role === "assistant");
    const tool = seen[1].find((message) => message.role === "tool");
    assert.ok(assistant.tool_calls[0].id);
    assert.equal(tool.tool_call_id, assistant.tool_calls[0].id);
  } finally {
    finish(ctx);
  }
});

test("the OpenAI shape still works, and odd input never throws", () => {
  const openai = [{ id: "x", type: "function", function: { name: "grep", arguments: "{\"pattern\":\"a\"}" } }];
  assert.deepEqual(normaliseCalls(openai), openai);
  assert.deepEqual(normaliseCalls(undefined), []);
  assert.deepEqual(normaliseCalls("nope"), []);
  assert.equal(normaliseCalls([{ name: "grep" }])[0].function.arguments, "{}");
});

test("through the real OpenRouter adapter: a tool call from the wire reaches the tool, and the next request is well formed", async () => {
  const requests = [];
  const wire = [
    { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call_9", type: "function", function: { name: "read_file", arguments: "{\"path\":\"src/a.js\"}" } }] } }], model: "nvidia/x:free" },
    { choices: [{ message: { role: "assistant", content: "It exports a." } }], model: "nvidia/x:free" },
  ];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    // A real provider rejects an assistant tool call that has no name; so does this stand-in.
    for (const message of body.messages)
      for (const call of message.tool_calls ?? []) if (!call.function?.name) return { ok: false, status: 400, text: async () => "{\"error\":{\"message\":\"tool call without a name\"}}" };
    return { ok: true, status: 200, json: async () => wire.shift(), text: async () => JSON.stringify(wire[0] ?? {}) };
  };
  const provider = createProvider({ env: { SPECTRA_ROUTE_CODE: "nvidia/x:free", OPENROUTER_API_KEY: "test-key" }, fetchImpl });
  const ctx = setup(provider);
  try {
    const result = await ctx.loop.run({ session: ctx.session, goal: "what is in a.js?", system: "you code", mode: "plan", root: ctx.dir });
    assert.equal(result.status, "done");
    assert.equal(result.text, "It exports a.");
    assert.deepEqual(results(ctx), [["read_file", "OK"]]);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].messages.find((message) => message.role === "assistant").tool_calls[0].function.name, "read_file");
    assert.ok(requests[0].tools.some((tool) => tool.function.name === "read_file"), "the tools were offered");
  } finally {
    finish(ctx);
  }
});
