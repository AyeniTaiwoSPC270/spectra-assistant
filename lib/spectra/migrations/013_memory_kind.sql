-- A profile is the handful of things that must be in every prompt regardless of
-- keywords: who he is, what he is building, and how he likes things. Separate from
-- ordinary memories so it can be capped and injected on its own.
ALTER TABLE memories ADD COLUMN kind TEXT NOT NULL DEFAULT 'fact';

CREATE INDEX IF NOT EXISTS idx_memories_kind ON memories(kind);
