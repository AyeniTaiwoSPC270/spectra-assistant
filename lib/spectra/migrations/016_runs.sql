-- A goal is work he asked for that takes more than one turn. The run survives a
-- restart, reports progress while it works, and stops itself at a hard budget:
-- steps, model calls, tool calls, cost estimate and wall-clock time.
--
-- Steps are rows, not a JSON blob, because the runner has to claim exactly one
-- pending step at a time and resume at the next unfinished one after a crash.
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'goal' CHECK (origin IN ('goal', 'routine', 'task')),
  autonomy TEXT NOT NULL DEFAULT 'act_with_approval'
    CHECK (autonomy IN ('observe', 'draft', 'act_with_approval', 'pre_approved')),
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'running', 'waiting_approval', 'paused', 'done', 'failed', 'cancelled')),
  plan_summary TEXT,
  notes TEXT,                        -- rolling scratchpad, capped by the runner
  result TEXT,                       -- the verified final report
  failure_reason TEXT,
  budget_json TEXT NOT NULL,         -- resolved budgets, so a later config change cannot widen a live run
  steps_used INTEGER NOT NULL DEFAULT 0,
  model_calls_used INTEGER NOT NULL DEFAULT 0,
  tool_calls_used INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  cost_known INTEGER NOT NULL DEFAULT 1, -- 0 once a call had no price: the total is then a lower bound
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  deadline_at INTEGER,
  heartbeat_at INTEGER,
  last_report_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_runs_state ON runs(state, created_at);
CREATE INDEX IF NOT EXISTS idx_runs_heartbeat ON runs(state, heartbeat_at);

CREATE TABLE IF NOT EXISTS run_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  title TEXT NOT NULL,
  instruction TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'done', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  result TEXT,
  note TEXT,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  finished_at INTEGER,
  UNIQUE (run_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_run_steps_status ON run_steps(run_id, status, seq);

-- Plan changes, state transitions, budget hits and model fallbacks. Kept separate
-- from audit_log so the owner can read a run's story without the system audit noise;
-- every state change is written to both. No tool output or secret goes in here.
CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, ts);
