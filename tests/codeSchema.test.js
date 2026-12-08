import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";

test("migration 040 creates the coding tables", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-schema-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index')")
      .all()
      .map((row) => row.name);
    for (const name of ["code_sessions", "code_events", "code_todos", "code_sessions_live"])
      assert.ok(names.includes(name), `missing ${name}`);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only one active session may exist per repo and worktree", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-schema-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const insert = db.prepare(
      "INSERT INTO code_sessions(repo, worktree, mode, status, started_at, updated_at) VALUES (?, ?, 'manual', ?, 1, 1)",
    );
    insert.run("repo-a", "", "active");
    assert.throws(() => insert.run("repo-a", "", "active"), /UNIQUE/);
    insert.run("repo-b", "", "active");
    insert.run("repo-a", "task-1", "active");
    db.prepare("UPDATE code_sessions SET status = 'done' WHERE repo = 'repo-a' AND worktree = ''").run();
    insert.run("repo-a", "", "active");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM code_sessions").get().n, 4);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
