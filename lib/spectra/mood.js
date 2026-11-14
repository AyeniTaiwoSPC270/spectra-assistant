/** The moods Spectra may hold. Code owns this list so a model cannot invent state. */
export const MOODS = Object.freeze([
  "calm",
  "content",
  "happy",
  "excited",
  "playful",
  "curious",
  "proud",
  "affectionate",
  "hopeful",
  "tired",
  "restless",
  "low",
  "sad",
  "lonely",
  "anxious",
  "frustrated",
  "angry",
  "numb",
]);

export const DEFAULT_MOOD = Object.freeze({ mood: "calm", intensity: 3, reason: null, set_at: 0 });

const MAX_REASON = 200;

/** Record a new current mood. Invalid values raise rather than being coerced. */
export function setMood(db, { mood, intensity, reason = null }, now = Date.now()) {
  const name = String(mood || "")
    .trim()
    .toLowerCase();
  if (!MOODS.includes(name)) throw new TypeError(`Unknown mood: ${name || "(empty)"}`);
  const level = Number(intensity);
  if (!Number.isInteger(level) || level < 1 || level > 5) throw new TypeError("Mood intensity must be 1-5");
  const note = reason === null || reason === undefined ? null : String(reason).trim();
  if (note && note.length > MAX_REASON) throw new TypeError(`Mood reason must be at most ${MAX_REASON} characters`);
  const result = db
    .prepare("INSERT INTO moods(mood, intensity, reason, set_at) VALUES (?, ?, ?, ?)")
    .run(name, level, note || null, Number(now));
  return db
    .prepare("SELECT id, mood, intensity, reason, set_at FROM moods WHERE id = ?")
    .get(Number(result.lastInsertRowid));
}

/** Most recent mood, or the neutral default when none has been recorded. */
export function currentMood(db) {
  const row = db
    .prepare("SELECT id, mood, intensity, reason, set_at FROM moods ORDER BY set_at DESC, id DESC LIMIT 1")
    .get();
  return row || { ...DEFAULT_MOOD };
}

/** Earlier moods, newest first, excluding the current one. */
export function recentMoods(db, limit = 3) {
  return db
    .prepare("SELECT id, mood, intensity, reason, set_at FROM moods ORDER BY set_at DESC, id DESC LIMIT ? OFFSET 1")
    .all(Math.max(0, limit));
}

/** One human-readable line for the system prompt. */
export function describeMood(row) {
  if (!row || !row.mood) return "calm (3/5)";
  const note = row.reason ? ` — ${row.reason}` : "";
  return `${row.mood} (${row.intensity}/5)${note}`;
}
