import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  createProvider,
  NoModelConfiguredError,
  ProviderRequestError,
  requestFreemodelCompletion,
  requestGroqCompletion,
  requestOpenRouterCompletion,
} from "../lib/spectra/providers/index.js";

async function withServer(handler, run) {
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => handler(request, response, body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}/api/v1`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-provider-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function reply(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(payload));
}

function completion(content, model = "mock/model") {
  return { model, choices: [{ message: { role: "assistant", content } }], usage: { total_tokens: 7 } };
}

test("array-shaped content from a provider is flattened, not rejected", async () => {
  await withDb(async (db) => {
    await withServer(
      (request, response) => {
        reply(response, 200, {
          model: "mock/model",
          choices: [
            {
              message: {
                role: "assistant",
                content: [
                  { type: "text", text: "Hello " },
                  { type: "text", text: "there." },
                ],
              },
            },
          ],
        });
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: { OPENROUTER_API_KEY: "k", OPENROUTER_BASE_URL: baseUrl, SPECTRA_ROUTE_CHAT: "mock/one" },
        });
        const result = await provider.generate({
          task: "chat",
          lane: "owner",
          messages: [{ role: "user", content: "Hi" }],
        });
        assert.equal(result.text, "Hello there.");
      },
    );
  });
});

test("OpenRouter adapter sends configured headers and returns the normalized completion", async () => {
  await withDb(async (db) => {
    await withServer(
      (request, response, body) => {
        const payload = JSON.parse(body);
        assert.equal(request.url, "/api/v1/chat/completions");
        assert.equal(request.headers.authorization, "Bearer test-secret");
        assert.equal(request.headers["http-referer"], "https://spectra.example");
        assert.equal(request.headers["x-openrouter-title"], "Spectra Test");
        assert.equal(payload.model, "mock/one");
        reply(response, 200, completion("Hello from the mock."));
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: {
            OPENROUTER_API_KEY: "test-secret",
            OPENROUTER_BASE_URL: baseUrl,
            OPENROUTER_REFERER: "https://spectra.example",
            OPENROUTER_TITLE: "Spectra Test",
            SPECTRA_ROUTE_CHAT: "mock/one",
          },
        });
        const result = await provider.generate({
          task: "chat",
          lane: "owner",
          messages: [{ role: "user", content: "Hi" }],
        });
        assert.equal(result.text, "Hello from the mock.");
        assert.equal(result.model, "mock/model");
        assert.deepEqual(result.usage, { total_tokens: 7 });
      },
    );
  });
});

test("a reply cut off mid-stream is reported as a timeout, not a bad response", async () => {
  const aborted = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
  const response = {
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: async () => {
      throw aborted;
    },
  };
  await assert.rejects(
    () =>
      requestOpenRouterCompletion({
        model: "mock/one",
        messages: [{ role: "user", content: "Hi" }],
        env: { OPENROUTER_API_KEY: "k" },
        fetchImpl: async () => response,
      }),
    (error) => error.code === "TIMEOUT" && error.retryable === true,
  );
});

test("429 falls back to the next configured model and audits metadata only", async () => {
  await withDb(async (db) => {
    let count = 0;
    await withServer(
      (request, response, body) => {
        count += 1;
        const payload = JSON.parse(body);
        if (count === 1) {
          assert.equal(payload.model, "mock/first");
          reply(response, 429, { error: { message: "sensitive provider body must not be logged" } });
        } else {
          assert.equal(payload.model, "mock/second");
          reply(response, 200, completion("Fallback worked.", "mock/second"));
        }
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: {
            OPENROUTER_API_KEY: "test-secret",
            OPENROUTER_BASE_URL: baseUrl,
            SPECTRA_ROUTE_CHAT: "mock/first,mock/second",
          },
        });
        const result = await provider.generate({
          task: "chat",
          lane: "owner",
          messages: [{ role: "user", content: "Hi" }],
        });
        assert.equal(result.text, "Fallback worked.");
        assert.equal(count, 2);
        const rows = db.prepare("SELECT actor, event, detail FROM audit_log").all();
        assert.equal(rows.length, 1);
        assert.equal(rows[0].actor, "provider");
        assert.equal(rows[0].event, "provider_call_error");
        assert.equal(rows[0].detail.includes("test-secret"), false);
        assert.equal(rows[0].detail.includes("sensitive provider body"), false);
      },
    );
  });
});

test("a refused request keeps the provider's reason on the record, with anything key-shaped removed", async () => {
  await withDb(async (db) => {
    let count = 0;
    await withServer(
      (request, response) => {
        count += 1;
        if (count === 1)
          reply(response, 400, { error: { message: "tools.3 input_schema: type is required (key sk-or-v1-abcdefabcdefabcdef)" } });
        else reply(response, 200, completion("Second model answered.", "mock/second"));
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: { OPENROUTER_API_KEY: "test-secret", OPENROUTER_BASE_URL: baseUrl, SPECTRA_ROUTE_CHAT: "mock/first,mock/second" },
        });
        // Whether the chain moves on after a refused shape is not the point here; the record is.
        await provider.generate({ task: "chat", lane: "owner", messages: [{ role: "user", content: "Hi" }] }).catch(() => null);
        const row = db.prepare("SELECT detail FROM audit_log WHERE event = 'provider_call_error'").get();
        const detail = JSON.parse(row.detail);
        assert.match(detail.message, /input_schema: type is required/);
        assert.doesNotMatch(row.detail, /sk-or-v1-abcdef/);
        assert.doesNotMatch(row.detail, /test-secret/);
      },
    );
  });
});

test("a model that just failed moves behind the one that answered", async () => {
  const calls = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "slow/one,fast/two", PROVIDER_COOLDOWN_MS: "0" },
    requestCompletion: async (request) => {
      calls.push(request.model);
      if (request.model === "slow/one") throw new ProviderRequestError("slow", { code: "TIMEOUT", retryable: true });
      return { text: "Answered.", toolCalls: [], model: request.model, usage: null };
    },
  });

  await provider.generate({ task: "chat", messages: [{ role: "user", content: "first" }] });
  assert.deepEqual(calls, ["slow/one", "fast/two"]);

  calls.length = 0;
  await provider.generate({ task: "chat", messages: [{ role: "user", content: "second" }] });
  // The timeout is remembered, so the next turn does not spend its first 45s on it again.
  assert.deepEqual(calls, ["fast/two"]);
});

test("untrusted lane rejects tools and never sends them to the provider", async () => {
  await withDb(async (db) => {
    let requests = 0;
    await withServer(
      (_request, response) => {
        requests += 1;
        reply(response, 200, completion("No tools."));
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: { OPENROUTER_API_KEY: "test-secret", OPENROUTER_BASE_URL: baseUrl, SPECTRA_ROUTE_SUMMARIZE: "mock/one" },
        });
        await assert.rejects(
          provider.generate({
            task: "summarize",
            lane: "untrusted",
            messages: [{ role: "user", content: "<untrusted>text</untrusted>" }],
            tools: [{ type: "function", function: { name: "unsafe", parameters: { type: "object" } } }],
          }),
          /forbidden in the untrusted lane/,
        );
        assert.equal(requests, 0);

        await provider.generate({
          task: "summarize",
          lane: "untrusted",
          messages: [{ role: "user", content: "<untrusted>text</untrusted>" }],
          tools: [],
        });
        assert.equal(requests, 1);
      },
    );
  });
});

test("malformed structured output gets one repair attempt then returns a safe no-action reply", async () => {
  await withDb(async (db) => {
    let count = 0;
    await withServer(
      (_request, response) => {
        count += 1;
        reply(response, 200, completion("not valid JSON"));
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: {
            OPENROUTER_API_KEY: "test-secret",
            OPENROUTER_BASE_URL: baseUrl,
            SPECTRA_ROUTE_ACTIONS: "mock/actions",
          },
        });
        const result = await provider.generate({
          task: "actions",
          lane: "owner",
          messages: [{ role: "user", content: "Do a task" }],
          responseSchema: z.object({ action: z.string() }),
          tools: [{ type: "function", function: { name: "action", parameters: { type: "object" } } }],
        });
        assert.equal(count, 2);
        assert.equal(result.text, "I couldn't safely process that response. Please try again.");
        assert.deepEqual(result.toolCalls, []);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM audit_log").get().count, 1);
      },
    );
  });
});

test("timeout is bounded, audited, and does not expose credentials", async () => {
  await withDb(async (db) => {
    await withServer(
      () => {
        // Deliberately hold the connection open until the client aborts it.
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: {
            OPENROUTER_API_KEY: "test-secret",
            OPENROUTER_BASE_URL: baseUrl,
            SPECTRA_ROUTE_CHAT: "mock/slow",
            PROVIDER_TIMEOUT_MS: "20",
          },
        });
        await assert.rejects(
          provider.generate({ task: "chat", lane: "owner", messages: [{ role: "user", content: "Wait" }] }),
          /timed out/,
        );
        const row = db.prepare("SELECT detail FROM audit_log").get();
        assert.ok(row);
        assert.equal(row.detail.includes("test-secret"), false);
      },
    );
  });
});

test("a turn shares one budget instead of paying every model's full timeout", async () => {
  let clock = 0;
  const seen = [];
  const provider = createProvider({
    env: {
      SPECTRA_ROUTE_CHAT: "a/one,b/two,c/three",
      PROVIDER_TIMEOUT_MS: "45000",
      PROVIDER_TOTAL_TIMEOUT_MS: "50000",
      PROVIDER_COOLDOWN_MS: "0",
    },
    now: () => clock,
    requestCompletion: async (request) => {
      seen.push([request.model, request.timeoutMs]);
      // It hung until its slice ran out.
      clock += 45000;
      throw new ProviderRequestError("slow", { code: "TIMEOUT", retryable: true });
    },
  });
  await assert.rejects(
    provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] }),
    (error) => error.code === "TIMEOUT",
  );
  // The third model is never started: the turn's time was already spent.
  assert.deepEqual(seen.map(([model]) => model), ["a/one", "b/two"]);
  assert.equal(seen[1][1], 5000, "the second model gets only what is left");
});

test("a request that cannot fit groq's ceiling is skipped without asking the network", async () => {
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b,backup/model" },
    groqCompletion: async () => assert.fail("an impossible request must not be sent"),
    requestCompletion: async (request) => ({ text: "Backup answered.", toolCalls: [], model: request.model, usage: null }),
  });
  const oversized = [
    {
      type: "function",
      function: { name: "look_up", description: "d".repeat(40_000), parameters: { type: "object", properties: {} } },
    },
  ];
  const answer = await provider.generate({
    task: "chat",
    messages: [{ role: "user", content: "hi" }],
    tools: oversized,
  });
  assert.equal(answer.text, "Backup answered.");
});

test("initiative follows the chat models until it is given a route of its own", async () => {
  await withDb(async (db) => {
    let requestedModel = null;
    await withServer(
      (_request, response, body) => {
        requestedModel = JSON.parse(body).model;
        reply(response, 200, completion('{"speak":false}', requestedModel));
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: {
            OPENROUTER_API_KEY: "test-secret",
            OPENROUTER_BASE_URL: baseUrl,
            SPECTRA_ROUTE_CHAT: "mock/chat-model",
          },
        });
        const result = await provider.generate({
          task: "initiative",
          lane: "owner",
          messages: [{ role: "user", content: "{}" }],
        });
        assert.equal(requestedModel, "mock/chat-model");
        assert.equal(result.text, '{"speak":false}');
      },
    );
  });
});

test("an initiative route of its own wins over the chat models", async () => {
  await withDb(async (db) => {
    db.prepare("INSERT INTO provider_routes(task, models, updated_at) VALUES ('initiative', ?, ?)").run(
      JSON.stringify(["mock/initiative-model"]),
      1,
    );
    let requestedModel = null;
    await withServer(
      (_request, response, body) => {
        requestedModel = JSON.parse(body).model;
        reply(response, 200, completion('{"speak":false}', requestedModel));
      },
      async (baseUrl) => {
        const provider = createProvider({
          db,
          env: {
            OPENROUTER_API_KEY: "test-secret",
            OPENROUTER_BASE_URL: baseUrl,
            SPECTRA_ROUTE_CHAT: "mock/chat-model",
          },
        });
        await provider.generate({
          task: "initiative",
          lane: "owner",
          messages: [{ role: "user", content: "{}" }],
        });
        assert.equal(requestedModel, "mock/initiative-model");
      },
    );
  });
});

test("unset model routes fail clearly without calling the network", async () => {
  await withDb(async (db) => {
    const provider = createProvider({ db, env: { OPENROUTER_API_KEY: "test-secret" } });
    await assert.rejects(
      provider.generate({ task: "chat", messages: [{ role: "user", content: "Hi" }] }),
      NoModelConfiguredError,
    );
  });
});

test("a model that just failed is skipped on the next turn instead of costing the timeout again", async () => {
  const seen = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "down/model,up/model", PROVIDER_COOLDOWN_MS: "60000" },
    requestCompletion: async (request) => {
      seen.push(request.model);
      if (request.model === "down/model")
        throw new ProviderRequestError("down", { code: "TIMEOUT", retryable: true });
      return { text: "fine", toolCalls: [], model: request.model, usage: null };
    },
  });
  const first = await provider.generate({ task: "chat", messages: [{ role: "user", content: "one" }] });
  assert.equal(first.model, "up/model");
  assert.deepEqual(seen, ["down/model", "up/model"]);

  // The dead one is resting, so the next turn goes straight to the model that works.
  seen.length = 0;
  const second = await provider.generate({ task: "chat", messages: [{ role: "user", content: "two" }] });
  assert.equal(second.model, "up/model");
  assert.deepEqual(seen, ["up/model"]);
});

test("a model that answers with nothing is a failed attempt, not an empty reply", async () => {
  const seen = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "thinker/model,talker/model", PROVIDER_COOLDOWN_MS: "60000" },
    requestCompletion: async (request) => {
      seen.push(request.model);
      // A reasoning model that spends its whole budget thinking and says nothing.
      if (request.model === "thinker/model") return { text: "", toolCalls: [], model: request.model, usage: null };
      return { text: "Here, properly.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const answer = await provider.generate({ task: "chat", messages: [{ role: "user", content: "hello" }] });
  assert.equal(answer.text, "Here, properly.");
  assert.equal(answer.model, "talker/model");
  // The empty model gets one more ask, with the nudge, before the turn moves on.
  assert.deepEqual(seen, ["thinker/model", "thinker/model", "talker/model"]);

});

test("the second ask of an empty model carries a nudge, not the same prompt again", async () => {
  const prompts = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "thinker/model" },
    requestCompletion: async (request) => {
      prompts.push(request.messages.at(-1).content);
      if (prompts.length === 1) return { text: "", toolCalls: [], model: request.model, usage: null };
      return { text: "Answered on the second ask.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const answer = await provider.generate({ task: "chat", messages: [{ role: "user", content: "hello" }] });
  assert.equal(answer.text, "Answered on the second ask.");
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /came back with no words/);
});

test("a rate limit's own wait is used instead of a blanket cooldown", async () => {
  const seen = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "limited/model,backup/model", PROVIDER_COOLDOWN_MS: "600000" },
    requestCompletion: async (request) => {
      seen.push(request.model);
      if (request.model === "limited/model")
        throw new ProviderRequestError("rate limited", { code: "RATE_LIMITED", status: 429, retryable: true, retryAfterMs: 5000 });
      return { text: "fine", toolCalls: [], model: request.model, usage: null };
    },
  });
  await provider.generate({ task: "chat", messages: [{ role: "user", content: "one" }] });
  // A 429 is not retried on the same model: the turn goes to the next one at once.
  assert.deepEqual(seen, ["limited/model", "backup/model"]);
  seen.length = 0;
  await provider.generate({ task: "chat", messages: [{ role: "user", content: "two" }] });
  // Five seconds, not the ten minutes the blanket setting asks for.
  assert.deepEqual(seen, ["backup/model"]);
});

test("a route that names groq goes to groq, with the prefix removed from the model name", async () => {
  const asked = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b" },
    requestCompletion: async () => assert.fail("OpenRouter must not be used for a groq route"),
    groqCompletion: async (request) => {
      asked.push(request.model);
      return { text: "Fast answer.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const answer = await provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] });
  assert.equal(answer.text, "Fast answer.");
  assert.deepEqual(asked, ["openai/gpt-oss-120b"]);
});

test("a dead groq model falls through to the next route", async () => {
  const tried = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b,last/resort" },
    groqCompletion: async () => {
      tried.push("groq");
      throw new ProviderRequestError("Groq returned HTTP 429", { code: "RATE_LIMITED", status: 429, retryable: true });
    },
    requestCompletion: async (request) => {
      tried.push(request.model);
      return { text: "Second route.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const answer = await provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] });
  assert.equal(answer.text, "Second route.");
  assert.deepEqual(tried, ["groq", "last/resort"]);
});

test("Groq's over-limit 413 is a skip this model, not a dead turn", async () => {
  await assert.rejects(
    requestGroqCompletion({
      model: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: "hi" }],
      env: { GROQ_API_KEY: "test-key" },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: { message: "Request too large for model ... on tokens per minute (TPM): Limit 8000, Requested 15698" } }),
          { status: 413, headers: { "Content-Type": "application/json" } },
        ),
    }),
    (error) => {
      assert.equal(error.code, "REQUEST_TOO_LARGE");
      assert.equal(error.retryable, true);
      return true;
    },
  );
});

test("a model that mangles its tool-call JSON hands the turn on instead of ending it", async () => {
  await assert.rejects(
    requestOpenRouterCompletion({
      model: "some/free",
      messages: [{ role: "user", content: "open the dashboard" }],
      env: { OPENROUTER_API_KEY: "test-key" },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [{ id: "c1", function: { name: "browser_open", arguments: '{"url":' } }],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    }),
    (error) => {
      assert.equal(error.code, "INVALID_TOOL_ARGUMENTS");
      assert.equal(error.retryable, true, "a broken call is this model's fault, so the next one gets a try");
      return true;
    },
  );
});

test("a delisted model is skipped rather than going silent", async () => {
  await assert.rejects(
    requestOpenRouterCompletion({
      model: "retired/slug:free",
      messages: [{ role: "user", content: "hi" }],
      env: { OPENROUTER_API_KEY: "test-key" },
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: "No such model" } }), { status: 404 }),
    }),
    (error) => {
      assert.equal(error.code, "HTTP_404");
      assert.equal(error.retryable, true);
      return true;
    },
  );
});

test("a groq model over its limit hands the turn to the next route", async () => {
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b,backup/model" },
    groqCompletion: async () => {
      throw new ProviderRequestError("Groq returned HTTP 413", { code: "REQUEST_TOO_LARGE", status: 413, retryable: true });
    },
    requestCompletion: async (request) => ({ text: "Answered the backup way.", toolCalls: [], model: request.model, usage: null }),
  });
  const answer = await provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] });
  assert.equal(answer.text, "Answered the backup way.");
});

test("a groq route drops only the oldest history so the request fits its ceiling", async () => {
  let seen = null;
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b" },
    groqCompletion: async (request) => {
      seen = request;
      return { text: "Fits now.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const big = "his long history paragraph ".repeat(300); // ~2.1k tokens each
  const messages = [
    { role: "system", content: "Her rules stay." },
    ...Array.from({ length: 6 }, () => ({ role: "user", content: big })),
    { role: "user", content: "The newest message." },
  ];
  const answer = await provider.generate({ task: "chat", messages, tools: [] });
  assert.equal(answer.text, "Fits now.");
  assert.equal(seen.messages[0].content, "Her rules stay.");
  assert.equal(seen.messages.at(-1).content, "The newest message.");
  assert.ok(seen.messages.length < messages.length, "old history should be dropped");
  const tokens = seen.messages.reduce((total, message) => total + Math.ceil(message.content.length / 4), 0);
  assert.ok(tokens <= 7200, `request was ${tokens} tokens`);
});

test("a request that is still too big after trimming fits by cutting the tool result, not his words", async () => {
  let seen = null;
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b" },
    groqCompletion: async (request) => {
      seen = request;
      return { text: "Fits now.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const hugeResult = "search result paragraph ".repeat(1500); // ~7.5k tokens on its own
  const call = { id: "call_1", type: "function", function: { name: "web_search", arguments: "{}" } };
  const messages = [
    { role: "system", content: "Her rules stay." },
    { role: "user", content: "search for me" },
    { role: "assistant", content: null, tool_calls: [call] },
    { role: "tool", tool_call_id: "call_1", content: hugeResult },
  ];
  await provider.generate({ task: "chat", messages, tools: [] });
  assert.equal(seen.messages[0].content, "Her rules stay.");
  assert.equal(seen.messages[1].content, "search for me");
  const result = seen.messages.find((message) => message.role === "tool");
  assert.match(result.content, /\[trimmed\]$/);
  const tokens = seen.messages.reduce((total, message) => total + Math.ceil(String(message.content).length / 4), 0);
  assert.ok(tokens <= 7200, `request was ${tokens} tokens`);
});

test("a groq trim never leaves a tool result without the call that asked for it", async () => {
  let seen = null;
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b" },
    groqCompletion: async (request) => {
      seen = request;
      return { text: "Fits now.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const big = "his long history paragraph ".repeat(300);
  const call = { id: "call_1", type: "function", function: { name: "generate_image", arguments: "{}" } };
  const messages = [
    { role: "system", content: "Her rules stay." },
    { role: "user", content: big },
    { role: "assistant", content: null, tool_calls: [call] },
    { role: "tool", tool_call_id: "call_1", content: big },
    ...Array.from({ length: 4 }, () => ({ role: "user", content: big })),
    { role: "user", content: "The newest message." },
  ];
  await provider.generate({ task: "chat", messages, tools: [] });
  // Groq answers 400 to an orphaned tool result, which ends her whole turn.
  assert.notEqual(seen.messages[1]?.role, "tool");
  const toolIds = new Set(
    seen.messages.flatMap((message) => (message.tool_calls || []).map((entry) => entry.id)),
  );
  for (const message of seen.messages.filter((entry) => entry.role === "tool"))
    assert.ok(toolIds.has(message.tool_call_id), "a tool result must keep its assistant call");
  assert.equal(seen.messages.at(-1).content, "The newest message.");
});

test("a groq route that cannot fit its ceiling is skipped, not counted as a failure", async () => {
  let groqCalls = 0;
  const db = openSpectraDb(":memory:");
  const provider = createProvider({
    db,
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b,backup/model" },
    groqCompletion: async () => {
      groqCalls += 1;
      assert.fail("an over-limit groq route must not be sent at all");
    },
    requestCompletion: async (request) => ({ text: "The backup answered.", toolCalls: [], model: request.model, usage: null }),
  });
  const huge = "his very long history paragraph ".repeat(20_000);
  const answer = await provider.generate({
    task: "chat",
    messages: [
      { role: "system", content: "Her rules." },
      { role: "user", content: huge },
    ],
  });
  assert.equal(answer.text, "The backup answered.");
  assert.equal(groqCalls, 0);
  const errors = db.prepare("SELECT detail FROM audit_log WHERE event = 'provider_call_error'").all();
  assert.equal(errors.length, 0, "a size skip is not a provider error");
  const skips = db.prepare("SELECT detail FROM audit_log WHERE event = 'provider_route_skipped'").all();
  assert.equal(skips.length, 1);
  assert.equal(JSON.parse(skips[0].detail).code, "REQUEST_TOO_LARGE");
  db.close();
});

test("when every route is over the ceiling the owner is told it was size, not health", async () => {
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b" },
    groqCompletion: async () => assert.fail("nothing should be sent"),
  });
  const huge = "his very long history paragraph ".repeat(20_000);
  await assert.rejects(
    provider.generate({
      task: "chat",
      messages: [
        { role: "system", content: "Her rules." },
        { role: "user", content: huge },
      ],
    }),
    (error) => {
      assert.equal(error.code, "REQUEST_TOO_LARGE");
      return true;
    },
  );
});

test("a Groq route whose tools alone exceed its ceiling gives up instead of freezing the bot", async () => {
  // A synchronous loop cannot be timed out from inside this process, so it runs in a child
  // with a deadline: before the fix the child never finished and was killed.
  const { spawnSync } = await import("node:child_process");
  const code = `
    import { fitMessages } from "./lib/spectra/providers/index.js";
    const tools = Array.from({ length: 120 }, (_, i) => ({ type: "function", function: { name: "tool_" + i, description: "x".repeat(400), parameters: { type: "object", properties: {} } } }));
    const messages = [
      { role: "system", content: "rules" },
      { role: "user", content: "goal" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "fetch_url", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: JSON.stringify({ ok: true, text: "page ".repeat(1200) }) },
    ];
    console.log(JSON.stringify(fitMessages(messages, tools, 2200, 7200)));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: process.cwd(), timeout: 15_000, encoding: "utf8" });
  assert.equal(run.error?.code, undefined, "the fitting loop never finished (the bot would freeze)");
  assert.equal(run.status, 0, run.stderr);
  // Over the ceiling even with everything cut away: the route is skipped, not retried forever.
  assert.equal(run.stdout.trim(), "null");
});

test("a route that names freemodel goes to freemodel, with the prefix removed from the model name", async () => {
  const asked = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "freemodel:gpt-6-luna" },
    requestCompletion: async () => assert.fail("OpenRouter must not be used for a freemodel route"),
    freemodelCompletion: async (request) => {
      asked.push(request.model);
      return { text: "Gateway answer.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const answer = await provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] });
  assert.equal(answer.text, "Gateway answer.");
  assert.deepEqual(asked, ["gpt-6-luna"]);
});

test("freemodel is called at its OpenAI-compatible endpoint with the configured key", async () => {
  let seen = null;
  const result = await requestFreemodelCompletion({
    model: "gpt-6-luna",
    messages: [{ role: "user", content: "hello" }],
    env: { FREEMODEL_API_KEY: "fm_test", FREEMODEL_BASE_URL: "https://freemodel.test/v1/" },
    fetchImpl: async (url, init) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) };
      return new Response(
        JSON.stringify({
          model: "gpt-6-luna",
          choices: [{ message: { role: "assistant", content: "Hi there." } }],
          usage: { total_tokens: 4 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  assert.equal(seen.url, "https://freemodel.test/v1/chat/completions");
  assert.equal(seen.headers.Authorization, "Bearer fm_test");
  assert.equal(seen.body.model, "gpt-6-luna");
  assert.equal(result.text, "Hi there.");
});
