-- Group participation: how present she is, and the limits that keep her from
-- becoming the loudest person in the room.
--
-- Existing rows start at 'responsive': she answers when named, and nothing else
-- changes until the owner raises the level himself.

ALTER TABLE chat_access ADD COLUMN group_level TEXT NOT NULL DEFAULT 'responsive'
  CHECK (group_level IN ('silent', 'responsive', 'social', 'active'));
ALTER TABLE chat_access ADD COLUMN group_muted INTEGER NOT NULL DEFAULT 0
  CHECK (group_muted IN (0, 1));
ALTER TABLE chat_access ADD COLUMN group_ambient INTEGER NOT NULL DEFAULT 0
  CHECK (group_ambient IN (0, 1));
ALTER TABLE chat_access ADD COLUMN group_reactions INTEGER NOT NULL DEFAULT 1
  CHECK (group_reactions IN (0, 1));
ALTER TABLE chat_access ADD COLUMN group_digest INTEGER NOT NULL DEFAULT 0
  CHECK (group_digest IN (0, 1));

-- Older route tables had a narrow CHECK, so a new task could not be seeded at all.
-- The task list is validated in code now; this table only stores choices.
CREATE TABLE provider_routes_new (
  task TEXT PRIMARY KEY,
  models TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO provider_routes_new(task, models, updated_at)
  SELECT task, models, updated_at FROM provider_routes;
DROP TABLE provider_routes;
ALTER TABLE provider_routes_new RENAME TO provider_routes;
