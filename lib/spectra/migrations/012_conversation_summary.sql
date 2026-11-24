-- The last thirty turns are all she could see. This one row carries everything older,
-- folded forward as the conversation grows, so a decision from months ago still reaches
-- the prompt without the whole history being sent every time.
CREATE TABLE IF NOT EXISTS conversation_summary (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  summary TEXT NOT NULL DEFAULT '',
  covers_through_id INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
