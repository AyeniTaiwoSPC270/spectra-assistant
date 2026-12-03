-- A run can be asked to show its plan and wait for his go-ahead before doing any of it. A row
-- exists only for a run that asked: approved_at is when he said go ahead, feedback is what he asked
-- to change, revisions caps how often he can. A table of its own, not columns on runs: an older
-- database may not have runs yet when this runs, and a migration must never stop one opening.
CREATE TABLE IF NOT EXISTS run_plans (
  run_id INTEGER PRIMARY KEY,
  review INTEGER NOT NULL DEFAULT 1,
  approved_at INTEGER,
  feedback TEXT,
  revisions INTEGER NOT NULL DEFAULT 0
);
