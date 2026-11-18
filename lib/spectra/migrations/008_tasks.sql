-- Work she does without him watching: something that repeats on a clock, something
-- that runs once later, and long jobs that take many steps and may survive a restart.
--
-- The rule is stored as JSON rather than a cron string, because it has to be read
-- back to him in words ("every 30 minutes", "Mondays at 19:00") and re-armed after
-- a reboot without a parser.
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  instruction TEXT NOT NULL,          -- what she does, in his own words where possible
  rule TEXT NOT NULL,                 -- JSON: {kind:"daily"|"weekly"|"interval"|"once", ...}
  output TEXT NOT NULL DEFAULT 'owner', -- owner | chat | silent
  target_jid TEXT,                    -- where a "chat" task posts
  target_label TEXT,                  -- what he called it, for reading it back
  ask_first INTEGER NOT NULL DEFAULT 0,
  max_minutes INTEGER NOT NULL DEFAULT 60,
  max_steps INTEGER NOT NULL DEFAULT 12,
  status TEXT NOT NULL DEFAULT 'active', -- active | paused | done | cancelled
  next_run_at INTEGER NOT NULL,
  last_run_at INTEGER,
  run_count INTEGER NOT NULL DEFAULT 0,
  progress TEXT,                      -- JSON checkpoint: {steps:[], output:"", pending:{}}
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(status, next_run_at);

-- One row per attempt, so a run that died mid-way is visible instead of invisible.
CREATE TABLE IF NOT EXISTS task_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,               -- running | done | stopped | failed | interrupted | asked
  step INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_task_runs_task ON task_runs(task_id, started_at);
