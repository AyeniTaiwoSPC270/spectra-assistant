CREATE TABLE provider_routes_new (
  task TEXT PRIMARY KEY CHECK (task IN ('chat', 'checkin', 'summarize', 'docs', 'actions', 'initiative')),
  models TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO provider_routes_new SELECT task, models, updated_at FROM provider_routes;
DROP TABLE provider_routes;
ALTER TABLE provider_routes_new RENAME TO provider_routes;
