-- Phase 2/3: autonomy is a property of a run, and every side effect inside one is
-- either read-only, a draft, or an action the owner approved.
--
-- The grant is what makes pre_approved different from act_with_approval: a class the
-- owner named for this run, a cap, and an expiry. It is never inferred from the goal
-- text and never created by a model.
CREATE TABLE IF NOT EXISTS run_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  action_class TEXT NOT NULL,
  max_actions INTEGER NOT NULL DEFAULT 1,
  used INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  first_use_confirmed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (run_id, action_class)
);
CREATE INDEX IF NOT EXISTS idx_run_grants_run ON run_grants(run_id);

-- One proposed side effect. A pending row is the question; an approved row is the
-- permission; an executed row is proof it ran. The arguments are not stored: only a
-- human-readable summary and an idempotency key made from their hash.
CREATE TABLE IF NOT EXISTS run_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  step_id INTEGER,
  tool TEXT NOT NULL,
  action_class TEXT NOT NULL,
  summary TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  first_use INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'executing', 'executed', 'failed', 'expired')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_via TEXT,
  executed_at INTEGER,
  result_summary TEXT,
  error_code TEXT,
  critic_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_run_actions_run ON run_actions(run_id, status, id);
