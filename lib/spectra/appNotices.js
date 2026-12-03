const MAX_TEXT = 2000;
const KEEP_ROWS = 500;
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;

const shape = (row) => ({
  id: row.id,
  ts: row.ts,
  kind: row.kind,
  event: row.event,
  runId: row.run_id,
  urgent: Boolean(row.urgent),
  text: row.text,
});

/** The notices she has sent, with a cursor. The phone asks "what came after id N?". */
export function createNoticeFeed(db, { now = Date.now } = {}) {
  if (!db) throw new TypeError("The notice feed needs a database");
  return {
    add({ kind = "notice", event = null, runId = null, urgent = false, text } = {}) {
      const body = String(text ?? "").trim().slice(0, MAX_TEXT);
      if (!body) return null;
      const ts = Number(now());
      const run = Number(runId);
      const result = db
        .prepare("INSERT INTO app_notices(ts, kind, event, run_id, urgent, text) VALUES (?, ?, ?, ?, ?, ?)")
        .run(
          ts,
          String(kind || "notice").slice(0, 40),
          event ? String(event).slice(0, 40) : null,
          Number.isSafeInteger(run) && run > 0 ? run : null,
          urgent ? 1 : 0,
          body,
        );
      db.prepare("DELETE FROM app_notices WHERE ts < ? OR id NOT IN (SELECT id FROM app_notices ORDER BY id DESC LIMIT ?)").run(
        ts - KEEP_MS,
        KEEP_ROWS,
      );
      return shape(db.prepare("SELECT * FROM app_notices WHERE id = ?").get(Number(result.lastInsertRowid)));
    },
    since(afterId = 0, limit = 50) {
      const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
      return db
        .prepare("SELECT * FROM app_notices WHERE id > ? ORDER BY id ASC LIMIT ?")
        .all(Number(afterId) || 0, size)
        .map(shape);
    },
    latestId: () => db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM app_notices").get().id,
  };
}

/** Save a notice and tell every phone listening, in that order, so the id is already real. */
export function recordNotice(feed, events, notice) {
  const saved = feed.add(notice);
  if (saved) events.emit("event", { type: "notice", ...saved });
  return saved;
}
