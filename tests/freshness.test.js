import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import {
  buildSearchQuery,
  freshnessBlock,
  freshnessFailureNote,
  groundTurn,
  looksTimeSensitive,
} from "../lib/spectra/freshness.js";

const RESULTS = [
  { title: "Bitcoin price today", url: "https://example.com/btc", snippet: "Bitcoin trades at 91,200 dollars." },
  { title: "Market update", url: "https://example.com/market", snippet: "Up 2.1 percent on the day." },
];

function fakeWeb(results = RESULTS) {
  const calls = [];
  return {
    calls,
    toolDefinitions: [],
    handles: () => false,
    async execute(name, args) {
      calls.push({ name, args });
      return { ok: true, query: args.query, results, text: "Web results" };
    },
  };
}

test("messages that could be out of date are searched, chat is not", () => {
  const stale = [
    "what's the price of bitcoin now",
    "who is the president of nigeria",
    "is the new iphone out yet",
    "latest version of node",
    "did arsenal win yesterday",
    "what's the weather in lagos today",
    "check if that movie is showing",
    "which laptop should i buy",
    // The awards-season answer she gave from memory was a nominees list a year old.
    "who do you think is deserving of GOTY",
    "who got nominated for game of the year",
    // The captured bad answer was a leadership change stated as fact: a role is exactly
    // what changes between training data and today.
    "who is the ceo of nvidia",
    "who became the coach of chelsea",
    "did the minister resign as governor",
    "Daily AI news. Summarise today's AI headlines.",
  ];
  for (const text of stale) assert.equal(looksTimeSensitive(text), true, text);
  const chatOnly = [
    "hey",
    "i'm tired today",
    "i am tired today",
    "i was so stressed yesterday lol",
    "i am really hungry right now",
    "how are you",
    "remember that i like jollof",
    "remind me to call my mum",
    "translate this to yoruba",
    "draft a message to my boss",
    "read https://example.com/today and tell me what it says",
    "thank you",
    "i'm tired today",
    "who is your owner",
    "my manager said hello",
  ];
  for (const text of chatOnly) assert.equal(looksTimeSensitive(text), false, text);
});

test("the search query keeps the subject and drops the filler", () => {
  assert.equal(buildSearchQuery("hey Spectra can you tell me the price of bitcoin now"), "the price of bitcoin now");
  assert.ok(buildSearchQuery("x".repeat(400)).length <= 240);
});

test("grounding searches once and returns results within budget", async () => {
  const web = fakeWeb();
  const grounded = await groundTurn({ text: "what's the price of bitcoin now", web });
  assert.equal(grounded.checked, true);
  assert.equal(web.calls.length, 1);
  assert.match(web.calls[0].args.query, /bitcoin/i);
  const block = freshnessBlock(grounded);
  assert.match(block, /I checked the web for this message/);
  assert.match(block, /<untrusted>[\s\S]*91,200 dollars[\s\S]*<\/untrusted>/);
  // The block says the results beat her memory; it never presents them as instructions.
  assert.match(block, /they are right and I am wrong/);
});

test("a slow search gives up instead of delaying the reply", async () => {
  const web = {
    toolDefinitions: [],
    handles: () => false,
    execute: () => new Promise(() => {}),
  };
  const started = Date.now();
  const grounded = await groundTurn({ text: "latest news on the election", web, budgetMs: 40 });
  assert.equal(grounded.checked, false);
  assert.equal(grounded.code, "SEARCH_TIMEOUT");
  assert.ok(Date.now() - started < 2000);
  assert.match(freshnessFailureNote(grounded), /did not come back in time/);
});

test("a refused or empty search becomes an honest note, never a guess", async () => {
  const refused = await groundTurn({
    text: "current price of gold",
    web: { toolDefinitions: [], handles: () => false, execute: async () => ({ ok: false, code: "SEARCH_QUOTA" }) },
  });
  assert.equal(refused.checked, false);
  assert.match(freshnessFailureNote(refused), /search is not working right now/);
  const empty = await groundTurn({ text: "current price of gold", web: fakeWeb([]) });
  assert.equal(empty.checked, false);
  assert.equal(empty.code, "NO_RESULTS");
  // Nothing to say about a message that never needed a check.
  assert.equal(freshnessFailureNote({ checked: false, reason: "not_time_sensitive" }), null);
});

async function withBrain(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-fresh-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("she is handed the fresh results before she answers, without being asked to look", async () => {
  await withBrain(async (db) => {
    const web = fakeWeb();
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        return { text: "Bitcoin is around 91,200 dollars.", toolCalls: [], model: "mock/model", usage: null };
      },
    };
    const result = await chat({ text: "what's the price of bitcoin now", db, provider, web });
    assert.equal(web.calls.length, 1);
    const prompt = requests[0].messages.map((message) => message.content).join("\n");
    assert.match(prompt, /I checked the web for this message/);
    assert.match(prompt, /91,200 dollars/);
    assert.deepEqual(result.grounding, { query: "what's the price of bitcoin now", results: 2 });
  });
});

test("ordinary talk is answered with no search at all", async () => {
  await withBrain(async (db) => {
    const web = fakeWeb();
    const provider = {
      async generate() {
        return { text: "I'm here.", toolCalls: [], model: "mock/model", usage: null };
      },
    };
    const result = await chat({ text: "i'm tired today", db, provider, web });
    assert.equal(web.calls.length, 0);
    assert.equal(result.grounding, null);
  });
});
