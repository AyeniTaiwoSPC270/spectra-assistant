import test from "node:test";
import assert from "node:assert/strict";
import { createProvider, ProviderRequestError } from "../lib/spectra/providers/index.js";
import { toAnthropicMessages } from "../lib/spectra/providers/anthropic.js";

function reply(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

const TOOLS = [{ type: "function", function: { name: "web", description: "d", parameters: { type: "object", properties: { q: { type: "string" } } } } }];

test("an anthropic: route calls the Messages API with the key and translated request", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) };
    return reply({
      id: "m", type: "message", role: "assistant", model: "claude-haiku-4-5", stop_reason: "tool_use",
      content: [{ type: "text", text: "ok" }, { type: "tool_use", id: "tu1", name: "web", input: { q: "x" } }],
      usage: { input_tokens: 10, output_tokens: 5 },
    });
  };
  const provider = createProvider({ env: { ANTHROPIC_API_KEY: "sk-test", SPECTRA_ROUTE_CHAT: "anthropic:claude-haiku-4-5" }, fetchImpl });
  const result = await provider.generate({
    task: "chat",
    tools: TOOLS,
    messages: [
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
      { role: "assistant", content: "", tool_calls: [{ id: "a", function: { name: "web", arguments: '{"q":1}' } }] },
      { role: "tool", tool_call_id: "a", content: "res" },
      { role: "user", content: "go" },
    ],
  });
  assert.match(seen.url, /\/v1\/messages$/);
  assert.equal(seen.headers.get("authorization"), "Bearer sk-test");
  assert.equal(seen.body.model, "claude-haiku-4-5");
  assert.equal(seen.body.system, "sys");
  assert.deepEqual(seen.body.tools[0].input_schema.properties, { q: { type: "string" } });
  // The tool result and the next user message share one user turn.
  assert.deepEqual(seen.body.messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.equal(seen.body.messages[2].content[0].type, "tool_result");
  assert.equal(result.text, "ok");
  assert.deepEqual(result.toolCalls, [{ id: "tu1", name: "web", args: { q: "x" } }]);
  assert.deepEqual(result.usage, { prompt_tokens: 10, completion_tokens: 5 });
});

test("a bad Anthropic key stops the chain, a rate limit moves on", async () => {
  const run = (status, headers) =>
    createProvider({
      env: { ANTHROPIC_API_KEY: "k", SPECTRA_ROUTE_CHAT: "anthropic:claude-haiku-4-5", PROVIDER_MAX_RETRIES: "0" },
      fetchImpl: async () => reply({ type: "error", error: { type: "x", message: "nope" } }, status, headers),
    }).generate({ task: "chat", messages: [{ role: "user", content: "hi" }] });
  await assert.rejects(run(401), (e) => e instanceof ProviderRequestError && e.status === 401 && !e.retryable);
  await assert.rejects(run(429, { "retry-after": "7" }), (e) => e.code === "RATE_LIMITED" && e.retryable && e.retryAfterMs === 7000);
});

test("a missing key is reported, and images become Anthropic image blocks", async () => {
  const provider = createProvider({ env: { SPECTRA_ROUTE_CHAT: "anthropic:claude-haiku-4-5" } });
  await assert.rejects(provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] }), { code: "NO_API_KEY" });
  const { messages } = toAnthropicMessages([
    { role: "user", content: [{ type: "text", text: "look" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] },
  ]);
  assert.deepEqual(messages[0].content[1], { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } });
});

test("a thread that ends on her own words is closed with a user turn, since prefill is refused", () => {
  const { messages } = toAnthropicMessages([
    { role: "system", content: "sys" },
    { role: "user", content: "hi" },
    { role: "assistant", content: "hello" },
  ]);
  assert.deepEqual(messages.map((m) => m.role), ["user", "assistant", "user"]);
});
