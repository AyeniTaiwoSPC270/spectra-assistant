/**
 * Embeddings for memory retrieval.
 *
 * The provider is OpenRouter's OpenAI-compatible POST /embeddings endpoint, which
 * answers { data: [{ embedding: number[] }] }. The model and key are optional: with no
 * SPECTRA_EMBED_MODEL (or no key) this module is simply absent and retrieval stays
 * keyword-only, so a missing config never breaks a chat turn.
 *
 * Vectors are Float32 blobs in the memories table and cosine similarity is computed in
 * JS. At personal scale that is a few milliseconds over tens of thousands of rows. The
 * one boundary to keep is this file: swapping in sqlite-vec later means changing storage
 * and the similarity call, not the retrieval rules.
 */

import { recordModelCall } from "./modelUsage.js";

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 200;

/** The configured embedding provider, or null when the feature is not set up. */
export function createEmbedder({ env = process.env, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS, db = null } = {}) {
  const model = String(env.SPECTRA_EMBED_MODEL || "").trim();
  const apiKey = String(env.SPECTRA_EMBED_API_KEY || env.OPENROUTER_API_KEY || "").trim();
  if (!model || !apiKey) return null;
  const baseUrl = String(env.SPECTRA_EMBED_BASE_URL || env.OPENROUTER_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");

  async function embed(texts) {
    try {
      return await embedOnce(texts);
    } catch (error) {
      recordModelCall(db, { route: model, provider: "openrouter", ok: false, env, purpose: "embed" });
      throw error;
    }
  }

  async function embedOnce(texts) {
    const input = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || "").slice(0, 8000));
    if (!input.length) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        response = await fetchImpl(`${baseUrl}/embeddings`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, input, encoding_format: "float" }),
          signal: controller.signal,
        });
      } catch (error) {
        const failure = new Error("Embedding request failed");
        failure.code = controller.signal.aborted ? "EMBED_TIMEOUT" : "EMBED_NETWORK";
        failure.cause = error;
        throw failure;
      }
      if (!response.ok) {
        const failure = new Error(`Embedding provider returned HTTP ${response.status}`);
        failure.code = `EMBED_HTTP_${response.status}`;
        failure.status = response.status;
        throw failure;
      }
      const body = await response.json();
      const vectors = (body?.data || []).map((entry) => Float32Array.from(entry?.embedding || []));
      if (vectors.length !== input.length || vectors.some((vector) => !vector.length)) {
        const failure = new Error("Embedding provider returned malformed vectors");
        failure.code = "EMBED_INVALID";
        throw failure;
      }
      recordModelCall(db, { route: model, provider: "openrouter", result: { usage: body.usage || null, costUsd: Number.isFinite(Number(body?.usage?.cost)) ? Number(body.usage.cost) : null }, env, purpose: "embed" });
      return vectors;
    } finally {
      clearTimeout(timer);
    }
  }

  return { model, enabled: true, embed };
}

export function encodeEmbedding(vector) {
  const floats = vector instanceof Float32Array ? vector : Float32Array.from(vector || []);
  return Buffer.from(floats.buffer, floats.byteOffset, floats.byteLength);
}

export function decodeEmbedding(blob, expectedDim = null) {
  if (!blob) return null;
  try {
    const bytes = Uint8Array.from(blob);
    const vector = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
    if (expectedDim && vector.length !== Number(expectedDim)) return null;
    return vector;
  } catch {
    return null;
  }
}

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Store one vector beside its memory, tagged with the model that made it. */
export function writeEmbedding(db, id, vector, model) {
  if (!db || !vector?.length || !model) return false;
  db.prepare("UPDATE memories SET embedding = ?, embedding_model = ?, embedding_dim = ? WHERE id = ?").run(
    encodeEmbedding(vector),
    String(model),
    vector.length,
    id,
  );
  return true;
}

/** True only when this row's vector came from the same model and dimension. */
export function embeddingIsCurrent(row, model) {
  if (!row?.embedding || !model || row.embedding_model !== model) return false;
  const vector = decodeEmbedding(row.embedding, row.embedding_dim);
  return Boolean(vector && vector.length === Number(row.embedding_dim));
}

// Write-through queue: remember() stays synchronous, and the vector arrives in the
// background. A failure silently leaves the row keyword-searchable, which is correct.
let defaultEmbedder = null;
const pending = new Set();

export function setDefaultEmbedder(embedder) {
  defaultEmbedder = embedder && typeof embedder.embed === "function" ? embedder : null;
}

export function getDefaultEmbedder() {
  return defaultEmbedder;
}

export function queueEmbedding(db, id, text) {
  const embedder = defaultEmbedder;
  if (!embedder || !db || !id) return null;
  const promise = Promise.resolve()
    .then(() => embedder.embed([text]))
    .then((vectors) => writeEmbedding(db, id, vectors?.[0], embedder.model))
    .catch(() => false)
    .finally(() => pending.delete(promise));
  pending.add(promise);
  return promise;
}

/** Tests use this to wait for write-through vectors instead of guessing at timing. */
export async function drainEmbeddings() {
  while (pending.size) await Promise.allSettled([...pending]);
}

const queryCache = new Map();

/**
 * Embed one query for a turn, with a short cache so asking the same thing twice in a
 * row does not pay twice. Never throws: no vector simply means keyword scoring.
 */
export async function embedQuery(embedder, text, { ttlMs = DEFAULT_CACHE_TTL_MS, now = Date.now } = {}) {
  if (!embedder || typeof embedder.embed !== "function") return null;
  const key = `${embedder.model}:${String(text || "").slice(0, 2000)}`;
  const cached = queryCache.get(key);
  if (cached && cached.expiresAt > now()) return cached.vector;
  try {
    const [vector] = await embedder.embed([String(text || "")]);
    if (!vector?.length) return null;
    if (queryCache.size >= MAX_CACHE_ENTRIES) queryCache.delete(queryCache.keys().next().value);
    queryCache.set(key, { vector, expiresAt: now() + ttlMs });
    return vector;
  } catch {
    return null;
  }
}

export function clearEmbeddingCache() {
  queryCache.clear();
}

/** Count rows whose vector is missing or was made by a different model. */
export function staleEmbeddingCount(db, model) {
  return db
    .prepare(
      "SELECT COUNT(*) AS n FROM memories WHERE kind = 'fact' AND (embedding IS NULL OR embedding_model IS NULL OR embedding_model != ?)",
    )
    .get(String(model)).n;
}

/**
 * Backfill missing or stale vectors, batch by batch. Resumable: it only ever looks at
 * rows that are still missing a current vector, so stopping and starting loses nothing.
 */
export async function backfillEmbeddings({
  db,
  embedder,
  batchSize = 32,
  delayMs = 250,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onProgress = () => {},
} = {}) {
  if (!embedder?.embed || !db) return { ok: false, code: "EMBED_NOT_CONFIGURED" };
  const select = db.prepare(
    "SELECT id, content FROM memories WHERE kind = 'fact' AND (embedding IS NULL OR embedding_model IS NULL OR embedding_model != ?) ORDER BY id LIMIT ?",
  );
  let embedded = 0;
  let batches = 0;
  for (;;) {
    const rows = select.all(embedder.model, Math.max(1, Math.min(128, batchSize)));
    if (!rows.length) break;
    const vectors = await embedder.embed(rows.map((row) => row.content));
    const write = db.transaction(() => {
      rows.forEach((row, index) => writeEmbedding(db, row.id, vectors[index], embedder.model));
    });
    write();
    embedded += rows.length;
    batches += 1;
    onProgress({ embedded, batches, remaining: staleEmbeddingCount(db, embedder.model) });
    if (delayMs > 0) await sleep(delayMs);
  }
  return { ok: true, embedded, batches };
}
