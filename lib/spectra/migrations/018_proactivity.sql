-- Phase 4: things she watches, and the queue that keeps her from talking over him.
CREATE TABLE IF NOT EXISTS watchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('web', 'email', 'run_overdue')),
  target TEXT NOT NULL,
  label TEXT,
  condition TEXT,
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  last_checked_at INTEGER,
  last_state TEXT,
  notify_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_watchers_due ON watchers(active, last_checked_at);

-- One row per proactive message that actually went out. The daily cap counts this,
-- not model decisions, so a restart cannot talk to him twice.
CREATE TABLE IF NOT EXISTS proactive_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  chars INTEGER NOT NULL DEFAULT 0,
  channel TEXT
);
CREATE INDEX IF NOT EXISTS idx_proactive_log_ts ON proactive_log(ts);

-- A message held for quiet hours, or because the day's cap is reached. Nothing
-- secret goes here; only text the owner was always meant to see.
CREATE TABLE IF NOT EXISTS proactive_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  urgent INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_proactive_outbox_pending ON proactive_outbox(sent_at, id);
