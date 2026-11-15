/**
 * Standing instructions: something the owner sets once and expects to hold until
 * he ends it himself ("reply with voice notes till I tell you to stop").
 *
 * They are deliberately separate from memories. A memory is a fact; an
 * instruction is an order with an end. Keeping them apart means "forget that I
 * like anime" can never accidentally unlock every reply being spoken aloud, and
 * "stop the voice notes" can never delete a fact about his life.
 */

const MAX_ACTIVE = 8;

/** Compare instructions the way a person would: case, spacing and trailing punctuation don't count. */
function normalise(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?;,]+$/g, "")
    .trim();
}

export function listInstructions(db) {
  return db
    .prepare("SELECT id, text, kind, created_at FROM instructions WHERE cleared_at IS NULL ORDER BY created_at, id")
    .all();
}

/** True while the owner wants every reply spoken, so the pipeline never relies on the model remembering. */
export function hasVoiceInstruction(db) {
  return Boolean(db.prepare("SELECT 1 FROM instructions WHERE cleared_at IS NULL AND kind = 'voice' LIMIT 1").get());
}

export function addInstruction(db, { text, voice = false } = {}, now = Date.now()) {
  const cleaned = String(text || "").trim();
  if (!cleaned) return { ok: false, code: "INSTRUCTION_EMPTY" };
  if (cleaned.length > 200) return { ok: false, code: "INSTRUCTION_TOO_LONG" };

  const kind = voice ? "voice" : "note";
  const active = listInstructions(db);
  const existing = active.find((row) => normalise(row.text) === normalise(cleaned));
  if (existing) return { ok: true, id: existing.id, duplicate: true };

  // A second voice instruction would say the same thing as the first.
  if (kind === "voice") {
    const currentVoice = active.find((row) => row.kind === "voice");
    if (currentVoice) return { ok: true, id: currentVoice.id, duplicate: true };
  }

  if (active.length >= MAX_ACTIVE) return { ok: false, code: "INSTRUCTION_LIMIT", limit: MAX_ACTIVE };

  const result = db
    .prepare("INSERT INTO instructions (text, kind, created_at) VALUES (?, ?, ?)")
    .run(cleaned, kind, now);
  return { ok: true, id: Number(result.lastInsertRowid), kind };
}

/** No id means "all of them", which is what "stop" actually means. */
export function clearInstructions(db, { id } = {}, now = Date.now()) {
  if (id) {
    const result = db
      .prepare("UPDATE instructions SET cleared_at = ? WHERE id = ? AND cleared_at IS NULL")
      .run(now, id);
    return { ok: true, cleared: result.changes, ids: result.changes ? [id] : [] };
  }
  const active = listInstructions(db);
  if (!active.length) return { ok: true, cleared: 0, ids: [] };
  const ids = active.map((row) => row.id);
  db.prepare(
    `UPDATE instructions SET cleared_at = ? WHERE cleared_at IS NULL AND id IN (${ids.map(() => "?").join(",")})`,
  ).run(now, ...ids);
  return { ok: true, cleared: ids.length, ids };
}
