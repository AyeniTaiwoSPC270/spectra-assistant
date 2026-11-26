import { cosineSimilarity, decodeEmbedding, queueEmbedding } from "./embeddings.js";

const TOKEN_RE = /[\p{L}\p{N}]+/gu;

/**
 * Chat wrappers like "[11/14, 15:35] Name: " belong to the message, not the
 * fact being remembered. Leaving them in stored the same forwarded text three
 * times under three differently styled sender names.
 */
// Global, not just leading: consecutive forwards arrive glued together, with the
// second sender's wrapper sitting in the middle of the stored text.
const CHAT_PREFIX_RE = /\s*\[[^\]]{1,40}\]\s*[^:\n]{1,60}:\s*/gu;
const QUOTE_PREFIX_RE = /^\s*(?:>\s*)+/u;

/** Characters that do not decompose under NFKC but are visually the same letter. */
const FOLD = new Map([
  ["ø", "o"],
  ["æ", "ae"],
  ["œ", "oe"],
  ["ł", "l"],
  ["đ", "d"],
  ["þ", "th"],
]);

/** Strip transport decoration from a memory before it is stored. */
export function cleanMemoryContent(value) {
  let text = String(value ?? "");
  text = text.replace(CHAT_PREFIX_RE, " ");
  text = text.replace(QUOTE_PREFIX_RE, "");
  return text.replace(/\s+/g, " ").trim();
}

/**
 * A comparison key that ignores styling, case and punctuation, so three
 * unicode-styled copies of one sentence compare equal.
 */
export function memoryKey(value) {
  const folded = [
    ...String(value ?? "")
      .normalize("NFKC")
      .toLowerCase(),
  ]
    .map((char) => FOLD.get(char) ?? char)
    .join("")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return folded.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function tokens(value) {
  return new Set(
    (
      String(value || "")
        .toLowerCase()
        .match(TOKEN_RE) || []
    ).filter((word) => word.length > 1),
  );
}

/** Token-set overlap. Used so a restyled copy of one sentence is still one memory. */
export function memorySimilarity(a, b) {
  const left = tokens(memoryKey(a));
  const right = tokens(memoryKey(b));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.max(left.size, right.size);
}

const VOLATILE_RE = /\b(price|prices|cost|worth|version|v\d+(?:\.\d+)*|iphone|android|ios|macos|windows|model|release[ds]?|ceo|cto|president|minister|governor|senator|coach|manager|current|latest|still|available|status|score|scores|ranking|ranked)\b/i;

/** The optional tag for facts that go out of date; extraction adds it automatically. */
export function isVolatileFact(value) {
  return VOLATILE_RE.test(String(value || ""));
}

export function memoryTags(value) {
  if (Array.isArray(value)) return value.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean);
  return String(value || "")
    .split(",")
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean);
}

/** Age in whole days, measured from when the fact was last saved. */
export function memoryAgeDays(row, now = Date.now()) {
  const savedAt = Number(row?.updated_at ?? row?.created_at ?? 0);
  if (!Number.isFinite(savedAt) || savedAt <= 0) return null;
  return Math.max(0, Math.floor((Number(now) - savedAt) / 86_400_000));
}

export function memoryAgeLabel(row, now = Date.now()) {
  const days = memoryAgeDays(row, now);
  if (days === null) return null;
  if (days < 1) return "today";
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  if (days < 365) {
    const months = Math.max(1, Math.floor(days / 30));
    return `${months} month${months === 1 ? "" : "s"} ago`;
  }
  const years = Math.max(1, Math.floor(days / 365));
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

/** A volatile memory past the configured age must be re-checked, never asserted. */
export function isStaleVolatileMemory(row, { now = Date.now(), env = process.env } = {}) {
  if (!memoryTags(row?.tags).includes("volatile")) return false;
  const days = memoryAgeDays(row, now);
  if (days === null) return false;
  const threshold = Math.max(1, Number(env.SPECTRA_MEMORY_VOLATILE_DAYS) || 90);
  return days > threshold;
}

export function remember(db, content, tags = [], now = Date.now(), { source = "owner_told", kind = "fact" } = {}) {
  const normalizedTags = Array.isArray(tags) ? tags.map((tag) => String(tag).trim()).filter(Boolean) : [];
  const cleaned = cleanMemoryContent(content);
  if (!cleaned) throw new TypeError("Memory content must not be empty");
  const key = memoryKey(cleaned);
  // She decides what to remember; the same sentence twice is not a decision.
  const existing = db
    .prepare("SELECT id, content, tags, created_at, updated_at, source FROM memories ORDER BY id DESC")
    .all()
    .find((row) => memoryKey(row.content) === key || memorySimilarity(row.content, cleaned) >= 0.92);
  if (existing) return { ...existing, duplicate: true };
  const safeSource = source === "auto" ? "auto" : "owner_told";
  const safeKind = kind === "profile" ? "profile" : "fact";
  const result = db
    .prepare("INSERT INTO memories(content, tags, created_at, updated_at, source, kind) VALUES (?, ?, ?, ?, ?, ?)")
    .run(cleaned, normalizedTags.length ? normalizedTags.join(",") : null, now, now, safeSource, safeKind);
  const row = db.prepare("SELECT * FROM memories WHERE id = ?").get(Number(result.lastInsertRowid));
  // The vector is written in the background: a memory is saved the moment it is said,
  // and a slow or failed embedding only leaves it keyword-searchable for now.
  queueEmbedding(db, row.id, cleaned);
  return row;
}

// The profile is always in the prompt, so it has to stay small. Six hundred characters
// is roughly a short paragraph: enough for who he is, his work and a few standing
// preferences, and far too little to become a second memory store.
export const PROFILE_LIMIT = 600;

/** The profile facts, oldest first, joined into the one block the prompt carries. */
export function getProfile(db) {
  if (!db) return "";
  try {
    return db
      .prepare("SELECT content FROM memories WHERE kind = 'profile' ORDER BY id ASC")
      .all()
      .map((row) => row.content)
      .join("; ");
  } catch {
    // A database older than the profile column simply has no profile.
    return "";
  }
}

export function listProfile(db) {
  return db.prepare("SELECT id, content, created_at FROM memories WHERE kind = 'profile' ORDER BY id ASC").all();
}

/**
 * Add one short profile fact. Deduplicated against the profile itself, and refused
 * whole when it would push the block past its limit rather than silently dropping the
 * end of the sentence.
 */
export function updateProfile(db, fact, now = Date.now()) {
  const cleaned = cleanMemoryContent(fact);
  if (!cleaned) return { ok: false, code: "PROFILE_EMPTY", message: "There was nothing to add to the profile." };
  if (cleaned.length > 200)
    return { ok: false, code: "PROFILE_TOO_LONG", message: "A profile fact has to be one short sentence." };
  const rows = listProfile(db);
  const existing = rows.find(
    (row) => memoryKey(row.content) === memoryKey(cleaned) || memorySimilarity(row.content, cleaned) >= 0.92,
  );
  if (existing) return { ok: true, id: existing.id, duplicate: true, profile: getProfile(db) };
  const current = rows.map((row) => row.content).join("; ");
  const nextLength = current ? current.length + 2 + cleaned.length : cleaned.length;
  if (nextLength > PROFILE_LIMIT)
    return {
      ok: false,
      code: "PROFILE_FULL",
      limit: PROFILE_LIMIT,
      message: "The profile is full. Forget something from it first.",
    };
  const result = db
    .prepare("INSERT INTO memories(content, tags, created_at, updated_at, source, kind) VALUES (?, 'profile', ?, ?, 'owner_told', 'profile')")
    .run(cleaned, now, now);
  return { ok: true, id: Number(result.lastInsertRowid), profile: getProfile(db) };
}

export function clearProfile(db) {
  const result = db.prepare("DELETE FROM memories WHERE kind = 'profile'").run();
  return { ok: true, cleared: result.changes };
}

export function forgetMemory(db, { id, match }) {
  if (id !== undefined) {
    const result = db.prepare("DELETE FROM memories WHERE id = ?").run(id);
    return { deleted: result.changes === 1, id };
  }
  const candidates = db
    .prepare(
      "SELECT id, content FROM memories WHERE instr(lower(content), lower(?)) > 0 ORDER BY updated_at DESC LIMIT 2",
    )
    .all(match.trim());
  if (candidates.length === 0) return { deleted: false, reason: "not_found" };
  if (candidates.length > 1) return { deleted: false, reason: "ambiguous", matches: candidates.map(({ id }) => id) };
  db.prepare("DELETE FROM memories WHERE id = ?").run(candidates[0].id);
  return { deleted: true, id: candidates[0].id };
}

// How much each signal matters. Keyword still counts, recency breaks ties, and meaning
// carries the most weight once a vector exists.
export const DEFAULT_RETRIEVAL_WEIGHTS = { cosine: 0.6, keyword: 0.25, recency: 0.15 };

/**
 * Hybrid retrieval: meaning from an embedding, word overlap, and recency.
 *
 * A row with no shared word is still a candidate when its vector is close to the
 * query's; only when there is no vector at all does the old keyword gate apply. The
 * profile is excluded because it is already in every prompt.
 */
export function retrieveMemories(
  db,
  query,
  { limit = 8, now = Date.now(), queryEmbedding = null, embedModel = null, weights = DEFAULT_RETRIEVAL_WEIGHTS } = {},
) {
  const queryTokens = tokens(query);
  const hasVector = Boolean(queryEmbedding?.length && embedModel);
  if (queryTokens.size === 0 && !hasVector) return [];
  const rows = db
    .prepare(
      "SELECT id, content, tags, created_at, updated_at, embedding, embedding_model, embedding_dim FROM memories WHERE kind = 'fact'",
    )
    .all();
  return rows
    .map((row) => {
      const contentTokens = tokens(`${row.content} ${row.tags || ""}`);
      let shared = 0;
      for (const word of queryTokens) if (contentTokens.has(word)) shared += 1;
      const overlap = queryTokens.size ? shared / queryTokens.size : 0;
      const ageDays = Math.max(0, (now - row.updated_at) / 86_400_000);
      const recency = 1 / (1 + ageDays / 30);
      // A vector from a different model is never compared: its numbers mean something
      // else entirely. The row falls back to words until the backfill re-embeds it.
      let cosine = null;
      if (hasVector && row.embedding_model === embedModel) {
        const vector = decodeEmbedding(row.embedding, row.embedding_dim);
        if (vector && vector.length === queryEmbedding.length) cosine = cosineSimilarity(queryEmbedding, vector);
      }
      const score =
        (cosine === null ? 0 : weights.cosine * Math.max(0, cosine)) +
        weights.keyword * overlap +
        weights.recency * recency;
      return { row, overlap, cosine, score };
    })
    .filter(({ overlap, cosine }) => overlap > 0 || cosine !== null)
    .sort((a, b) => b.score - a.score || b.row.updated_at - a.row.updated_at || b.row.id - a.row.id)
    .slice(0, Math.max(0, limit))
    .map(({ row, score }) => ({
      id: row.id,
      content: row.content,
      tags: row.tags,
      created_at: row.created_at,
      updated_at: row.updated_at,
      score,
    }));
}
