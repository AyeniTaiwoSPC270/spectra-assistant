/**
 * Routines as the phone shows them: saved methods with their steps, when they run, how they have
 * gone, and what the owner can do with each. Everything here is read; the actions are the existing
 * routine functions, so a routine can still only be activated by him.
 */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function parse(json, fallback) {
  try {
    const value = JSON.parse(json);
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

/** "Every Monday at 08:00", or null for a routine he runs by hand. */
export function triggerLabel(row) {
  if (row.trigger_kind !== "weekly") return null;
  const trigger = parse(row.trigger_json, null);
  const day = Number(trigger?.day);
  if (!trigger || !Number.isInteger(day) || day < 0 || day > 6 || !/^\d\d:\d\d$/.test(String(trigger.time))) return null;
  return `Every ${DAYS[day]} at ${trigger.time}`;
}

export function buildRoutines(db) {
  const rows = db.prepare("SELECT * FROM routines ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, id DESC").all();
  const lastRun = db.prepare("SELECT id, state, updated_at FROM runs WHERE routine_id = ? ORDER BY id DESC LIMIT 1");
  return {
    items: rows.map((row) => {
      const run = lastRun.get(row.id);
      const label = triggerLabel(row);
      return {
        id: row.id,
        name: row.name,
        phrase: row.phrase || null,
        trigger: label ? { label } : null,
        status: row.status,
        autonomy: row.autonomy,
        steps: parse(row.steps_json, []).map((step) => ({ title: String(step.title ?? ""), instruction: String(step.instruction ?? "") })),
        runCount: row.run_count,
        successCount: row.success_count,
        failureCount: row.failure_count,
        lastRun: run ? { id: run.id, state: run.state, at: run.updated_at } : null,
      };
    }),
  };
}
