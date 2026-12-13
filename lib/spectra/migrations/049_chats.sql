-- Separate chats for the phone app. A chat is a channel row with kind 'chat': its messages already
-- live in channel_messages, so all it needs is a title, a pin and a last-touched time.
-- Topic channels keep kind 'channel' and are unchanged.
ALTER TABLE channels ADD COLUMN kind TEXT NOT NULL DEFAULT 'channel';
ALTER TABLE channels ADD COLUMN title TEXT;
ALTER TABLE channels ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channels ADD COLUMN updated_at INTEGER;
CREATE INDEX IF NOT EXISTS idx_channels_chats ON channels(kind, archived_at, pinned, updated_at);
