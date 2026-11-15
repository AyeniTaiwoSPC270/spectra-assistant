-- Standing instructions the owner sets and expects to keep, not one-off memories.
-- kind='voice' is enforced by code (every reply is spoken while it is active);
-- kind='note' is context she is told to follow.
CREATE TABLE IF NOT EXISTS instructions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'voice')),
  created_at INTEGER NOT NULL,
  cleared_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_instructions_active ON instructions (cleared_at, kind);
