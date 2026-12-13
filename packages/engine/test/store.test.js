import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore, defaultHome } from "../src/store.js";
import { createFileAudit } from "../src/audit.js";
import { createCodeSessions } from "../src/session.js";

test("openStore creates the coding tables and can be opened twice", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-store-"));
  try {
    const file = path.join(dir, "nested", "sessions.db");
    openStore(file).close();
    const db = openStore(file);
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    for (const name of ["code_sessions", "code_events", "code_todos", "code_approvals", "code_memory", "code_checkpoints", "code_jobs"])
      assert.ok(names.includes(name), `missing ${name}`);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session can be opened, written to and read back from the standalone store", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-store-"));
  try {
    const db = openStore(path.join(dir, "s.db"));
    const sessions = createCodeSessions({ db });
    const { session } = sessions.open({ repo: "/work/app", mode: "plan", goal: "habit tracker" });
    sessions.append(session.id, { kind: "note", tool: "x" });
    assert.equal(sessions.events(session.id).length, 1);
    assert.equal(sessions.get(session.id).goal, "habit tracker");
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("defaultHome honours SPECTRA_CODE_HOME", () => {
  assert.equal(defaultHome({ SPECTRA_CODE_HOME: "/x/y" }), "/x/y");
  assert.equal(defaultHome({}), path.join(os.homedir(), ".spectra-code"));
});

test("the file audit appends one JSON line per event", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-audit-"));
  try {
    const file = path.join(dir, "audit.log");
    const audit = createFileAudit(file);
    audit(null, 1700000000000, "code_tool_call", { tool: "edit_file", verdict: "run" });
    audit(null, 1700000000001, "code_session_closed", { status: "done" });
    const lines = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(lines.length, 2);
    assert.deepEqual(lines[0], { ts: 1700000000000, event: "code_tool_call", detail: { tool: "edit_file", verdict: "run" } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
