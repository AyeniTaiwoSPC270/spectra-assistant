-- A memory can be found by meaning, not only by a shared word. The vector lives beside
-- the row it describes; sqlite-vec can replace this storage later without changing the
-- retrieval boundary.
ALTER TABLE memories ADD COLUMN embedding BLOB;
ALTER TABLE memories ADD COLUMN embedding_model TEXT;
ALTER TABLE memories ADD COLUMN embedding_dim INTEGER;

CREATE INDEX IF NOT EXISTS idx_memories_embedding_model ON memories(embedding_model);
