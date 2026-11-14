CREATE TABLE moods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mood TEXT NOT NULL,
  intensity INTEGER NOT NULL CHECK (intensity BETWEEN 1 AND 5),
  reason TEXT,
  set_at INTEGER NOT NULL
);
CREATE INDEX idx_moods_set_at ON moods(set_at DESC);
