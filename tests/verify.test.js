import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { verifyGroundedAnswer } from "../lib/spectra/verify.js";

const GROUNDED = {
  checked: true,
  query: "bitcoin price",
  results: [
    {
      title: "Bitcoin today",
      url: "https://example.com/btc",
      date: "2026-11-24",
      snippet: "Bitcoin is 91,240 dollars today.",
    },
  ],
  pages: [],
};

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-verify-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withEnv(values, run) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("the verifier checks a draft against retrieved text and records counts only", async () => {
  await withEnv({ SPECTRA_ROUTE_VERIFY: "groq:judge", SPECTRA_VERIFY_MAX_TOKENS: "123" }, async () => {
    await withDb(async (db) => {
      const requests = [];
      const provider = {
        async generate(request) {
          requests.push(request);
          return {
            text: JSON.stringify({ supported: false, caveat: "The 91,240 price is not in the source." }),
            toolCalls: [],
            model: "groq:judge",
            usage: { prompt_tokens: 20, completion_tokens: 8 },
          };
        },
      };
      const result = await verifyGroundedAnswer({
        db,
        provider,
        now: () => 1_800_000_000_000,
        question: "what is the bitcoin price",
        answer: "Bitcoin is 91,240 dollars.",
        grounded: GROUNDED,
      });
      assert.equal(result.checked, true);
      assert.equal(result.supported, false);
      assert.match(result.caveat, /91,240/);
      assert.equal(requests[0].task, "verify");
      assert.equal(requests[0].maxTokens, 123);
      const prompt = requests[0].messages.map((message) => message.content).join("\n");
      assert.match(prompt, /<untrusted>[\s\S]*91,240[\s\S]*<\/untrusted>/);
      assert.match(prompt, /Draft answer:/);
      const detail = db.prepare("SELECT detail FROM audit_log WHERE event = 'freshness_verify'").get().detail;
      assert.match(detail, /"verdict":"unsupported"/);
      assert.doesNotMatch(detail, /91,240|bitcoin price/);
    });
  });
});

test("invalid verifier output and missing routes never change the answer", async () => {
  await withEnv({ SPECTRA_ROUTE_VERIFY: "groq:judge" }, async () => {
    await withDb(async (db) => {
      const invalid = await verifyGroundedAnswer({
        db,
        provider: { generate: async () => ({ text: "not json", toolCalls: [], model: "x" }) },
        question: "q",
        answer: "a",
        grounded: GROUNDED,
      });
      assert.equal(invalid.checked, false);
      assert.equal(invalid.reason, "invalid_output");
    });
  });

  await withEnv({ SPECTRA_ROUTE_VERIFY: undefined }, async () => {
    await withDb(async (db) => {
      let calls = 0;
      const disabled = await verifyGroundedAnswer({
        db,
        provider: {
          generate: async () => {
            calls += 1;
            return { text: "{}", toolCalls: [], model: "x" };
          },
        },
        question: "q",
        answer: "a",
        grounded: GROUNDED,
      });
      assert.equal(disabled.checked, false);
      assert.equal(calls, 0);
    });
  });
});

test("a verifier failure leaves the original answer intact", async () => {
  await withEnv({ SPECTRA_ROUTE_VERIFY: "groq:judge" }, async () => {
    await withDb(async (db) => {
      const web = {
        calls: 0,
        toolDefinitions: [],
        handles: (name) => name === "web_search",
        async execute() {
          this.calls += 1;
          return { ok: true, query: "bitcoin", results: GROUNDED.results, text: "fixture" };
        },
      };
      const provider = {
        calls: 0,
        async generate(request) {
          this.calls += 1;
          if (request.task === "verify") throw new Error("judge down");
          return { text: "Bitcoin is 91,240 dollars.", toolCalls: [], model: "chat", usage: null };
        },
      };
      const result = await chat({ text: "what is the price of bitcoin now", db, provider, web, now: () => 1_800_000_000_000 });
      assert.equal(result.text, "Bitcoin is 91,240 dollars.");
      assert.equal(provider.calls, 2);
    });
  });
});

test("an unsupported verified claim is marked in the final reply", async () => {
  await withEnv({ SPECTRA_ROUTE_VERIFY: "groq:judge" }, async () => {
    await withDb(async (db) => {
      const web = {
        calls: 0,
        toolDefinitions: [],
        handles: (name) => name === "web_search",
        async execute() {
          this.calls += 1;
          return { ok: true, query: "bitcoin", results: GROUNDED.results, text: "fixture" };
        },
      };
      const provider = {
        async generate(request) {
          if (request.task === "verify")
            return {
              text: JSON.stringify({ supported: false, caveat: "That price was not in the source." }),
              toolCalls: [],
              model: "judge",
              usage: null,
            };
          return { text: "Bitcoin is 95,000 dollars.", toolCalls: [], model: "chat", usage: null };
        },
      };
      const result = await chat({ text: "what is the price of bitcoin now", db, provider, web, now: () => 1_800_000_000_000 });
      assert.match(result.text, /^Bitcoin is 95,000 dollars\./);
      assert.match(result.text, /That price was not in the source\./);
    });
  });
});
