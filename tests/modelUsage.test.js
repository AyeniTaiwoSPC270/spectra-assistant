import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { formatModelUsage, modelUsageReport, recordModelCall, splitRoute } from "../lib/spectra/modelUsage.js";
import { createProvider } from "../lib/spectra/providers/index.js";
import { describeReplyFailure } from "../lib/spectra/replyError.js";
import { withAppApi } from "./helpers/appApi.js";

const NOON = Date.UTC(2026, 11, 10, 12);
const open = () => openSpectraDb(path.join(mkdtempSync(path.join(os.tmpdir(), "spectra-modelusage-")), "spectra.db"));

test("a route is split into provider and model, and an unprefixed one is OpenRouter", () => {
  assert.deepEqual(splitRoute("groq:openai/gpt-oss-120b"), { provider: "groq", model: "openai/gpt-oss-120b" });
  assert.deepEqual(splitRoute("freemodel:gpt-6-luna"), { provider: "freemodel", model: "gpt-6-luna" });
  assert.deepEqual(splitRoute("anthropic:claude-haiku-4-5"), { provider: "anthropic", model: "claude-haiku-4-5" });
  assert.deepEqual(splitRoute("deepseek/deepseek-chat"), { provider: "openrouter", model: "deepseek/deepseek-chat" });
});

test("tokens and the provider's own cost add up per model, and a failed call counts as failed", () => {
  const db = open();
  const result = { usage: { prompt_tokens: 1000, completion_tokens: 200 }, costUsd: 0.002 };
  recordModelCall(db, { route: "deepseek/deepseek-chat", result, now: NOON, env: {} });
  recordModelCall(db, { route: "deepseek/deepseek-chat", result, now: NOON, env: {} });
  recordModelCall(db, { route: "deepseek/deepseek-chat", ok: false, now: NOON, env: {} });
  const report = modelUsageReport(db, { days: 7, now: NOON });
  assert.equal(report.items.length, 1);
  const [row] = report.items;
  assert.deepEqual([row.provider, row.model, row.calls, row.failed, row.tokensIn, row.tokensOut], ["openrouter", "deepseek/deepseek-chat", 2, 1, 2000, 400]);
  assert.ok(Math.abs(row.costUsd - 0.004) < 1e-9);
  assert.equal(row.spendKnown, true);
});

test("a model with no reported cost is priced from SPECTRA_MODEL_PRICES, and an unpriced one is a lower bound", () => {
  const db = open();
  const env = { SPECTRA_MODEL_PRICES: JSON.stringify({ "claude-haiku": { in: 1, out: 5 } }) };
  const usage = { prompt_tokens: 1_000_000, completion_tokens: 100_000 };
  recordModelCall(db, { route: "anthropic:claude-haiku-4-5", result: { usage }, now: NOON, env });
  recordModelCall(db, { route: "freemodel:gpt-6-luna", result: { usage }, now: NOON, env });
  const items = Object.fromEntries(modelUsageReport(db, { now: NOON }).items.map((row) => [row.model, row]));
  assert.ok(Math.abs(items["claude-haiku-4-5"].costUsd - 1.5) < 1e-9);
  assert.equal(items["claude-haiku-4-5"].spendKnown, true);
  assert.equal(items["gpt-6-luna"].costUsd, 0);
  assert.equal(items["gpt-6-luna"].spendKnown, false);
  const text = formatModelUsage(modelUsageReport(db, { now: NOON }));
  assert.match(text, /freemodel gpt-6-luna: 1\.00M in, 100\.0k out, at least \$0\.0000/);
  assert.match(text, /Total, last 30 days: 2\.00M in, 200\.0k out, at least \$1\.5000/);
});

test("days outside the window are left out", () => {
  const db = open();
  const result = { usage: { prompt_tokens: 10, completion_tokens: 5 }, costUsd: 0 };
  recordModelCall(db, { route: "m", result, now: NOON - 10 * 86_400_000, env: {} });
  recordModelCall(db, { route: "m", result, now: NOON, env: {} });
  assert.equal(modelUsageReport(db, { days: 3, now: NOON }).total.calls, 1);
  assert.equal(modelUsageReport(db, { days: 30, now: NOON }).total.calls, 2);
});

test("counting never breaks a reply: no database, or a broken one, is silent", () => {
  assert.doesNotThrow(() => recordModelCall(null, { route: "m" }));
  const db = open();
  db.exec("DROP TABLE model_usage");
  assert.doesNotThrow(() => recordModelCall(db, { route: "m", now: NOON }));
});

test("every call the provider makes is counted, the failed attempt and the one that answered", async () => {
  const db = open();
  let calls = 0;
  const provider = createProvider({
    db,
    now: () => NOON,
    env: { SPECTRA_ROUTE_CHAT: "groq:first,freemodel:second" },
    groqCompletion: async () => {
      calls += 1;
      const error = new Error("rate");
      error.code = "HTTP_429";
      error.retryable = true;
      throw error;
    },
    freemodelCompletion: async () => ({ text: "hi", toolCalls: [], model: "second", usage: { prompt_tokens: 40, completion_tokens: 8 } }),
  });
  const answer = await provider.generate({ task: "chat", messages: [{ role: "user", content: "hello" }] });
  assert.equal(answer.text, "hi");
  const byModel = Object.fromEntries(modelUsageReport(db, { now: NOON }).items.map((row) => [row.model, row]));
  assert.equal(byModel.first.failed, calls);
  assert.equal(byModel.second.calls, 1);
  assert.equal(byModel.second.tokensIn, 40);
  assert.equal(byModel.second.tokensOut, 8);
});

test("the app can read usage per model, numbers only", async () => {
  await withAppApi(async ({ db, get }) => {
    recordModelCall(db, { route: "groq:m", result: { usage: { prompt_tokens: 5, completion_tokens: 2 }, costUsd: 0.001 }, now: Date.now(), env: {} });
    const res = await get("/api/app/model-usage?days=7");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.days, 7);
    assert.deepEqual(body.items.map((row) => [row.provider, row.model, row.tokensIn, row.tokensOut]), [["groq", "m", 5, 2]]);
    assert.equal(body.total.calls, 1);
  });
});

test("a cancelled run settles its leftover steps, a failed one keeps them for a retry, and nothing else is touched", () => {
  const db = open();
  const run = (state) =>
    db
      .prepare("INSERT INTO runs (goal, state, budget_json, created_at, updated_at) VALUES ('g', ?, '{}', 1, 1)")
      .run(state).lastInsertRowid;
  const step = (runId, seq, status) =>
    db.prepare("INSERT INTO run_steps (run_id, seq, title, instruction, status) VALUES (?, ?, 't', 'i', ?)").run(runId, seq, status);
  const ending = run("running");
  const going = run("running");
  step(ending, 1, "done");
  step(ending, 2, "active");
  step(ending, 3, "pending");
  step(going, 1, "pending");
  const failing = run("running");
  step(failing, 1, "active");
  step(failing, 2, "pending");
  db.prepare("UPDATE runs SET state = 'cancelled' WHERE id = ?").run(ending);
  db.prepare("UPDATE runs SET state = 'failed' WHERE id = ?").run(failing);
  const states = (id) => db.prepare("SELECT status FROM run_steps WHERE run_id = ? ORDER BY seq").all(id).map((row) => row.status);
  assert.deepEqual(states(ending), ["done", "skipped", "skipped"]);
  assert.deepEqual(states(failing), ["active", "pending"]);
  assert.deepEqual(states(going), ["pending"]);
});

test("the usage tool and the /usage command both list each model's tokens and spend", async () => {
  const { handleDirectCommand } = await import("../lib/spectra/commands.js");
  const { executeAction } = await import("../lib/spectra/actions.js");
  const db = open();
  recordModelCall(db, { route: "anthropic:claude-haiku-5-5", result: { usage: { prompt_tokens: 2000, completion_tokens: 500 }, costUsd: 0.004 }, now: Date.now(), env: {} });
  const reply = await handleDirectCommand({ command: "usage", args: ["7"], db, now: Date.now(), timezone: "Africa/Lagos", transport: "whatsapp" });
  assert.match(String(reply), /anthropic claude-haiku-5-5: 2\.0k in, 500 out, \$0\.0040/);
  assert.match(String(reply), /Total, last 7 days/);
  // The tool the model calls when he asks in plain words says the same.
  const result = executeAction({ db, name: "usage_status", args: {}, now: Date.now(), timezone: "Africa/Lagos" });
  assert.match(result.text, /anthropic claude-haiku-5-5: 2\.0k in, 500 out/);
});

test("an out-of-credit route is named plainly, not as a generic failure", () => {
  assert.match(describeReplyFailure({ code: "HTTP_402" }), /out of credit/);
  assert.match(describeReplyFailure({ status: 402 }), /\/usage/);
});

test("she can say how many memories she has, of which kind, and when she last saved one", async () => {
  const { executeAction } = await import("../lib/spectra/actions.js");
  const db = open();
  const add = db.prepare("INSERT INTO memories(content, kind, created_at, updated_at) VALUES (?, ?, ?, ?)");
  add.run("He studies mining engineering.", "fact", NOON - 86_400_000, NOON - 86_400_000);
  add.run("He is called Specstar.", "profile", NOON - 3_600_000, NOON - 3_600_000);
  add.run("He likes jollof rice.", "fact", NOON, NOON);
  const stats = executeAction({ db, name: "memory_stats", args: {}, now: NOON, timezone: "Africa/Lagos" });
  assert.equal(stats.total, 3);
  assert.deepEqual(stats.byKind, { fact: 2, profile: 1 });
  assert.match(stats.lastSaved, /10 Dec 2026/);
  assert.equal(stats.memories, undefined);
  const newest = executeAction({ db, name: "memory_stats", args: { list: 2 }, now: NOON, timezone: "Africa/Lagos" });
  assert.deepEqual(newest.memories.map((memory) => memory.content), ["He likes jollof rice.", "He is called Specstar."]);
  const found = executeAction({ db, name: "memory_stats", args: { query: "mining" }, now: NOON, timezone: "Africa/Lagos" });
  assert.equal(found.memories.length, 1);
});
