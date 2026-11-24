-- A memory that had a date of its own should not outlive it. Consolidation deletes rows
-- whose expires_at has passed; rows without a date are kept forever.
ALTER TABLE memories ADD COLUMN expires_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_memories_expiry ON memories(expires_at);
