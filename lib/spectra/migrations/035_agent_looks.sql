-- The blob shape and hue the owner picked for a teammate. Self-contained (no foreign key), so an
-- older database always opens; a teammate with no row here gets a look derived from its name.
CREATE TABLE IF NOT EXISTS agent_looks (
  name TEXT PRIMARY KEY,
  shape INTEGER NOT NULL CHECK (shape BETWEEN 0 AND 4),
  hue INTEGER NOT NULL CHECK (hue BETWEEN 0 AND 4),
  updated_at INTEGER NOT NULL
);
