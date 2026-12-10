-- Taste: the owner's style guide, the variants they picked between, and the designs she has shown them.
CREATE TABLE IF NOT EXISTS design_choices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brief TEXT NOT NULL,
  options_json TEXT NOT NULL,
  picked TEXT NOT NULL,
  reason TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS design_gallery (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brief TEXT NOT NULL,
  title TEXT NOT NULL,
  score_failures INTEGER NOT NULL DEFAULT 0,
  critique_json TEXT,
  artifact TEXT,
  created_at INTEGER NOT NULL
);
