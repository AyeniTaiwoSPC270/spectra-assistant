-- Settings she may change from a conversation.
--
-- Nothing here is applied when it is proposed: a row exists so he can see exactly
-- what would change, and it becomes effective only when he says yes. That is the
-- difference between configuring her and her reconfiguring herself.

CREATE TABLE settings_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  proposed_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_at INTEGER,
  decided_via TEXT
);

CREATE INDEX settings_proposals_pending ON settings_proposals(status, proposed_at);
