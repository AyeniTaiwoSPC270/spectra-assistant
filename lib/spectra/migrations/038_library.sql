-- What she made and what the owner sent, kept until he deletes it. The bytes live in the app-files
-- folder under file_id; this table is what lists them and says where they came from. A voice message
-- is never here: only its words are kept, in the chat.
CREATE TABLE IF NOT EXISTS library_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'document', 'audio', 'sheet', 'deck', 'file', 'other')),
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('upload', 'made')),
  channel TEXT NOT NULL DEFAULT 'general',
  summary TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_library_created ON library_items(created_at DESC, id DESC);
