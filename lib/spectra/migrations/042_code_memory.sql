-- What a repo taught her, kept small enough to read every turn.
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

ALTER TABLE code_sessions ADD COLUMN compacted_through INTEGER NOT NULL DEFAULT 0;
