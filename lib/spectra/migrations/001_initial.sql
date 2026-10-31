CREATE TABLE conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  text TEXT NOT NULL,
  transport TEXT NOT NULL CHECK (transport IN ('whatsapp', 'telegram', 'web')),
  ts INTEGER NOT NULL
);
CREATE INDEX idx_conversations_ts ON conversations(ts);

CREATE TABLE memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content TEXT NOT NULL,
  tags TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped')),
  created_at INTEGER NOT NULL,
  done_at INTEGER
);

CREATE TABLE wins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  sent_at INTEGER,
  was_late INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_reminders_due ON reminders(sent_at, due_at);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  notes TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_events_starts_at ON events(starts_at);

CREATE TABLE state (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE mood_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  intensity REAL NOT NULL CHECK (intensity >= 0 AND intensity <= 1),
  source TEXT NOT NULL CHECK (source IN ('reply', 'owner_message')),
  ts INTEGER NOT NULL
);

CREATE TABLE chat_access (
  jid TEXT PRIMARY KEY,
  label TEXT,
  can_read INTEGER NOT NULL DEFAULT 0 CHECK (can_read IN (0, 1)),
  can_send INTEGER NOT NULL DEFAULT 0 CHECK (can_send IN (0, 1)),
  retention_days INTEGER NOT NULL DEFAULT 14 CHECK (retention_days >= 0),
  updated_at INTEGER NOT NULL
);

CREATE TABLE chat_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jid TEXT NOT NULL,
  sender TEXT,
  sender_name TEXT,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL,
  msg_id TEXT
);
CREATE INDEX idx_chat_log_jid_ts ON chat_log(jid, ts);

CREATE TABLE pending_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'sent', 'failed')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_via TEXT CHECK (decided_via IS NULL OR decided_via IN ('whatsapp', 'telegram', 'web'))
);
CREATE INDEX idx_pending_actions_status_expiry ON pending_actions(status, expires_at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  actor TEXT NOT NULL,
  event TEXT NOT NULL,
  detail TEXT
);
CREATE TRIGGER audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;
CREATE TRIGGER audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE document_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  version INTEGER NOT NULL,
  markdown TEXT NOT NULL,
  docx_path TEXT,
  pdf_path TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (document_id, version)
);

CREATE TABLE web_sessions (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX idx_web_sessions_expires ON web_sessions(expires_at);

CREATE TABLE provider_routes (
  task TEXT PRIMARY KEY CHECK (task IN ('chat', 'checkin', 'summarize', 'docs', 'actions')),
  models TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
