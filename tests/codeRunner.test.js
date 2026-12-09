import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeApprovals } from "../lib/spectra/coding/approvals.js";
import { createCodeRunner } from "../lib/spectra/coding/runner.js";

function setup(replies) {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-code-runner-"));
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  writeFileSync(path.join(root, "a.js"), "one\n");
  const db = openSpectraDb(path.join(root, "spectra.db"));
  const events = new EventEmitter();
  const emitted = [];
  events.on("event", (event) => emitted.push(event));
  let turn = 0;
  const provider = { async generate() { turn += 1; return replies.shift() ?? { text: "done", toolCalls: [] }; } };
  const approvals = createCodeApprovals({ db, ttlMs: 5_000 });
  const runner = createCodeRunner({ db, provider, approvals, events, env: {}, shellEnvironment: () => ({ SPECTRA_WORKSPACE: root }) });
  return { root, db, events, emitted, runner, approvals, get turn() { return turn; } };
}

test("a run starts in the background, emits events and closes verified", async () => {
  const ctx = setup([{ text: "done, nothing to change", toolCalls: [] }]);
  try {
    const started = ctx.runner.start({ repoPath: ctx.root, repo: "demo", mode: "plan", goal: "look around", origin: "app" });
    assert.equal(started.ok, true);
    assert.equal(started.started, true);
    await ctx.runner.settled(started.sessionId);
    assert.equal(ctx.runner.state(started.sessionId).running, false);
    const session = ctx.db.prepare("SELECT status, origin, repo_path FROM code_sessions WHERE id = ?").get(started.sessionId);
    assert.equal(session.status, "done");
    assert.equal(session.origin, "app");
    assert.equal(session.repo_path, ctx.root);
    assert.ok(ctx.emitted.some((event) => event.type === "code_event" && event.sessionId === started.sessionId));
  } finally {
    ctx.db.close();
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test("an approval waits for a decision and a stop cancels the turn", async () => {
  const ctx = setup([
    {
      text: "editing",
      toolCalls: [
        { id: "c1", type: "function", function: { name: "edit_file", arguments: JSON.stringify({ path: "a.js", oldString: "one", newString: "two" }) } },
      ],
    },
    { text: "changed it", toolCalls: [] },
  ]);
  try {
    const started = ctx.runner.start({ repoPath: ctx.root, repo: "demo", mode: "manual", goal: "edit", origin: "cli" });
    const [approval] = await ctx.runner.waitForApproval(started.sessionId, 2_000);
    assert.equal(approval.tool, "edit_file");
    assert.ok(ctx.emitted.some((event) => event.type === "code_approval"));
    ctx.runner.decide(approval.id, true, "owner");
    await ctx.runner.settled(started.sessionId);

    const second = ctx.runner.start({ repoPath: ctx.root, repo: "demo", mode: "acceptEdits", goal: "again", origin: "cli" });
    ctx.runner.stop(second.sessionId);
    await ctx.runner.settled(second.sessionId);
    assert.equal(ctx.runner.state(second.sessionId).cancelled, true);
  } finally {
    ctx.db.close();
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test("a stuck session is closed as failed when the server starts again", async () => {
  const ctx = setup([]);
  let started;
  try {
    started = ctx.runner.start({ repoPath: ctx.root, repo: "demo", mode: "plan", goal: "x", origin: "app" });
    ctx.db.prepare("UPDATE code_sessions SET status = 'active' WHERE id = ?").run(started.sessionId);
    assert.equal(ctx.runner.recover(), 1);
    assert.equal(ctx.db.prepare("SELECT status FROM code_sessions WHERE id = ?").get(started.sessionId).status, "failed");
  } finally {
    await ctx.runner.settled(started?.sessionId);
    ctx.db.close();
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test("what a session ended by saying is kept, and a failed run keeps its reason and never the error's own words", async () => {
  const done = setup([{ text: "The project is a tiny demo.", toolCalls: [] }]);
  try {
    const started = done.runner.start({ repoPath: done.root, repo: "demo", mode: "plan", goal: "what is this?", origin: "app" });
    await done.runner.settled(started.sessionId);
    assert.equal(done.db.prepare("SELECT result_text FROM code_sessions WHERE id = ?").get(started.sessionId).result_text, "The project is a tiny demo.");
  } finally {
    done.db.close();
    rmSync(done.root, { recursive: true, force: true });
  }
  const broken = setup([]);
  try {
    const provider = { async generate() { throw Object.assign(new Error("secret detail the owner should not see"), { code: "HTTP_400" }); } };
    const { createCodeRunner } = await import("../lib/spectra/coding/runner.js");
    const { createCodeApprovals } = await import("../lib/spectra/coding/approvals.js");
    const runner = createCodeRunner({ db: broken.db, provider, approvals: createCodeApprovals({ db: broken.db }), events: broken.events, env: {} });
    const started = runner.start({ repoPath: broken.root, repo: "demo", mode: "plan", goal: "x", origin: "app" });
    await runner.settled(started.sessionId);
    const row = broken.db.prepare("SELECT status, result_text FROM code_sessions WHERE id = ?").get(started.sessionId);
    assert.equal(row.status, "failed");
    assert.equal(row.result_text, "This session failed: HTTP_400.");
  } finally {
    broken.db.close();
    rmSync(broken.root, { recursive: true, force: true });
  }
});
