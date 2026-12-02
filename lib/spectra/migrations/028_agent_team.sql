-- Named agents with a role and a short list of what they may use, and a notebook of
-- their own earlier jobs. Self-contained: no foreign keys to other tables, so an older
-- database can always open.
CREATE TABLE IF NOT EXISTS agent_profiles (
  name TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  tools TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_notes_agent ON agent_notes(agent, id);
