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

export function remember(db, content, tags = [], now = Date.now(), { source = "owner_told" } = {}) {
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
  const result = db
    .prepare("INSERT INTO memories(content, tags, created_at, updated_at, source) VALUES (?, ?, ?, ?, ?)")
    .run(cleaned, normalizedTags.length ? normalizedTags.join(",") : null, now, now, safeSource);
  return db.prepare("SELECT * FROM memories WHERE id = ?").get(Number(result.lastInsertRowid));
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

/** Keyword-overlap plus recency retrieval; embeddings can replace this boundary later. */
export function retrieveMemories(db, query, { limit = 8, now = Date.now() } = {}) {
  const queryTokens = tokens(query);
  if (queryTokens.size === 0) return [];
  const rows = db.prepare("SELECT id, content, tags, created_at, updated_at FROM memories").all();
  return rows
    .map((row) => {
      const contentTokens = tokens(`${row.content} ${row.tags || ""}`);
      let overlap = 0;
      for (const word of queryTokens) if (contentTokens.has(word)) overlap += 1;
      const ageDays = Math.max(0, (now - row.updated_at) / 86_400_000);
      return { ...row, score: overlap + 1 / (1 + ageDays / 30) };
    })
    .filter((row) => [...queryTokens].some((word) => tokens(`${row.content} ${row.tags || ""}`).has(word)))
    .sort((a, b) => b.score - a.score || b.updated_at - a.updated_at)
    .slice(0, Math.max(0, limit));
}
