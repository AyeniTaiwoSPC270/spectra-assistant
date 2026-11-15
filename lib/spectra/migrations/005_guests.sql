-- People who are not the owner, and what she is allowed to say to them.
--
-- In an enabled group anybody who names her is answered, so an absent row means
-- "allowed". A row exists to refuse someone ('blocked') or to hold a stranger's
-- private message ('pending') until the owner decides.
CREATE TABLE IF NOT EXISTS guest_access (
  jid TEXT NOT NULL,
  chat_jid TEXT NOT NULL,
  label TEXT,
  status TEXT NOT NULL DEFAULT 'allowed' CHECK (status IN ('allowed', 'blocked', 'pending')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (jid, chat_jid)
);
CREATE INDEX IF NOT EXISTS idx_guest_access_chat ON guest_access(chat_jid, status);

-- What she and a stranger said to each other. Kept apart from `conversations`,
-- which is the owner's private line: nothing here is ever read back to him.
CREATE TABLE IF NOT EXISTS guest_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jid TEXT NOT NULL,
  chat_jid TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('guest', 'spectra')),
  text TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_guest_log_thread ON guest_log(chat_jid, jid, ts);

-- A stranger's private message and the answer she would give if he lets her.
CREATE TABLE IF NOT EXISTS guest_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jid TEXT NOT NULL,
  chat_jid TEXT NOT NULL,
  name TEXT,
  text TEXT NOT NULL,
  draft TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'allowed', 'blocked')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_guest_requests_status ON guest_requests(status, created_at);
