import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeApprovals } from "../lib/spectra/coding/approvals.js";

function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-approvals-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let clock = 1_000;
  return { dir, db, approvals: createCodeApprovals({ db, now: () => clock, ttlMs: 60_000, tick: (ms) => (clock += ms) }) };
}

test("a request is pending, then decided once and only once", () => {
  const { dir, db, approvals } = setup();
  try {
    const made = approvals.request({ sessionId: 1, callId: "c1", tool: "edit_file", args: { path: "a.js" }, label: "edit a.js" });
    assert.equal(made.ok, true);
    assert.equal(approvals.pending().length, 1);
    assert.equal(approvals.decide(made.id, true, "owner").ok, true);
    assert.equal(approvals.pending().length, 0);
    assert.equal(approvals.decide(made.id, true, "owner").code, "ALREADY_DECIDED");
    const row = db.prepare("SELECT status, decided_by FROM code_approvals WHERE id = ?").get(made.id);
    assert.equal(row.status, "approved");
    assert.equal(row.decided_by, "owner");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unanswered request expires instead of waiting forever", () => {
  const { dir, db, approvals } = setup();
  try {
    const made = approvals.request({ sessionId: 1, callId: "c1", tool: "run_command", args: { command: "yarn install" }, label: "install" });
    const expired = approvals.sweep();
    assert.equal(expired, 0, "not yet");
    approvals.tick(61_000);
    assert.equal(approvals.sweep(), 1);
    assert.equal(approvals.decide(made.id, false, "owner").code, "EXPIRED");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("arguments are stored as a hash and a bounded excerpt, never the whole file", () => {
  const { dir, db, approvals } = setup();
  try {
    const made = approvals.request({ sessionId: 1, callId: "c1", tool: "write_file", args: { path: "a.js", content: "x".repeat(50_000) }, label: "write a.js" });
    const row = db.prepare("SELECT args_sha, args_json FROM code_approvals WHERE id = ?").get(made.id);
    assert.match(row.args_sha, /^[0-9a-f]{16}$/);
    assert.ok(row.args_json.length <= 2_000);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
