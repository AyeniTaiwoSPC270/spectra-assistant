-- How he wants her to be with other people: a prefix on her replies, a word she
-- must use, a line to say word for word, going quiet on someone, a tone, hours
-- she stays quiet, or taking that person's requests.
--
-- One row per command, so a seventh behaviour is a new effect rather than a new
-- table. The soft ones (tone, obey) are read into her prompt; the hard ones
-- (prefix, word, exact line, silence, hours) are enforced by the pipeline, the
-- same way voice notes are, because she forgets a prompt and the pipeline does not.
CREATE TABLE IF NOT EXISTS behaviour_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,            -- person | chat | all
  target_jid TEXT,                -- the person or group, when he gave a number
  target_name TEXT,               -- what he calls them, when no number was known
  label TEXT,                     -- for reading the rule back to him
  effect TEXT NOT NULL,
  value TEXT,                     -- the word, the exact line, the tone, the hours
  trigger TEXT,                   -- when their message must say this first
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  cleared_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_behaviour_active ON behaviour_rules(cleared_at, scope, target_jid);
