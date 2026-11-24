-- Where a memory came from. She could only write one when she chose to save it;
-- facts read from his ordinary conversation are marked 'auto' so they can be listed
-- and removed in bulk without touching what he told her himself.
ALTER TABLE memories ADD COLUMN source TEXT NOT NULL DEFAULT 'owner_told';

CREATE INDEX IF NOT EXISTS idx_memories_source ON memories(source);
