import test from "node:test";
import assert from "node:assert/strict";
import { createReranker } from "../lib/spectra/rerank.js";

function candidates(count = 20) {
  return Array.from({ length: count }, (_, index) => ({ id: index + 1, content: `memory ${index + 1}` }));
}

test("no configuration means no reranker and the hybrid order is untouched", () => {
  assert.equal(createReranker({ env: {} }), null);
  assert.equal(createReranker({ env: { SPECTRA_RERANK: "off", SPECTRA_RERANK_URL: "https://x", SPECTRA_RERANK_KEY: "k" } }), null);
});

test("fewer than fifteen candidates are returned without a call", async () => {
  let called = 0;
  const reranker = createReranker({
    env: { SPECTRA_RERANK_URL: "https://rerank.test", SPECTRA_RERANK_KEY: "key" },
    fetchImpl: async () => {
      called += 1;
      throw new Error("should not be called");
    },
  });
  const input = candidates(10);
  assert.deepEqual(await reranker.rerank("query", input), input);
  assert.equal(called, 0);
});

test("a hosted rerank reorders by score, caches briefly, and fails open", async () => {
  let calls = 0;
  let fail = false;
  const reranker = createReranker({
    env: { SPECTRA_RERANK_URL: "https://rerank.test", SPECTRA_RERANK_KEY: "key", SPECTRA_RERANK_TIMEOUT_MS: "200" },
    now: () => 1_000,
    fetchImpl: async (_url, options) => {
      calls += 1;
      const body = JSON.parse(options.body);
      assert.equal(body.documents.length, 20);
      if (fail) return { ok: false, status: 500 };
      return {
        ok: true,
        async json() {
          return { results: [{ index: 5, relevance_score: 0.9 }, { index: 2, relevance_score: 0.8 }] };
        },
      };
    },
  });
  const input = candidates(20);
  const ranked = await reranker.rerank("query", input);
  assert.equal(ranked[0].id, 6);
  assert.equal(ranked[1].id, 3);
  assert.equal(ranked.length, 20, "no candidate is dropped");
  await reranker.rerank("query", input);
  assert.equal(calls, 1, "identical query and candidates are cached");

  fail = true;
  const other = await reranker.rerank("different query", input);
  assert.deepEqual(other, input, "a failed rerank returns the original order");
});

test("the LLM fallback parses an index order and a malformed answer keeps the original order", async () => {
  const answers = ['[4, 1, 0]', "not json"];
  const calls = [];
  const reranker = createReranker({
    env: { SPECTRA_ROUTE_RERANK: "cheap/model" },
    provider: {
      async generate(request) {
        calls.push(request);
        return { text: answers.shift() };
      },
    },
  });
  const input = candidates(20);
  const ranked = await reranker.rerank("first", input);
  assert.deepEqual(ranked.slice(0, 3).map((item) => item.id), [5, 2, 1]);
  const unchanged = await reranker.rerank("second", input);
  assert.deepEqual(unchanged, input);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].task, "rerank");
});

test("a refused rerank is tried once more, and a second refusal still fails open", async () => {
  let calls = 0;
  const reranker = createReranker({
    env: { SPECTRA_RERANK_URL: "https://rerank.test", SPECTRA_RERANK_KEY: "key", SPECTRA_RERANK_TIMEOUT_MS: "200" },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 429 };
      return { ok: true, async json() { return { results: [{ index: 4, relevance_score: 1 }] }; } };
    },
  });
  const ranked = await reranker.rerank("one", candidates(20));
  assert.equal(ranked[0].id, 5, "the second try was used");
  assert.equal(calls, 2);

  calls = 100;
  const refused = createReranker({
    env: { SPECTRA_RERANK_URL: "https://rerank.test", SPECTRA_RERANK_KEY: "key", SPECTRA_RERANK_TIMEOUT_MS: "200" },
    fetchImpl: async () => {
      calls += 1;
      return { ok: false, status: 503 };
    },
  });
  const input = candidates(20);
  assert.deepEqual(await refused.rerank("two", input), input);
  assert.equal(calls, 102, "one retry, not a loop");
});
