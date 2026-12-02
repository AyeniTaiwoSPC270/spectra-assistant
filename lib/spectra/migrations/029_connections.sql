-- Accounts she is signed in to. The secret column is AES-256-GCM ciphertext; the key
-- lives outside the database. Self-contained, so an older database always opens.
CREATE TABLE IF NOT EXISTS connections (
  provider TEXT PRIMARY KEY,
  secret TEXT NOT NULL,
  meta TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
