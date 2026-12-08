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
