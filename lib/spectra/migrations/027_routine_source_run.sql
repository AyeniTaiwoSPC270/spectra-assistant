-- A routine saved from a finished run remembers which run it came from, so the same run
-- cannot be saved twice. A table of its own, not a column on routines: an older database
-- may not have routines yet when this runs, and a migration must never stop one opening.
CREATE TABLE IF NOT EXISTS routine_sources (
  run_id INTEGER PRIMARY KEY,
  routine_id INTEGER NOT NULL
);
