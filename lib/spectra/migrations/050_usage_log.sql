-- One row per model request, so the app can show each call and what it was for.
-- Numbers and labels only: no prompt or reply text is ever stored here.
CREATE TABLE IF NOT EXISTS model_usage_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'chat',
  ok INTEGER NOT NULL DEFAULT 1,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  audio_seconds REAL NOT NULL DEFAULT 0,
  chars INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS model_usage_log_model ON model_usage_log (provider, model, at);
CREATE INDEX IF NOT EXISTS model_usage_log_at ON model_usage_log (at);

-- The newest quota a provider reported in its response headers (Groq sends them).
CREATE TABLE IF NOT EXISTS provider_limits (
  provider TEXT PRIMARY KEY,
  limit_requests INTEGER,
  remaining_requests INTEGER,
  reset_requests_at INTEGER,
  limit_tokens INTEGER,
  remaining_tokens INTEGER,
  reset_tokens_at INTEGER,
  updated_at INTEGER NOT NULL
);
