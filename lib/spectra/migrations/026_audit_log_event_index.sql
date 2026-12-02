-- audit_log is kept for good and every owner turn reads it by event ("voice notes sent",
-- usage counts, the dashboard). Without an index each of those scanned the whole table:
-- about 74 ms per query at 300,000 rows, on the one thread that answers him.
--
-- The table is created first only if it is missing (same definition as 001), so this
-- migration cannot stop a database from opening, which is how 27 November went down.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  actor TEXT NOT NULL,
  event TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_log_event_ts ON audit_log(event, ts);
