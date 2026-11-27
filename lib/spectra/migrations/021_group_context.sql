-- Group context: what a room is about, separate from the words that were said.
--
-- The profile is the room's own description, the summary is her own compressed
-- memory of the room, and a note is something worth telling the owner once. None
-- of these ever hold a private conversation or the owner's own context.

CREATE TABLE IF NOT EXISTS group_profiles (
  chat_jid TEXT PRIMARY KEY,
  subject TEXT,
  description TEXT,
  source_text TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  window_end INTEGER NOT NULL,
  message_count INTEGER NOT NULL,
  summary TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_summaries_chat_ts
  ON group_summaries(chat_jid, ts DESC);

-- A note waits for the owner. Nothing here is acted on by itself.
CREATE TABLE IF NOT EXISTS group_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  note TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'commitment', 'request')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed')),
  source_msg_id TEXT,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_group_notes_status
  ON group_notes(status, created_at DESC);
