-- Things she asked his phone for. Only the request is kept here: the phone's answer is data from
-- his phone, held in memory with the waiting turn and never written to the database. Nothing here
-- is copied into audit_log with its contents.
CREATE TABLE IF NOT EXISTS phone_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  capability TEXT NOT NULL,
  args TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'answered', 'denied', 'expired')),
  created_at INTEGER NOT NULL,
  answered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_phone_requests_status ON phone_requests(status, id);
