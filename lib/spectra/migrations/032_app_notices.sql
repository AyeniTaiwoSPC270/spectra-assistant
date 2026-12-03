-- Everything she tells him without being asked, kept so a phone that was asleep, offline or
-- not yet paired can catch up, and so the morning timeline has something to read. Only text
-- he was always meant to see; nothing secret goes here.
CREATE TABLE IF NOT EXISTS app_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  event TEXT,
  run_id INTEGER,
  urgent INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_notices_ts ON app_notices(ts);
