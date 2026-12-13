import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { openSpectraDb } from "../lib/spectra/db.js";

// Read the newest migration instead of hard-coding a number: a version that drifts
// behind the migrations leaves an open handle when the assertion throws, and the
// temporary folder then cannot be removed on Windows.
const LATEST_SCHEMA_VERSION = Math.max(
  ...readdirSync(new URL("../lib/spectra/migrations/", import.meta.url))
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .map((name) => Number(name.match(/^\d+/)[0])),
);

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
    assert.equal(db.prepare("SELECT MAX(version) AS version FROM schema_version").get().version, LATEST_SCHEMA_VERSION);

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
    assert.equal(second.prepare("SELECT COUNT(*) AS count FROM schema_version").get().count, LATEST_SCHEMA_VERSION);
    assert.equal(second.prepare("SELECT content FROM memories").get().content, "test");
    second.close();
  });
});

test("a legacy database with duplicate chat_log rows still migrates", () => {
  withTempDb((dbPath) => {
    // The shape version 19 left behind, with the duplicate keys a replay could write
    // before chat_log had a unique index.
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE schema_version (version INTEGER NOT NULL);
      INSERT INTO schema_version(version) VALUES (19);
      CREATE TABLE chat_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        jid TEXT NOT NULL,
        msg_id TEXT,
        text TEXT,
        ts INTEGER NOT NULL
      );
      CREATE TABLE chat_access (jid TEXT PRIMARY KEY);
      -- Version 16 created these, so a version 19 database has them.
      CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, state TEXT NOT NULL DEFAULT 'queued');
      CREATE TABLE run_steps (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', started_at INTEGER);
      CREATE TABLE provider_routes (task TEXT PRIMARY KEY, models TEXT NOT NULL, updated_at INTEGER NOT NULL);
      INSERT INTO chat_log(jid, msg_id, text, ts) VALUES
        ('1203@g.us', 'M1', 'older copy', 1),
        ('1203@g.us', 'M1', 'newest copy', 2),
        ('1203@g.us', 'M2', 'only copy', 3),
        ('1203@g.us', NULL, 'status one', 4),
        ('1203@g.us', NULL, 'status two', 5);
    `);
    legacy.close();

    const db = openSpectraDb(dbPath);
    assert.equal(db.prepare("SELECT MAX(version) AS version FROM schema_version").get().version, LATEST_SCHEMA_VERSION);

    const kept = db.prepare("SELECT text FROM chat_log WHERE msg_id = 'M1'").all();
    assert.deepEqual(kept, [{ text: "newest copy" }]);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM chat_log WHERE msg_id IS NULL").get().count, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM chat_log WHERE msg_id = 'M2'").get().count, 1);
    db.close();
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

test("reading the audit log by event uses an index, not a scan of everything ever logged", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const os = (await import("node:os")).default;
  const path = (await import("node:path")).default;
  const { openSpectraDb } = await import("../lib/spectra/db.js");
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-audit-index-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const plan = db
      .prepare("EXPLAIN QUERY PLAN SELECT ts FROM audit_log WHERE event = ? ORDER BY ts DESC LIMIT 5")
      .all("voice_note_sent")
      .map((row) => row.detail)
      .join(" | ");
    assert.match(plan, /idx_audit_log_event_ts/, plan);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
