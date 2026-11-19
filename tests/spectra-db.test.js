import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";

function withTempDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-db-test-"));
  const dbPath = path.join(dir, "spectra.db");
  try {
    run(dbPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("fresh database applies the initial migration and enables WAL", () => {
  withTempDb((dbPath) => {
    const db = openSpectraDb(dbPath);
    assert.equal(db.pragma("journal_mode", { simple: true }).toLowerCase(), "wal");
    assert.equal(db.prepare("SELECT MAX(version) AS version FROM schema_version").get().version, 9);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map(({ name }) => name);
    for (const table of [
      "conversations",
      "memories",
      "goals",
      "wins",
      "reminders",
      "events",
      "state",
      "mood_log",
      "chat_access",
      "chat_log",
      "pending_actions",
      "audit_log",
      "documents",
      "document_versions",
      "web_sessions",
      "provider_routes",
      "moods",
      "instructions",
      "guest_access",
      "guest_log",
      "guest_requests",
      "lessons",
      "people_facts",
      "behaviour_rules",
      "tasks",
      "task_runs",
      "saved_statuses",
    ]) {
      assert.ok(tables.includes(table), `missing table ${table}`);
    }
    db.close();
  });
});

test("reopening an existing database is idempotent", () => {
  withTempDb((dbPath) => {
    const first = openSpectraDb(dbPath);
    first.prepare("INSERT INTO memories(content, created_at, updated_at) VALUES (?, ?, ?)").run("test", 1, 1);
    first.close();

    const second = openSpectraDb(dbPath);
    assert.equal(second.prepare("SELECT COUNT(*) AS count FROM schema_version").get().count, 9);
    assert.equal(second.prepare("SELECT content FROM memories").get().content, "test");
    second.close();
  });
});

test("audit log cannot be updated or deleted", () => {
  withTempDb((dbPath) => {
    const db = openSpectraDb(dbPath);
    db.prepare("INSERT INTO audit_log(ts, actor, event) VALUES (?, ?, ?)").run(1, "system", "test");
    assert.throws(() => db.prepare("UPDATE audit_log SET event = ? WHERE id = 1").run("changed"), /append-only/);
    assert.throws(() => db.prepare("DELETE FROM audit_log WHERE id = 1").run(), /append-only/);
    db.close();
  });
});
