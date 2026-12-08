import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeCheckpoints } from "../lib/spectra/coding/checkpoints.js";

// A Windows checkout may convert line endings, which is not what these tests are about.
const read = (root, file) => readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const git = (root, ...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] }).toString("utf8").trim();

function setup({ commit = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-code-checkpoint-"));
  git(root, "init", "-q");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  writeFileSync(path.join(root, ".gitignore"), "ignored.log\n");
  writeFileSync(path.join(root, "a.js"), "one\n");
  writeFileSync(path.join(root, "staged.js"), "base\n");
  if (commit) {
    git(root, "add", ".");
    git(root, "commit", "-qm", "initial");
  }
  const db = openSpectraDb(path.join(root, "spectra.db"));
  // The database lives in the repo only for this test, so keep it out of every checkpoint.
  writeFileSync(path.join(root, ".git", "info", "exclude"), "spectra.db*\n");
  let clock = 1_000;
  return { root, db, checkpoints: createCodeCheckpoints({ db, now: () => (clock += 1) }) };
}
const done = ({ root, db }) => (db.close(), rmSync(root, { recursive: true, force: true }));

test("a checkpoint holds uncommitted and untracked work and leaves the owner's index and HEAD alone", () => {
  const ctx = setup();
  try {
    writeFileSync(path.join(ctx.root, "a.js"), "edited\n");
    writeFileSync(path.join(ctx.root, "staged.js"), "staged change\n");
    git(ctx.root, "add", "staged.js");
    writeFileSync(path.join(ctx.root, "new.js"), "brand new\n");
    writeFileSync(path.join(ctx.root, "ignored.log"), "noise\n");
    const before = { status: git(ctx.root, "status", "--porcelain"), staged: git(ctx.root, "diff", "--cached"), head: git(ctx.root, "rev-parse", "HEAD") };

    const made = ctx.checkpoints.create({ root: ctx.root, sessionId: 1, seq: 1 });
    assert.equal(made.ok, true);
    assert.equal(git(ctx.root, "show", `${made.sha}:a.js`), "edited");
    assert.equal(git(ctx.root, "show", `${made.sha}:new.js`), "brand new");
    assert.equal(git(ctx.root, "ls-tree", "-r", "--name-only", made.sha).includes("ignored.log"), false, "ignored files are left out");
    assert.deepEqual({ status: git(ctx.root, "status", "--porcelain"), staged: git(ctx.root, "diff", "--cached"), head: git(ctx.root, "rev-parse", "HEAD") }, before);
    assert.equal(git(ctx.root, "rev-parse", "refs/spectra/1/1"), made.sha);
  } finally {
    done(ctx);
  }
});

test("restoring brings back older contents, deletes later files and leaves HEAD where it was", () => {
  const ctx = setup();
  try {
    writeFileSync(path.join(ctx.root, "a.js"), "first edit\n");
    const first = ctx.checkpoints.create({ root: ctx.root, sessionId: 1, seq: 1 });
    writeFileSync(path.join(ctx.root, "a.js"), "second edit\n");
    writeFileSync(path.join(ctx.root, "later.js"), "made after the first checkpoint\n");
    rmSync(path.join(ctx.root, "staged.js"));
    const second = ctx.checkpoints.create({ root: ctx.root, sessionId: 1, seq: 2 });
    writeFileSync(path.join(ctx.root, "a.js"), "third edit\n");
    const head = git(ctx.root, "rev-parse", "HEAD");

    const restored = ctx.checkpoints.restore({ root: ctx.root, sessionId: 1, sha: first.sha });
    assert.equal(restored.ok, true);
    assert.equal(read(ctx.root, "a.js"), "first edit\n");
    assert.equal(existsSync(path.join(ctx.root, "later.js")), false, "a file created after the checkpoint is gone");
    assert.equal(read(ctx.root, "staged.js"), "base\n","a deletion since the checkpoint is undone");
    assert.deepEqual(restored.removed, ["later.js"]);
    assert.equal(git(ctx.root, "rev-parse", "HEAD"), head);
    assert.equal(git(ctx.root, "diff", "--cached"), "", "nothing was staged by the restore");

    assert.equal(ctx.checkpoints.restore({ root: ctx.root, sessionId: 1, sha: second.sha }).ok, true);
    assert.equal(read(ctx.root, "a.js"), "second edit\n");
    assert.equal(existsSync(path.join(ctx.root, "later.js")), true);
    assert.equal(existsSync(path.join(ctx.root, "staged.js")), false);
  } finally {
    done(ctx);
  }
});

test("a checkpoint from another session is refused, and a merge in progress blocks a restore", () => {
  const ctx = setup();
  try {
    const made = ctx.checkpoints.create({ root: ctx.root, sessionId: 1, seq: 1 });
    assert.equal(ctx.checkpoints.restore({ root: ctx.root, sessionId: 2, sha: made.sha }).code, "NO_SUCH_CHECKPOINT");
    writeFileSync(path.join(ctx.root, ".git", "MERGE_HEAD"), `${git(ctx.root, "rev-parse", "HEAD")}\n`);
    assert.equal(ctx.checkpoints.restore({ root: ctx.root, sessionId: 1, sha: made.sha }).code, "MID_MERGE");
  } finally {
    done(ctx);
  }
});

test("a repository with no commits is refused with a reason", () => {
  const ctx = setup({ commit: false });
  try {
    const made = ctx.checkpoints.create({ root: ctx.root, sessionId: 1, seq: 1 });
    assert.equal(made.ok, false);
    assert.equal(made.code, "NO_COMMITS");
  } finally {
    done(ctx);
  }
});

test("checkpoints list newest first and the nth counts from the latest", () => {
  const ctx = setup();
  try {
    for (const seq of [1, 2, 3]) {
      writeFileSync(path.join(ctx.root, "a.js"), `edit ${seq}\n`);
      ctx.checkpoints.create({ root: ctx.root, sessionId: 5, seq, label: `turn ${seq}` });
    }
    assert.deepEqual(ctx.checkpoints.list(5).map((row) => row.seq), [3, 2, 1]);
    assert.equal(ctx.checkpoints.nth(5, 1).seq, 3);
    assert.equal(ctx.checkpoints.nth(5, 3).label, "turn 1");
    assert.equal(ctx.checkpoints.nth(5, 4), null);
    assert.deepEqual(ctx.checkpoints.list(9), []);
  } finally {
    done(ctx);
  }
});
