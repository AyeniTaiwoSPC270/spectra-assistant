import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorktrees } from "../lib/spectra/coding/worktrees.js";

const git = (root, ...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] }).toString("utf8").trim();

function repo() {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-code-worktree-"));
  git(root, "init", "-q");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  writeFileSync(path.join(root, "a.js"), "one\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "initial");
  return root;
}

test("a worktree has its own branch and files, and stays out of the main checkout", () => {
  const root = repo();
  try {
    const trees = createWorktrees();
    const made = trees.add({ repoRoot: root, branch: "spectra/1-a", slug: "a" });
    assert.equal(made.ok, true);
    assert.equal(made.path, path.join(root, ".spectra", "worktrees", "a"));
    assert.equal(git(made.path, "rev-parse", "--abbrev-ref", "HEAD"), "spectra/1-a");
    writeFileSync(path.join(made.path, "only-here.js"), "x\n");
    assert.equal(existsSync(path.join(root, "only-here.js")), false);
    assert.equal(git(root, "status", "--porcelain"), "", "the worktree folder is ignored by the main checkout");
    assert.deepEqual(trees.list({ repoRoot: root }).map((entry) => entry.branch), ["spectra/1-a"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a repeated slug, a protected branch, a foreign branch and a bad slug are refused", () => {
  const root = repo();
  try {
    const trees = createWorktrees();
    assert.equal(trees.add({ repoRoot: root, branch: "spectra/1-a", slug: "a" }).ok, true);
    assert.equal(trees.add({ repoRoot: root, branch: "spectra/1-b", slug: "a" }).code, "EXISTS");
    assert.equal(trees.add({ repoRoot: root, branch: "main", slug: "b" }).code, "PROTECTED_BRANCH");
    assert.equal(trees.add({ repoRoot: root, branch: "feature/x", slug: "b" }).code, "BAD_BRANCH");
    assert.equal(trees.add({ repoRoot: root, branch: "spectra/2", slug: "../escape" }).code, "BAD_SLUG");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a dirty worktree is not removed unless forced, and a clean one goes", () => {
  const root = repo();
  try {
    const trees = createWorktrees();
    const dirty = trees.add({ repoRoot: root, branch: "spectra/1-a", slug: "a" });
    writeFileSync(path.join(dirty.path, "a.js"), "changed\n");
    assert.equal(trees.remove({ repoRoot: root, path: dirty.path }).code, "DIRTY");
    assert.equal(trees.remove({ repoRoot: root, path: dirty.path, force: true }).ok, true);
    assert.equal(existsSync(dirty.path), false);
    const clean = trees.add({ repoRoot: root, branch: "spectra/1-b", slug: "b" });
    assert.equal(trees.remove({ repoRoot: root, path: clean.path }).ok, true);
    assert.deepEqual(trees.list({ repoRoot: root }), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a fourth concurrent worktree is refused", () => {
  const root = repo();
  try {
    const trees = createWorktrees();
    for (const n of [1, 2, 3]) assert.equal(trees.add({ repoRoot: root, branch: `spectra/t-${n}`, slug: `t${n}` }).ok, true);
    assert.equal(trees.add({ repoRoot: root, branch: "spectra/t-4", slug: "t4" }).code, "TOO_MANY_WORKTREES");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
