-- People's status updates disappear from WhatsApp after a day, and until now she
-- threw them away on arrival, so "what did Chidi post?" had no answer at all.
-- One row per status she saw, with the picture or clip kept on disk for the same
-- day it is visible to everybody else.
CREATE TABLE IF NOT EXISTS saved_statuses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL UNIQUE,
  author_jid TEXT NOT NULL,
  author_name TEXT,
  kind TEXT NOT NULL,                 -- image | video | audio | text
  caption TEXT,
  file_path TEXT,
  mimetype TEXT,
  posted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saved_statuses_author ON saved_statuses(author_jid, posted_at);
CREATE INDEX IF NOT EXISTS idx_saved_statuses_expiry ON saved_statuses(expires_at);
