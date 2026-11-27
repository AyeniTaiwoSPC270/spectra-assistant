-- Group reading: keep the message around the words, not only the words.
--
-- Existing rows stay valid. A row written before this migration reads as kind
-- 'text' with no quote, mention, forward or media metadata.

ALTER TABLE chat_log ADD COLUMN quoted_msg_id TEXT;
ALTER TABLE chat_log ADD COLUMN quoted_author_jid TEXT;
ALTER TABLE chat_log ADD COLUMN quoted_author_name TEXT;
ALTER TABLE chat_log ADD COLUMN quoted_text TEXT;
ALTER TABLE chat_log ADD COLUMN mentions TEXT;
ALTER TABLE chat_log ADD COLUMN forwarded INTEGER NOT NULL DEFAULT 0 CHECK (forwarded IN (0, 1));
ALTER TABLE chat_log ADD COLUMN kind TEXT NOT NULL DEFAULT 'text';
ALTER TABLE chat_log ADD COLUMN media_text TEXT;
ALTER TABLE chat_log ADD COLUMN media_meta TEXT;
ALTER TABLE chat_log ADD COLUMN edited_at INTEGER;
ALTER TABLE chat_log ADD COLUMN deleted_at INTEGER;

-- Older builds could log the same message twice (a replay or a retry), so duplicate
-- keys exist on long-lived databases. The index below is what makes chat_log an
-- upsert target, and one live database is enough to make CREATE UNIQUE INDEX abort
-- the whole migration, so the older copy of a repeated id is dropped here. Rows with
-- no message id are left alone: the index is partial, and those are distinct rows.
DELETE FROM chat_log
WHERE msg_id IS NOT NULL
  AND rowid <> (
    SELECT kept.rowid FROM chat_log AS kept
    WHERE kept.jid = chat_log.jid AND kept.msg_id = chat_log.msg_id
    ORDER BY kept.ts DESC, kept.rowid DESC
    LIMIT 1
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_log_chat_msg
  ON chat_log(jid, msg_id) WHERE msg_id IS NOT NULL;

-- The people in a group, kept by the address WhatsApp actually uses. A LID and a
-- phone form can both name the same person; both are kept so a block does not miss.
CREATE TABLE IF NOT EXISTS group_members (
  chat_jid TEXT NOT NULL,
  member_jid TEXT NOT NULL,
  member_alt_jid TEXT,
  phone_jid TEXT,
  display_name TEXT,
  names TEXT NOT NULL DEFAULT '[]',
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  last_spoke_at INTEGER,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin', 'left')),
  PRIMARY KEY (chat_jid, member_jid)
);
CREATE INDEX IF NOT EXISTS idx_group_members_recent
  ON group_members(chat_jid, last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_group_members_phone
  ON group_members(chat_jid, phone_jid);

-- Reactions, edits, deletes and group system events. No message body is copied
-- here; a reaction's emoji and the ids are enough to reconstruct the signal.
CREATE TABLE IF NOT EXISTS group_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  msg_id TEXT,
  actor_jid TEXT,
  actor_name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('reaction', 'edit', 'delete', 'system', 'forward')),
  emoji TEXT,
  target_msg_id TEXT,
  detail TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_signals_chat_ts
  ON group_signals(chat_jid, ts DESC);

-- A member can stop replies, stop new facts, or both. These are their choices,
-- not instructions to the model, and they are checked before a token is spent.
CREATE TABLE IF NOT EXISTS group_optouts (
  chat_jid TEXT NOT NULL,
  member_jid TEXT NOT NULL,
  stop_replies INTEGER NOT NULL DEFAULT 0 CHECK (stop_replies IN (0, 1)),
  no_memory INTEGER NOT NULL DEFAULT 0 CHECK (no_memory IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (chat_jid, member_jid)
);

-- Every line she puts in a group. The rate limiter reads this, so it stores ids,
-- a coarse kind and whether a model backed it, never the words themselves.
CREATE TABLE IF NOT EXISTS group_outbound (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  member_jid TEXT,
  msg_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('reply', 'reaction', 'unsolicited_reply', 'cooldown')),
  model_backed INTEGER NOT NULL DEFAULT 0 CHECK (model_backed IN (0, 1)),
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_outbound_chat_ts
  ON group_outbound(chat_jid, ts DESC);
CREATE INDEX IF NOT EXISTS idx_group_outbound_member_ts
  ON group_outbound(chat_jid, member_jid, ts DESC);

-- Called image reading is always available when vision is configured. Ambient
-- image/media reading is an explicit owner opt-in per group.
ALTER TABLE chat_access ADD COLUMN image_reading INTEGER NOT NULL DEFAULT 0 CHECK (image_reading IN (0, 1));
ALTER TABLE chat_access ADD COLUMN media_reading INTEGER NOT NULL DEFAULT 0 CHECK (media_reading IN (0, 1));
