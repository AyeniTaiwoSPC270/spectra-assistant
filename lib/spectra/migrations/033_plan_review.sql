-- A run can be asked to show its plan and wait for his go-ahead before doing any of it.
-- plan_feedback is what he asked to change; plan_revisions caps how often he can.
ALTER TABLE runs ADD COLUMN plan_review INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN plan_approved_at INTEGER;
ALTER TABLE runs ADD COLUMN plan_feedback TEXT;
ALTER TABLE runs ADD COLUMN plan_revisions INTEGER NOT NULL DEFAULT 0;
