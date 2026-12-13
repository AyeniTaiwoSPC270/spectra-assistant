const MAX_NOTES = 200;
const MAX_NOTE = 2_000;

const words = (text) => new Set(String(text).toLowerCase().match(/[a-z0-9_]+/g) ?? []);
const fingerprint = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Notes are ranked, never sorted by a model: same input, same order, every time. */
export function score({ text, updated_at }, terms, now) {
  const ageDays = Math.max(0, (now - updated_at) / 86_400_000);
  const freshness = 1 / (1 + ageDays);
  if (!terms.size) return freshness;
  const own = words(text);
  let hits = 0;
  for (const term of terms) if (own.has(term)) hits += 1;
  return hits === 0 ? 0 : hits * 2 + freshness;
}

export function createCodeMemory({ db, now = Date.now }) {
  return {
    add({ repo, text, source = "model" }) {
      const clean = String(text ?? "").trim();
      if (!clean) return { ok: false, code: "EMPTY_NOTE", message: "A note needs a sentence." };
      if (clean.length > MAX_NOTE) return { ok: false, code: "NOTE_TOO_LONG", message: "Keep a note under 2000 characters." };
      const existing = db.prepare("SELECT id, text FROM code_memory WHERE repo = ?").all(repo);
      if (existing.some((row) => fingerprint(row.text) === fingerprint(clean)))
        return { ok: false, duplicate: true, id: existing.find((row) => fingerprint(row.text) === fingerprint(clean)).id };
      if (existing.length >= MAX_NOTES) return { ok: false, code: "TOO_MANY_NOTES", message: "Forget some notes first." };
      const ts = now();
      const info = db
        .prepare("INSERT INTO code_memory(repo, text, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run(repo, clean, String(source).slice(0, 20), ts, ts);
      return { ok: true, id: info.lastInsertRowid };
    },

    list({ repo, query = null, limit = 8 }) {
      const rows = db.prepare("SELECT * FROM code_memory WHERE repo = ?").all(repo);
      const terms = query ? words(query) : new Set();
      const scored = rows
        .map((row) => ({ ...row, score: score(row, terms, now()) }))
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score || b.updated_at - a.updated_at)
        .slice(0, Math.max(1, limit));
      if (scored.length)
        db.prepare(`UPDATE code_memory SET uses = uses + 1 WHERE id IN (${scored.map(() => "?").join(",")})`).run(...scored.map((row) => row.id));
      return scored;
    },

    forget({ repo, id }) {
      const changed = db.prepare("DELETE FROM code_memory WHERE id = ? AND repo = ?").run(Number(id), repo);
      return changed.changes === 1 ? { ok: true } : { ok: false, code: "NOT_FOUND" };
    },
  };
}
