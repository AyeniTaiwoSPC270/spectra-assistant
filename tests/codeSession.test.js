import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";

function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-session-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let clock = 1_000;
  const sessions = createCodeSessions({ db, now: () => (clock += 10) });
  return { dir, db, sessions };
}

test("a session opens once per repo, logs events and closes with its outcome", () => {
  const { dir, db, sessions } = setup();
  try {
    const opened = sessions.open({ repo: "repo-a", mode: "acceptEdits", model: "anthropic:claude-haiku-5-5", goal: "fix tests" });
    assert.equal(opened.ok, true);
    assert.equal(opened.session.mode, "acceptEdits");
    assert.equal(sessions.open({ repo: "repo-a", mode: "manual" }).code, "SESSION_ACTIVE");

    const id = opened.session.id;
    sessions.append(id, { kind: "tool_call", tool: "edit_file", verdict: "run", args: { path: "a.js", content: "secret\n" } });
    sessions.append(id, { kind: "tool_result", tool: "edit_file", resultCode: "OK" });
    const events = sessions.events(id);
    assert.equal(events.length, 2);
    assert.deepEqual(events.map((event) => event.seq), [1, 2]);
    assert.equal(events[0].args_json.includes("secret"), false, "arguments are stored as a hash, not contents");
    assert.match(events[0].args_sha, /^[0-9a-f]{16}$/);

    const closed = sessions.close(id, { status: "done", verifyState: "verified", costUsd: 0.12 });
    assert.equal(closed.ok, true);
    const row = db.prepare("SELECT * FROM code_sessions WHERE id = ?").get(id);
    assert.equal(row.status, "done");
    assert.equal(row.verify_state, "verified");
    assert.equal(row.cost_usd, 0.12);
    assert.equal(sessions.open({ repo: "repo-a", mode: "manual" }).ok, true, "a closed session frees the repo");

    const audited = db.prepare("SELECT event, detail FROM audit_log ORDER BY id").all();
    assert.deepEqual(
      audited.map((row) => row.event),
      ["code_session_opened", "code_session_closed", "code_session_opened"],
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("todos are replaced as a list and survive a reopen", () => {
  const { dir, db, sessions } = setup();
  try {
    const id = sessions.open({ repo: "repo-b", mode: "plan", goal: "read" }).session.id;
    sessions.setTodos(id, [{ text: "read the tests", state: "done" }, { text: "write the fix", state: "pending" }]);
    assert.deepEqual(sessions.todos(id).map((todo) => [todo.text, todo.state]), [
      ["read the tests", "done"],
      ["write the fix", "pending"],
    ]);
    sessions.setTodos(id, [{ text: "only one", state: "active" }]);
    assert.equal(sessions.todos(id).length, 1);
    assert.equal(sessions.get(id).goal, "read");
    assert.equal(sessions.active("repo-b")?.id, id);
    assert.equal(sessions.setTodos(id, Array.from({ length: 31 }, () => ({ text: "x", state: "pending" }))).code, "TOO_MANY_TODOS");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
