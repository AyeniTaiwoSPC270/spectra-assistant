-- Where a session came from, and the absolute folder a server run was given.
ALTER TABLE code_sessions ADD COLUMN origin TEXT NOT NULL DEFAULT 'cli';
ALTER TABLE code_sessions ADD COLUMN repo_path TEXT;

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
