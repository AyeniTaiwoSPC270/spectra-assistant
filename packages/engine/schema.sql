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
  ended_at INTEGER,
  origin TEXT NOT NULL DEFAULT 'cli',
  repo_path TEXT,
  compacted_through INTEGER NOT NULL DEFAULT 0,
  result_text TEXT
);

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

CREATE TABLE IF NOT EXISTS code_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  call_id TEXT,
  tool TEXT NOT NULL,
  args_sha TEXT,
  args_json TEXT,
  label TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT
);
CREATE INDEX IF NOT EXISTS code_approvals_pending ON code_approvals(status) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS code_memory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'model',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS code_memory_repo ON code_memory(repo, updated_at);

CREATE TABLE IF NOT EXISTS code_checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  commit_sha TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  label TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS code_checkpoints_seq ON code_checkpoints(session_id, seq);

CREATE TABLE IF NOT EXISTS code_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS code_jobs_session ON code_jobs(session_id, id);
