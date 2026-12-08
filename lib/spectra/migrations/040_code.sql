-- Coding sessions, their event log and their checklist. No foreign keys, so an older
-- database opens without a repair pass; the module enforces the relationships it needs.

CREATE TABLE IF NOT EXISTS code_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo TEXT NOT NULL,
  worktree TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL,
  model TEXT,
  goal TEXT,
  status TEXT NOT NULL,
  verify_state TEXT NOT NULL DEFAULT 'none',
  cost_usd REAL NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER
);

-- One live session per repo (and worktree), enforced by the database rather than by
-- the module remembering to check.
CREATE UNIQUE INDEX IF NOT EXISTS code_sessions_live
  ON code_sessions(repo, worktree) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS code_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  tool TEXT,
  verdict TEXT,
  args_sha TEXT,
  args_json TEXT,
  result_code TEXT,
  diff_stat TEXT,
  ts INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS code_events_session ON code_events(session_id, seq);

CREATE TABLE IF NOT EXISTS code_todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS code_todos_session ON code_todos(session_id, seq);
