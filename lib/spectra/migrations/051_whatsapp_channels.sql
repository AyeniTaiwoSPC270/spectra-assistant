-- WhatsApp Channels she can post to. WhatsApp has no call that lists the channels an
-- account owns, so each one is kept here the moment she creates it or is given its link.
CREATE TABLE IF NOT EXISTS whatsapp_channels (
  jid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite TEXT,
  role TEXT NOT NULL DEFAULT 'UNKNOWN',
  added_at INTEGER NOT NULL
);
