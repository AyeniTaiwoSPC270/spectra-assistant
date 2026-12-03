-- A short list of things she could help with, made once a day from what she knows. An idea only
-- suggests: nothing in this table runs, sends or notifies. Starting one creates an ordinary goal run
-- whose plan he reviews first (run_id says which).
CREATE TABLE IF NOT EXISTS feed_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  why TEXT NOT NULL,
  goal TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'liked', 'disliked', 'started', 'dismissed')),
  run_id INTEGER,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_feed_status ON feed_items(status, id);
