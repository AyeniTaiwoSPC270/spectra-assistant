-- What she learns, split by the kind of thing it is.
--
-- A lesson is about her own behaviour — a correction he made, a mistake of hers that
-- was caught, or a way of answering that worked — so lessons are shared everywhere she
-- goes. A fact is about one person in one chat, so facts live with that chat.
-- Neither table may hold anything about the four fixed rules: privacy, who she obeys,
-- money, or access to groups. That check is in code, not here.
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('correction', 'mistake', 'worked')),
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lessons_text ON lessons(text);

CREATE TABLE IF NOT EXISTS people_facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  jid TEXT NOT NULL,
  fact TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_people_facts_unique ON people_facts(chat_jid, jid, fact);
CREATE INDEX IF NOT EXISTS idx_people_facts_chat ON people_facts(chat_jid, created_at);
