-- What the owner has decided for good, as opposed to per-run grants. Written only from the app,
-- never by a model. Self-contained so an older database always opens.
CREATE TABLE IF NOT EXISTS standing_rules (
  action_class TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('free', 'ask', 'handoff')),
  first_use_confirmed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- How far she may go in one app, whatever the rule for the action says: the stricter wins.
CREATE TABLE IF NOT EXISTS app_ceilings (
  app TEXT PRIMARY KEY,
  ceiling TEXT NOT NULL CHECK (ceiling IN ('read', 'draft', 'ask', 'act')),
  updated_at INTEGER NOT NULL
);
