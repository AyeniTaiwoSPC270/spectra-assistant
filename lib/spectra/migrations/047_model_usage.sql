-- What each model route has used: one row per day, provider and model.
-- Counts only; no prompts or replies are stored here.
CREATE TABLE IF NOT EXISTS model_usage (
  day TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  failed_calls INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  priced_calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider, model)
);

-- Steps left pending or active on a run that was cancelled or finished are never going to run.
-- A failed run is left alone: the owner can retry it from where it stopped, which needs them.
UPDATE run_steps SET status = 'skipped', started_at = NULL
  WHERE status IN ('pending', 'active')
    AND run_id IN (SELECT id FROM runs WHERE state IN ('cancelled', 'done'));

CREATE TRIGGER IF NOT EXISTS runs_end_settles_steps
AFTER UPDATE OF state ON runs
WHEN NEW.state IN ('cancelled', 'done')
BEGIN
  UPDATE run_steps SET status = 'skipped', started_at = NULL
    WHERE run_id = NEW.id AND status IN ('pending', 'active');
END;
