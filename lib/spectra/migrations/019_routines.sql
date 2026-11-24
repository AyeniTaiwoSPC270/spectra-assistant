-- Phase 5: a routine is a fixed plan the owner taught her, run with the same budgets,
-- approvals and kill switch as any goal.
CREATE TABLE IF NOT EXISTS routines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phrase TEXT,
  trigger_kind TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_kind IN ('manual', 'weekly')),
  trigger_json TEXT,
  steps_json TEXT NOT NULL,
  autonomy TEXT NOT NULL DEFAULT 'act_with_approval'
    CHECK (autonomy IN ('observe', 'draft', 'act_with_approval', 'pre_approved')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
  run_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_routines_status ON routines(status, trigger_kind);
ALTER TABLE runs ADD COLUMN routine_id INTEGER REFERENCES routines(id);
