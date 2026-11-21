-- A betting sheet she can actually read back: what was picked, at what price, why,
-- and what happened to it. Nothing here places a bet; a row only exists because he
-- asked her to remember one.
CREATE TABLE IF NOT EXISTS bets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  fixture_id TEXT,
  league TEXT,
  home TEXT,
  away TEXT,
  kickoff INTEGER,
  market TEXT NOT NULL,              -- 1x2 | double_chance | totals | btts | handicap | corners | cards | props
  selection TEXT NOT NULL,
  odds REAL NOT NULL,
  model_prob REAL,
  edge REAL,
  units REAL NOT NULL DEFAULT 1,
  stake_naira REAL,
  status TEXT NOT NULL DEFAULT 'open', -- open | won | lost | void
  settled_at INTEGER,
  payout_naira REAL,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'manual' -- manual | chat | preview
);

CREATE INDEX IF NOT EXISTS idx_bets_status ON bets(status, created_at);
CREATE INDEX IF NOT EXISTS idx_bets_kickoff ON bets(kickoff);

-- The free football plan is 100 calls a day, so every response that is still true is
-- kept and served from here instead of being bought again.
CREATE TABLE IF NOT EXISTS betting_cache (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS betting_calls (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL
);

-- Team corner and card samples, gathered free of charge from matches she is already
-- looking at. Corners are not in the season statistics, so this is the only honest
-- way to know a team's pace without spending a request per match.
CREATE TABLE IF NOT EXISTS betting_samples (
  fixture_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  corners REAL,
  corners_against REAL,
  cards REAL,
  cards_against REAL,
  taken_at INTEGER NOT NULL,
  PRIMARY KEY (fixture_id, team_id)
);
