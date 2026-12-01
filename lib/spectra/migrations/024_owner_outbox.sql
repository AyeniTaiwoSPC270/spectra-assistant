-- Every reply to the owner, from the moment it is ready until it is handed to a
-- transport. A send that times out or finds both transports down is retried from
-- here instead of being lost; the WhatsApp message id is fixed when the row is
-- written, so a retry repeats the same message rather than creating a second one.
-- The text is cleared once it has gone out: conversations already keeps the reply.
CREATE TABLE IF NOT EXISTS owner_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  origin TEXT NOT NULL,
  destination TEXT,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  msg_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error TEXT,
  transport TEXT,
  sent_at INTEGER,
  delivered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_owner_outbox_due ON owner_outbox(state, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_owner_outbox_msg ON owner_outbox(msg_id);
