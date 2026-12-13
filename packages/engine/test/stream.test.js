import test from "node:test";
import assert from "node:assert/strict";
import { createOpenAiCompatibleModel } from "../src/model/openaiCompatible.js";
import { createAnthropicModel } from "../src/model/anthropic.js";

const sse = (...payloads) => new Response(payloads.map((p) => `data: ${typeof p === "string" ? p : JSON.stringify(p)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

test("openai-compatible streaming: text arrives in pieces and tool-call fragments are stitched", async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(JSON.parse(init.body).stream, true);
    return sse(
      { choices: [{ delta: { content: "Hel" } }] },
      { choices: [{ delta: { content: "lo" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "read_", arguments: '{"pa' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "file", arguments: 'th":"a"}' } }] } }] },
      { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } },
      "[DONE]",
    );
  };
  const model = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://x.test/v1", model: "m", fetchImpl, sleep: async () => {} });
  const seen = [];
  const reply = await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], onText: (d) => seen.push(d) });
  assert.deepEqual(seen, ["Hel", "lo"]);
  assert.equal(reply.text, "Hello");
  assert.deepEqual(reply.toolCalls, [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a"}' } }]);
  assert.deepEqual(reply.usage, { prompt_tokens: 7, completion_tokens: 3 });
});

test("openai-compatible streaming: a line split across chunks and a junk line are handled", async () => {
  const body = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"a'));
      controller.enqueue(enc.encode('b"}}]}\n\n: keep-alive\n\ndata: not json\n\ndata: [DONE]\n\n'));
      controller.close();
    },
  });
  const model = createOpenAiCompatibleModel({ apiKey: "", baseUrl: "http://x/v1", model: "m", fetchImpl: async () => new Response(body, { status: 200 }), sleep: async () => {} });
  const seen = [];
  const reply = await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], onText: (d) => seen.push(d) });
  assert.equal(reply.text, "ab");
  assert.deepEqual(seen, ["ab"]);
});

test("openai-compatible streaming: a tool call with no arguments still arrives as valid JSON", async () => {
  const fetchImpl = async () => sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "glob" } }] } }] }, "[DONE]");
  const model = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://x.test/v1", model: "m", fetchImpl, sleep: async () => {} });
  const reply = await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], onText: () => {} });
  assert.equal(reply.toolCalls[0].function.arguments, "{}");
});

test("anthropic streaming: text deltas go to onText and the final message becomes the reply", async () => {
  const handlers = {};
  const client = {
    messages: {
      stream() {
        const stream = {
          on(name, fn) { handlers[name] = fn; return stream; },
          async finalMessage() {
            handlers.text?.("Hi ", "Hi ");
            handlers.text?.("there", "Hi there");
            return { content: [{ type: "text", text: "Hi there" }, { type: "tool_use", id: "t", name: "glob", input: { pattern: "*" } }], usage: { input_tokens: 2, output_tokens: 3 } };
          },
        };
        return stream;
      },
    },
  };
  const model = createAnthropicModel({ client, model: "m" });
  const seen = [];
  const reply = await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], onText: (d) => seen.push(d) });
  assert.deepEqual(seen, ["Hi ", "there"]);
  assert.equal(reply.text, "Hi there");
  assert.equal(reply.toolCalls[0].name, "glob");
});
