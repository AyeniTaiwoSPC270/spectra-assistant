const TOKEN_RE = /[\p{L}\p{N}]+/gu;

function tokens(value) {
  return new Set(
    (
      String(value || "")
        .toLowerCase()
        .match(TOKEN_RE) || []
    ).filter((word) => word.length > 1),
  );
}

export function remember(db, content, tags = [], now = Date.now()) {
  const normalizedTags = Array.isArray(tags) ? tags.map((tag) => String(tag).trim()).filter(Boolean) : [];
  const result = db
    .prepare("INSERT INTO memories(content, tags, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run(content.trim(), normalizedTags.length ? normalizedTags.join(",") : null, now, now);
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
export function retrieveMemories(db, query, { limit = 5, now = Date.now() } = {}) {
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
