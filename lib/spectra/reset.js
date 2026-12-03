/**
 * Two ways to start over, both owner-only and both asked twice in the app.
 *
 * "memory" forgets what she has learned: remembered facts (not the profile sketch) and lessons.
 * "everything" also drops the profile sketch, her routines, watchers, run grants, the owner's
 * standing rules and app ceilings, and the feed. Neither touches chat history, stored files and the
 * Library, pairing, connections, the team or her persona file.
 */

export const LEVELS = ["memory", "everything"];

const COUNTS = {
  memories: "SELECT COUNT(*) n FROM memories WHERE kind != 'profile'",
  lessons: "SELECT COUNT(*) n FROM lessons",
  profile: "SELECT COUNT(*) n FROM memories WHERE kind = 'profile'",
  routines: "SELECT COUNT(*) n FROM routines",
  watchers: "SELECT COUNT(*) n FROM watchers",
  grants: "SELECT COUNT(*) n FROM run_grants",
  rules: "SELECT COUNT(*) n FROM standing_rules",
  ceilings: "SELECT COUNT(*) n FROM app_ceilings",
  feed: "SELECT COUNT(*) n FROM feed_items",
};

const DELETES = {
  memories: "DELETE FROM memories WHERE kind != 'profile'",
  lessons: "DELETE FROM lessons",
  profile: "DELETE FROM memories WHERE kind = 'profile'",
  routines: "DELETE FROM routines",
  watchers: "DELETE FROM watchers",
  grants: "DELETE FROM run_grants",
  rules: "DELETE FROM standing_rules",
  ceilings: "DELETE FROM app_ceilings",
  feed: "DELETE FROM feed_items",
};

const WHAT = { memory: ["memories", "lessons"], everything: Object.keys(COUNTS) };

function count(db, sql) {
  try {
    return Number(db.prepare(sql).get().n) || 0;
  } catch {
    // An older database without the table simply has none of that.
    return 0;
  }
}

function emptyCounts() {
  return Object.fromEntries(Object.keys(COUNTS).map((key) => [key, 0]));
}

/** What a reset would remove, without removing it. Keys outside the level are zero. */
export function previewReset(db, level) {
  if (!LEVELS.includes(level)) return { ok: false, code: "INVALID_LEVEL" };
  const counts = emptyCounts();
  for (const key of WHAT[level]) counts[key] = count(db, COUNTS[key]);
  return { ok: true, level, counts };
}

export function applyReset(db, level, now = Date.now()) {
  if (!LEVELS.includes(level)) return { ok: false, code: "INVALID_LEVEL" };
  const deleted = emptyCounts();
  db.transaction(() => {
    for (const key of WHAT[level]) {
      try {
        deleted[key] = db.prepare(DELETES[key]).run().changes;
      } catch {
        // An older database without the table has nothing to remove there.
      }
    }
  })();
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
      Number(now),
      level === "memory" ? "memories_reset" : "everything_reset",
      JSON.stringify(deleted),
    );
  } catch {
    // The deletion is what matters; the record is best effort.
  }
  return { ok: true, level, deleted };
}
