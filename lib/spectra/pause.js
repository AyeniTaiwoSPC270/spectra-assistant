import { pauseRun, resumeRun } from "./runs.js";

const FLAG_KEY = "app:paused";
const RUNS_KEY = "app:paused:runs";

function audit(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(Number(now), event, JSON.stringify(detail));
  } catch {
    // The switch itself is the record that matters.
  }
}

/**
 * One switch that stops her working on her own: no run starts, no routine fires, no watcher or
 * proactive message goes out and no ideas are made. Pausing also parks the runs that were queued or
 * running and remembers which, so resuming brings back exactly those and never a run the owner had
 * paused by hand. Anything already waiting for a yes stays visible and waiting.
 */
export function createPauseSwitch({ db, now = Date.now } = {}) {
  if (!db) throw new TypeError("The pause switch needs a database");

  const read = (key) => {
    try {
      return db.prepare("SELECT value FROM state WHERE key = ?").get(key)?.value ?? null;
    } catch {
      return null;
    }
  };
  const write = (key, value) => db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, String(value));
  const clear = (key) => db.prepare("DELETE FROM state WHERE key = ?").run(key);
  const remembered = () => {
    try {
      const ids = JSON.parse(read(RUNS_KEY) || "[]");
      return Array.isArray(ids) ? ids.map(Number).filter(Number.isSafeInteger) : [];
    } catch {
      return [];
    }
  };

  function isPaused() {
    return read(FLAG_KEY) !== null;
  }

  function since() {
    const value = Number(read(FLAG_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  function set(paused) {
    const at = Number(now());
    let runsChanged = 0;
    if (paused) {
      const parked = new Set(remembered());
      const rows = db.prepare("SELECT id FROM runs WHERE state IN ('queued', 'running')").all();
      for (const row of rows) {
        if (pauseRun(db, row.id, at, "app_paused").ok) {
          parked.add(row.id);
          runsChanged += 1;
        }
      }
      write(RUNS_KEY, JSON.stringify([...parked]));
      if (!isPaused()) write(FLAG_KEY, at);
      audit(db, at, "app_paused", { runs: runsChanged });
      return { paused: true, runsChanged };
    }
    for (const id of remembered()) {
      const row = db.prepare("SELECT state FROM runs WHERE id = ?").get(id);
      if (row?.state === "paused" && resumeRun(db, id, at, { owner: true }).ok) runsChanged += 1;
    }
    clear(RUNS_KEY);
    clear(FLAG_KEY);
    audit(db, at, "app_resumed", { runs: runsChanged });
    return { paused: false, runsChanged };
  }

  return { isPaused, since, set };
}
