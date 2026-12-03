-- The goal a reply started, so the chat can show it as a live card under that message.
-- channel_id is 'general' or a channel's id as text; message_id is the id in conversations
-- (for general) or channel_messages (for a topic channel).
CREATE TABLE IF NOT EXISTS message_runs (
  channel_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  run_id INTEGER NOT NULL,
  PRIMARY KEY (channel_id, message_id, run_id)
);
