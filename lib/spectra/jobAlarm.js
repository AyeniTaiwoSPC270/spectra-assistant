/**
 * "Ring me when it is done": a job started with ring_me_when_done leaves a marker in the state table, and when
 * the job finishes or fails an alarm is set on his phone one minute later, in his own time. It rings once.
 */

const keyFor = (runId) => `run_alarm:${Number(runId)}`;

export function markRingWhenDone(db, runId) {
  db.prepare("INSERT INTO state(key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run(keyFor(runId));
}

export function wantsRingWhenDone(db, runId) {
  return Boolean(db.prepare("SELECT 1 FROM state WHERE key = ?").get(keyFor(runId)));
}

function clockIn(timezone, ts) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ts));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("hour")}:${get("minute")}`;
}

/** Set the alarm if this job asked for one. Never throws: a phone that is off must not break a finished job. */
export async function ringWhenSettled({ db, phone, timezone, now = Date.now }, { id, goal, state }) {
  try {
    if (!wantsRingWhenDone(db, id)) return false;
    // Cleared first, so a retry or a second call can never make it ring twice.
    db.prepare("DELETE FROM state WHERE key = ?").run(keyFor(id));
    const label = `${state === "failed" ? "Stuck" : "Done"}: ${String(goal || "job").slice(0, 40)}`;
    await phone.ask("alarm", { time: clockIn(timezone, Number(now()) + 60_000), label });
    return true;
  } catch {
    return false;
  }
}
