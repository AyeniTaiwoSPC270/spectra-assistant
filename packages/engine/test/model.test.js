import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "../src/model/index.js";
import { createOpenAiCompatibleModel } from "../src/model/openaiCompatible.js";
import { createAnthropicModel, toAnthropicMessages } from "../src/model/anthropic.js";
import { ModelError, redactKey } from "../src/model/errors.js";

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("openai-compatible: sends system + messages + tools and returns text and calls untouched", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return jsonResponse(200, {
      choices: [{ message: { content: "hi", tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a"}' } }] } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
  };
  const model = createOpenAiCompatibleModel({ apiKey: "sk-test-WXYZ", baseUrl: "https://llm.test/v1/", model: "m", fetchImpl, sleep: async () => {} });
  const reply = await model.generate({
    system: "be brief",
    messages: [{ role: "user", content: "go" }],
    tools: [{ type: "function", function: { name: "read_file", parameters: { type: "object" } } }],
    maxTokens: 777,
  });
  assert.equal(seen.url, "https://llm.test/v1/chat/completions");
  assert.equal(seen.init.headers.authorization, "Bearer sk-test-WXYZ");
  assert.deepEqual(seen.body.messages[0], { role: "system", content: "be brief" });
  assert.equal(seen.body.max_tokens, 777);
  assert.equal(seen.body.tools.length, 1);
  assert.equal(reply.text, "hi");
  assert.equal(reply.toolCalls[0].function.arguments, '{"path":"a"}');
  assert.deepEqual(reply.usage, { prompt_tokens: 10, completion_tokens: 5 });
  assert.equal(reply.costUsd, 0);
});

test("openai-compatible: no tools key when there are none, and no authorization header without a key", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { init, body: JSON.parse(init.body) };
    return jsonResponse(200, { choices: [{ message: { content: "ok" } }] });
  };
  const model = createOpenAiCompatibleModel({ apiKey: "", baseUrl: "http://localhost:11434/v1", model: "m", fetchImpl, sleep: async () => {} });
  await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], tools: [] });
  assert.equal("tools" in seen.body, false);
  assert.equal("authorization" in seen.init.headers, false);
});

test("openai-compatible: 401 is BAD_KEY and the key never appears in the message", async () => {
  const key = "sk-live-SECRET1234";
  const fetchImpl = async () => jsonResponse(401, { error: { message: `Incorrect API key provided: ${key}` } });
  const model = createOpenAiCompatibleModel({ apiKey: key, baseUrl: "https://llm.test/v1", model: "m", fetchImpl, sleep: async () => {} });
  await assert.rejects(
    () => model.generate({ system: "s", messages: [{ role: "user", content: "x" }] }),
    (error) => {
      assert.ok(error instanceof ModelError);
      assert.equal(error.code, "BAD_KEY");
      assert.ok(!error.message.includes(key));
      return true;
    },
  );
});

test("openai-compatible: 429 then success is retried; a persistent 500 gives up as PROVIDER_DOWN", async () => {
  let calls = 0;
  const flaky = async () => (++calls === 1 ? jsonResponse(429, { error: { message: "slow down" } }) : jsonResponse(200, { choices: [{ message: { content: "ok" } }] }));
  const model = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://llm.test/v1", model: "m", fetchImpl: flaky, sleep: async () => {} });
  assert.equal((await model.generate({ system: "s", messages: [{ role: "user", content: "x" }] })).text, "ok");
  assert.equal(calls, 2);

  const down = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://llm.test/v1", model: "m", fetchImpl: async () => jsonResponse(500, {}), sleep: async () => {} });
  await assert.rejects(() => down.generate({ system: "s", messages: [{ role: "user", content: "x" }] }), { code: "PROVIDER_DOWN" });
});

test("openai-compatible: a network failure is NETWORK", async () => {
  const model = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://llm.test/v1", model: "m", fetchImpl: async () => { throw new TypeError("fetch failed"); }, sleep: async () => {} });
  await assert.rejects(() => model.generate({ system: "s", messages: [{ role: "user", content: "x" }] }), { code: "NETWORK" });
});

test("anthropic: converts the loop's conversation and answers in the provider shape", async () => {
  let body;
  const client = {
    messages: {
      async create(request) {
        body = request;
        return { content: [{ type: "text", text: "done" }, { type: "tool_use", id: "t1", name: "glob", input: { pattern: "*.js" } }], usage: { input_tokens: 4, output_tokens: 2 } };
      },
    },
  };
  const model = createAnthropicModel({ client, model: "claude-test" });
  const reply = await model.generate({
    system: "sys",
    messages: [
      { role: "user", content: "start" },
      { role: "assistant", content: "", tool_calls: [{ id: "a", type: "function", function: { name: "read_file", arguments: '{"path":"x"}' } }] },
      { role: "tool", tool_call_id: "a", content: '{"ok":true}' },
    ],
    tools: [{ type: "function", function: { name: "glob", description: "d", parameters: { type: "object", properties: {} } } }],
    maxTokens: 900,
  });
  assert.equal(body.model, "claude-test");
  assert.equal(body.max_tokens, 900);
  assert.equal(body.system, "sys");
  assert.equal("temperature" in body, false);
  assert.equal(body.tools[0].input_schema.type, "object");
  assert.equal(body.messages[1].content[0].type, "tool_use");
  assert.equal(body.messages[2].content[0].type, "tool_result");
  assert.equal(reply.text, "done");
  assert.deepEqual(reply.toolCalls, [{ id: "t1", name: "glob", args: { pattern: "*.js" } }]);
  assert.deepEqual(reply.usage, { prompt_tokens: 4, completion_tokens: 2 });
});

test("anthropic: adjacent tool results are folded into one user turn and the thread opens with the user", () => {
  const { messages } = toAnthropicMessages([
    { role: "assistant", content: "x", tool_calls: [{ id: "1", function: { name: "a", arguments: "{}" } }, { id: "2", function: { name: "b", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "1", content: "r1" },
    { role: "tool", tool_call_id: "2", content: "r2" },
  ]);
  assert.equal(messages[0].role, "user");
  assert.equal(messages[2].content.length, 2);
});

test("anthropic: a 401 from the SDK becomes BAD_KEY without the key", async () => {
  const error = Object.assign(new Error("401 invalid x-api-key sk-ant-LEAK"), { status: 401 });
  const model = createAnthropicModel({ client: { messages: { create: async () => { throw error; } } }, model: "m", apiKey: "sk-ant-LEAK" });
  await assert.rejects(
    () => model.generate({ system: "s", messages: [{ role: "user", content: "x" }] }),
    (e) => e.code === "BAD_KEY" && !e.message.includes("sk-ant-LEAK"),
  );
});

test("createModel picks an adapter by provider and labels it", () => {
  const a = createModel({ provider: "anthropic", model: "m1", apiKey: "k", baseUrl: "" });
  assert.equal(a.label, "anthropic:m1");
  const o = createModel({ provider: "ollama", model: "q", apiKey: "", baseUrl: "http://localhost:11434/v1" });
  assert.equal(o.label, "ollama:q");
  assert.throws(() => createModel({ provider: "nope", model: "m" }), /provider/);
});

test("redactKey removes every occurrence and ignores short keys", () => {
  assert.equal(redactKey("a sk-123456 b sk-123456", "sk-123456"), "a [key] b [key]");
  assert.equal(redactKey("abc", "ab"), "abc");
});
