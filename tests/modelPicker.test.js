import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { modelRequestLog, parseResetDuration, providerUsageReport, recordModelCall, recordProviderLimits } from "../lib/spectra/modelUsage.js";
import { createProvider, listChatModels } from "../lib/spectra/providers/index.js";
import { withModelPin } from "../lib/spectra/modelPin.js";
import { createEmbedder } from "../lib/spectra/embeddings.js";

const NOON = Date.UTC(2026, 11, 13, 12);
const open = () => openSpectraDb(path.join(mkdtempSync(path.join(os.tmpdir(), "spectra-picker-")), "spectra.db"));
const headers = (map) => ({ get: (name) => map[name] ?? null });

test("every call is logged with what it was for, and the log can be read per model", () => {
  const db = open();
  recordModelCall(db, { route: "groq:openai/gpt-oss-120b", result: { usage: { prompt_tokens: 10, completion_tokens: 5 }, costUsd: 0 }, now: NOON, env: {}, purpose: "chat" });
  recordModelCall(db, { route: "groq:openai/gpt-oss-120b", ok: false, now: NOON + 1, env: {}, purpose: "router" });
  const log = modelRequestLog(db, { provider: "groq", model: "openai/gpt-oss-120b" });
  assert.deepEqual(log.map((r) => [r.purpose, r.ok, r.tokensIn]), [["router", false, 0], ["chat", true, 10]]);
});

test("an embedding request is counted under its own provider and purpose", async () => {
  const db = open();
  const embedder = createEmbedder({
    env: { SPECTRA_EMBED_MODEL: "text-embed-x", OPENROUTER_API_KEY: "k" },
    db,
    fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ embedding: [0.1, 0.2] }], usage: { prompt_tokens: 7, cost: 0 } }) }),
  });
  await embedder.embed(["hello"]);
  const [row] = modelRequestLog(db, { provider: "openrouter", model: "text-embed-x" });
  assert.equal(row.purpose, "embed");
  assert.equal(row.tokensIn, 7);
});

test("reset durations from provider headers are read", () => {
  assert.equal(parseResetDuration("2m59.5s"), 179_500);
  assert.equal(parseResetDuration("1h2m3s"), 3_723_000);
  assert.equal(parseResetDuration("250ms"), 250);
  assert.equal(parseResetDuration("soon"), null);
});

test("a provider's reported quota becomes a percentage with a reset time, and a spent window is dropped", () => {
  const db = open();
  recordModelCall(db, { route: "groq:openai/gpt-oss-120b", result: { usage: { prompt_tokens: 1, completion_tokens: 1 } }, now: NOON, env: {} });
  recordProviderLimits(
    db,
    "groq",
    headers({ "x-ratelimit-limit-requests": "1000", "x-ratelimit-remaining-requests": "750", "x-ratelimit-reset-requests": "10m" }),
    NOON,
  );
  const live = providerUsageReport(db, { days: 7, now: NOON + 1000 }).providers[0];
  assert.equal(live.quota.percent, 25);
  assert.equal(live.quota.resetsAt, NOON + 600_000);
  const over = providerUsageReport(db, { days: 7, now: NOON + 700_000 }).providers[0];
  assert.equal(over.quota, null);
});

test("a provider that reports no quota gets none", () => {
  const db = open();
  recordModelCall(db, { route: "deepseek/x", result: { usage: { prompt_tokens: 1, completion_tokens: 1 } }, now: NOON, env: {} });
  recordProviderLimits(db, "openrouter", headers({}), NOON);
  assert.equal(providerUsageReport(db, { days: 7, now: NOON }).providers[0].quota, null);
});

test("the picker lists the chat chain and marks which models take a thinking level", () => {
  const env = { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b,deepseek/deepseek-chat:free" };
  const db = open();
  const items = listChatModels(db, env);
  assert.deepEqual(items.map((m) => [m.provider, m.name, m.supportsEffort]), [["groq", "gpt-oss-120b", true], ["openrouter", "deepseek-chat", false]]);
});

test("a pinned model is tried first, with its thinking level, and the others stay behind it", async () => {
  const env = { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b,deepseek/deepseek-chat" };
  const asked = [];
  const provider = createProvider({
    db: open(),
    env,
    requestCompletion: async (args) => (asked.push(["or", args.model]), { text: "ok", toolCalls: [], usage: null }),
    groqCompletion: async (args) => (asked.push(["groq", args.model, args.effort]), { text: "ok", toolCalls: [], usage: null }),
  });
  await withModelPin({ model: "deepseek/deepseek-chat" }, () => provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] }));
  assert.deepEqual(asked, [["or", "deepseek/deepseek-chat"]]);
  asked.length = 0;
  await withModelPin({ model: "groq:openai/gpt-oss-120b", effort: "high" }, () => provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] }));
  assert.deepEqual(asked, [["groq", "openai/gpt-oss-120b", "high"]]);
  asked.length = 0;
  await provider.generate({ task: "chat", messages: [{ role: "user", content: "hi" }] });
  assert.equal(asked[0][0], "groq");
});

import { withAppApi } from "./helpers/appApi.js";

test("the app lists the chat models, passes a valid pick to the chat, and refuses a model that is not hers", async () => {
  const sent = [];
  const runtime = { appChat: { send: async (id, text, pin) => (sent.push({ id, text, pin }), { ok: true, messageId: 1 }) } };
  const env = { SPECTRA_ROUTE_CHAT: "groq:openai/gpt-oss-120b,deepseek/deepseek-chat" };
  await withAppApi(
    async ({ get, post }) => {
      const models = await (await get("/api/app/models")).json();
      assert.deepEqual(models.items.map((m) => m.route), ["groq:openai/gpt-oss-120b", "deepseek/deepseek-chat"]);

      const ok = await post("/api/app/channels/general/messages", { text: "hi", model: "groq:openai/gpt-oss-120b", effort: "high" });
      assert.equal(ok.status, 202);
      assert.deepEqual(sent.at(-1).pin, { model: "groq:openai/gpt-oss-120b", effort: "high" });

      // A model with no thinking level drops the level instead of sending it.
      await post("/api/app/channels/general/messages", { text: "hi", model: "deepseek/deepseek-chat", effort: "high" });
      assert.deepEqual(sent.at(-1).pin, { model: "deepseek/deepseek-chat", effort: null });

      // Auto: no pick at all.
      await post("/api/app/channels/general/messages", { text: "hi" });
      assert.equal(sent.at(-1).pin, null);

      const bad = await post("/api/app/channels/general/messages", { text: "hi", model: "evil/model" });
      assert.equal(bad.status, 400);
      assert.equal((await bad.json()).error?.code ?? (await bad.clone().json()).code, "UNKNOWN_MODEL");
    },
    { runtime, env },
  );
});

test("the app reads per-provider usage and one model's requests", async () => {
  await withAppApi(async ({ db, get }) => {
    recordModelCall(db, { route: "groq:m", result: { usage: { prompt_tokens: 5, completion_tokens: 2 } }, now: Date.now(), env: {}, purpose: "rerank" });
    const providers = await (await get("/api/app/model-usage/providers?days=1")).json();
    assert.equal(providers.providers[0].provider, "groq");
    assert.equal(providers.providers[0].quota, null);
    const log = await (await get("/api/app/model-usage/requests?provider=groq&model=m")).json();
    assert.deepEqual(log.items.map((r) => r.purpose), ["rerank"]);
  });
});
