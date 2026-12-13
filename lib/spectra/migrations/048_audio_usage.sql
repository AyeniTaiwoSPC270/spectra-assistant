-- Voice models are counted in seconds of audio listened to and characters spoken, not tokens.
ALTER TABLE model_usage ADD COLUMN audio_seconds REAL NOT NULL DEFAULT 0;
ALTER TABLE model_usage ADD COLUMN chars INTEGER NOT NULL DEFAULT 0;
