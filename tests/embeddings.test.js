import test from "node:test";
import assert from "node:assert/strict";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { remember, retrieveMemories } from "../lib/spectra/memory.js";
import {
  backfillEmbeddings,
  clearEmbeddingCache,
  cosineSimilarity,
  createEmbedder,
  decodeEmbedding,
  drainEmbeddings,
  embedQuery,
  encodeEmbedding,
  setDefaultEmbedder,
  staleEmbeddingCount,
  writeEmbedding,
} from "../lib/spectra/embeddings.js";

const NOW = 1_800_000_000_000;

function fakeEmbedder(model = "fake-embed-1") {
  return {
    model,
    enabled: true,
    calls: [],
    async embed(texts) {
      this.calls.push(texts);
      return texts.map((text) => {
        const value = String(text).toLowerCase();
        const car = /car|vehicle|automobile|drive|camry/.test(value) ? 1 : 0;
        const food = /food|eat|jollof|rice|restaurant/.test(value) ? 1 : 0;
        return Float32Array.from([car + 0.01, food + 0.01]);
      });
    },
  };
}

test("vectors round-trip through the blob and cosine is sane", () => {
  const vector = Float32Array.from([0.5, 0.5, 0]);
  const decoded = decodeEmbedding(encodeEmbedding(vector), 3);
  assert.deepEqual([...decoded], [0.5, 0.5, 0]);
  assert.equal(decodeEmbedding(encodeEmbedding(vector), 2), null);
  assert.ok(Math.abs(cosineSimilarity(vector, vector) - 1) < 1e-6);
  assert.ok(Math.abs(cosineSimilarity(vector, Float32Array.from([0, 0, 1]))) < 1e-6);
});

test("a memory with no shared word is found through its vector", async () => {
  const db = openSpectraDb(":memory:");
  const embedder = fakeEmbedder();
  setDefaultEmbedder(embedder);
  remember(db, "He drives a Camry to work.", [], NOW);
  remember(db, "He eats jollof on Sundays.", [], NOW - 1000);
  await drainEmbeddings();

  // "car" shares no token with either sentence: only the vector can rank these.
  const results = retrieveMemories(db, "car", {
    queryEmbedding: await embedder.embed(["car"]).then(([v]) => v),
    embedModel: embedder.model,
    now: NOW,
  });
  assert.equal(results[0].content, "He drives a Camry to work.");
  assert.ok(results[0].score > results[1].score);
  setDefaultEmbedder(null);
});

test("without an embedder, retrieval stays keyword-only and drops zero-overlap rows", () => {
  const db = openSpectraDb(":memory:");
  setDefaultEmbedder(null);
  remember(db, "He drives a Camry to work.", [], NOW);
  remember(db, "He eats jollof on Sundays.", [], NOW);

  const keyword = retrieveMemories(db, "jollof", { now: NOW });
  assert.deepEqual(
    keyword.map((row) => row.content),
    ["He eats jollof on Sundays."],
  );
  assert.deepEqual(retrieveMemories(db, "zebra", { now: NOW }), []);
});

test("vectors from a different model are never compared, and backfill replaces them", async () => {
  const db = openSpectraDb(":memory:");
  setDefaultEmbedder(null);
  const row = remember(db, "He drives a Camry to work.", [], NOW);
  // A vector from the old model, with the same dimensions but different meaning.
  writeEmbedding(db, row.id, Float32Array.from([0.01, 1.01]), "old-model");
  assert.equal(staleEmbeddingCount(db, "new-model"), 1);

  const embedder = fakeEmbedder("new-model");
  const before = retrieveMemories(db, "car", {
    queryEmbedding: Float32Array.from([1.01, 0.01]),
    embedModel: "new-model",
    now: NOW,
  });
  assert.deepEqual(before, [], "an old-model vector is not used as if it were current");

  const backfill = await backfillEmbeddings({ db, embedder, delayMs: 0 });
  assert.equal(backfill.embedded, 1);
  const after = retrieveMemories(db, "car", {
    queryEmbedding: Float32Array.from([1.01, 0.01]),
    embedModel: "new-model",
    now: NOW,
  });
  assert.equal(after[0].content, "He drives a Camry to work.");
  assert.equal(staleEmbeddingCount(db, "new-model"), 0);
});

test("hybrid ordering is stable, with recency breaking equal scores", () => {
  const db = openSpectraDb(":memory:");
  setDefaultEmbedder(null);
  remember(db, "He builds Spectra every night.", [], NOW - 10_000);
  remember(db, "He builds Spectra every morning.", [], NOW);
  const queryEmbedding = Float32Array.from([0.01, 0.01]);
  const results = retrieveMemories(db, "Spectra build", {
    queryEmbedding,
    embedModel: "fake-embed-1",
    now: NOW,
  });
  // No stored vectors, so words decide; the newer of two equal matches comes first.
  assert.equal(results[0].content, "He builds Spectra every morning.");
  assert.equal(results[1].content, "He builds Spectra every night.");
  const again = retrieveMemories(db, "Spectra build", {
    queryEmbedding,
    embedModel: "fake-embed-1",
    now: NOW,
  });
  assert.deepEqual(
    again.map((row) => row.id),
    results.map((row) => row.id),
  );
});

test("query embeddings are cached briefly", async () => {
  clearEmbeddingCache();
  const embedder = fakeEmbedder();
  const first = await embedQuery(embedder, "car", { now: () => NOW });
  const second = await embedQuery(embedder, "car", { now: () => NOW + 1000 });
  assert.equal(embedder.calls.length, 1);
  assert.deepEqual([...first], [...second]);
  await embedQuery(embedder, "car", { now: () => NOW + 10 * 60_000 });
  assert.equal(embedder.calls.length, 2);
});

test("createEmbedder is absent without a model and uses the OpenRouter format when set", async () => {
  assert.equal(createEmbedder({ env: {} }), null);
  assert.equal(createEmbedder({ env: { SPECTRA_EMBED_MODEL: "openai/text-embedding-3-small" } }), null);

  const requests = [];
  const embedder = createEmbedder({
    env: {
      SPECTRA_EMBED_MODEL: "openai/text-embedding-3-small",
      OPENROUTER_API_KEY: "test-key",
      OPENROUTER_BASE_URL: "https://example.test/api/v1",
    },
    fetchImpl: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body), headers: options.headers });
      return { ok: true, json: async () => ({ data: [{ embedding: [0.1, 0.2] }] }) };
    },
  });
  const [vector] = await embedder.embed(["hello"]);
  assert.equal(requests[0].url, "https://example.test/api/v1/embeddings");
  assert.equal(requests[0].body.model, "openai/text-embedding-3-small");
  assert.deepEqual(requests[0].body.input, ["hello"]);
  assert.equal(requests[0].headers.Authorization, "Bearer test-key");
  assert.deepEqual([...vector], [0.1, 0.2].map((value) => Math.fround(value)));
});

test("brain retrieves by meaning when an embedder is present", async () => {
  const db = openSpectraDb(":memory:");
  const embedder = fakeEmbedder();
  setDefaultEmbedder(embedder);
  remember(db, "He drives a Camry to work.", [], NOW);
  await drainEmbeddings();
  clearEmbeddingCache();

  let system = "";
  const provider = {
    async generate(request) {
      system = request.messages[0].content;
      return { text: "Fine.", toolCalls: [], model: "mock", usage: null };
    },
  };
  await chat({
    text: "car",
    transport: "web",
    db,
    provider,
    embedder,
    now: () => NOW + 1000,
    timezone: "Africa/Lagos",
  });
  assert.match(system, /Camry/);
  setDefaultEmbedder(null);
});
