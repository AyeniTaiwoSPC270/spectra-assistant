import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createShellTools } from "../lib/spectra/shell.js";
import { createGitTools } from "../lib/spectra/git.js";
import { openSpectraDb } from "../lib/spectra/db.js";

function repoFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-git-test-"));
  const repo = path.join(dir, "demo");
  const run = (args, cwd) => execFileSync("git", args, { cwd, stdio: "pipe" });
  run(["init", "-q", "-b", "main", repo]);
  run(["config", "user.email", "test@example.invalid"], repo);
  run(["config", "user.name", "Test"], repo);
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  run(["add", "-A"], repo);
  run(["commit", "-qm", "first"], repo);
  const shell = createShellTools({ env: { SPECTRA_WORKSPACE: dir } });
  return { dir, repo, shell, run };
}

test("she cannot commit or push on the default branch", async () => {
  const { dir, shell, repo } = repoFixture();
  try {
    const git = createGitTools({ env: { SPECTRA_WORKSPACE: dir, GITHUB_BOT_TOKEN: "tok" }, shell });
    const commit = await git.execute("git_commit", { repo: "demo", message: "nope" });
    assert.equal(commit.ok, false);
    assert.equal(commit.code, "PROTECTED_BRANCH");
    const push = await git.execute("git_push", { repo: "demo" });
    assert.equal(push.ok, false);
    assert.equal(push.code, "PROTECTED_BRANCH");
    const branch = await git.execute("git_branch", { repo: "demo", name: "main" });
    assert.equal(branch.ok, false);
    assert.equal(branch.code, "PROTECTED_BRANCH");
    // The default branch is untouched.
    assert.match(execFileSync("git", ["log", "--oneline"], { cwd: repo }).toString(), /first/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("branches of her own are the only ones she makes, and only with the prefix", async () => {
  const { dir, shell } = repoFixture();
  try {
    const git = createGitTools({ env: { SPECTRA_WORKSPACE: dir }, shell });
    const outside = await git.execute("git_branch", { repo: "demo", name: "fix/login" });
    assert.equal(outside.ok, false);
    assert.equal(outside.code, "OUTSIDE_PREFIX");
    const made = await git.execute("git_branch", { repo: "demo", name: "spectra/fix-login" });
    assert.equal(made.ok, true);
    assert.match(execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: path.join(dir, "demo") }).toString(), /spectra\/fix-login/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("she commits her work on her branch and can read the change back", async () => {
  const { dir, shell } = repoFixture();
  try {
    const git = createGitTools({ env: { SPECTRA_WORKSPACE: dir }, shell });
    await git.execute("git_branch", { repo: "demo", name: "spectra/add-b" });
    writeFileSync(path.join(dir, "demo", "b.txt"), "two\n");
    // A brand new file is untracked, not a modification: it is reported as its own thing
    // so she never reviews an empty diff and calls it done.
    const diff = await git.execute("git_diff", { repo: "demo" });
    assert.match(diff.untracked, /b\.txt/);
    const commit = await git.execute("git_commit", { repo: "demo", message: "add b" });
    assert.equal(commit.ok, true);
    const status = await git.execute("git_status", { repo: "demo" });
    assert.match(status.status, /spectra\/add-b/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without a token of her own nothing is ever pushed", async () => {
  const { dir, shell } = repoFixture();
  try {
    const git = createGitTools({ env: { SPECTRA_WORKSPACE: dir }, shell });
    await git.execute("git_branch", { repo: "demo", name: "spectra/no-token" });
    const push = await git.execute("git_push", { repo: "demo" });
    assert.equal(push.ok, false);
    assert.equal(push.code, "NO_TOKEN");
    assert.match(push.message, /Nothing left the machine/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an ssh remote pushes with the machine's key, an https one still needs a token", async () => {
  const { dir, shell, repo } = repoFixture();
  try {
    const git = createGitTools({ env: { SPECTRA_WORKSPACE: dir }, shell });
    await git.execute("git_branch", { repo: "demo", name: "spectra/ssh" });
    writeFileSync(path.join(repo, "s.txt"), "ssh\n");
    await git.execute("git_commit", { repo: "demo", message: "ssh work" });

    // No token anywhere: the key this machine already has is the credential.
    execFileSync("git", ["remote", "add", "origin", "git@github.com:owner/demo.git"], { cwd: repo });
    const ssh = await git.execute("git_push", { repo: "demo" });
    assert.equal(ssh.code, "NEEDS_APPROVAL", "an ssh remote is offered, not refused");

    // The same repo over https is the case that genuinely needs a token.
    execFileSync("git", ["remote", "set-url", "origin", "https://github.com/owner/demo.git"], { cwd: repo });
    const https = await git.execute("git_push", { repo: "demo" });
    assert.equal(https.code, "NO_TOKEN");
    assert.match(https.message, /ssh remote would use the key/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a push waits for his go-ahead with the diff in front of him, and never forces", async () => {
  const { dir, shell, repo } = repoFixture();
  try {
    // A bare remote on disk stands in for GitHub: the test proves the flow, not the network.
    const remote = path.join(dir, "remote.git");
    execFileSync("git", ["init", "-q", "--bare", remote]);
    execFileSync("git", ["remote", "add", "origin", remote], { cwd: repo });
    const git = createGitTools({ env: { SPECTRA_WORKSPACE: dir, GITHUB_BOT_TOKEN: "tok" }, shell });
    await git.execute("git_branch", { repo: "demo", name: "spectra/offered" });
    writeFileSync(path.join(repo, "c.txt"), "three\n");
    await git.execute("git_commit", { repo: "demo", message: "add c" });

    const asked = await git.execute("git_push", { repo: "demo" });
    assert.equal(asked.code, "NEEDS_APPROVAL");
    assert.equal(typeof asked.id, "number");
    assert.match(asked.message, /go ahead/);
    // Where the push goes is in front of him too, so a swapped remote cannot slip past.
    assert.ok(asked.message.includes(asked.remote) && /remote\.git/.test(asked.remote), asked.message);
    assert.doesNotMatch(asked.message, /tok@/);
    // Nothing is on the remote until he says so.
    const before = execFileSync("git", ["branch", "--list"], { cwd: remote }).toString();
    assert.doesNotMatch(before, /spectra\/offered/);

    const done = await shell.approve(asked.id);
    assert.equal(done.ok, true);
    const after = execFileSync("git", ["branch", "--list"], { cwd: remote }).toString();
    assert.match(after, /spectra\/offered/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the GitHub token never sits in a command line, a remote URL or the audit log", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-git-token-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const calls = [];
  const approvals = [];
  const fakeShell = {
    async exec(command, cwd, options = {}) {
      calls.push({ command, env: options.env || {} });
      if (/remote get-url origin/.test(command))
        return { exitCode: 0, stdout: "https://x-access-token:tok-secret-123@github.com/me/demo.git\n", stderr: "" };
      if (/rev-parse --abbrev-ref HEAD/.test(command)) return { exitCode: 0, stdout: "spectra/work\n", stderr: "" };
      return { exitCode: 0, stdout: "", stderr: "" };
    },
    resolveInside: (folder) => (folder === "." || folder === "demo" ? dir : null),
    requestApproval: ({ run }) => (approvals.push(run), { id: 1 }),
  };
  try {
    let resolveCalls = 0;
    fakeShell.resolveInside = (folder) => (folder === "." ? dir : folder === "demo" && resolveCalls++ > 0 ? dir : null);
    const git = createGitTools({ env: { GITHUB_BOT_TOKEN: "tok-secret-123" }, shell: fakeShell, db });
    const cloned = await git.execute("git_clone", { url: "https://github.com/me/demo" });
    assert.equal(cloned.ok, true, JSON.stringify(cloned));
    const clone = calls.find(({ command }) => command.startsWith("git clone"));
    assert.doesNotMatch(clone.command, /tok-secret-123/);
    assert.match(clone.env.GIT_CONFIG_VALUE_0 || "", /^AUTHORIZATION: basic /i);

    // An older clone with the token in its remote URL is cleaned before a push.
    const asked = await git.execute("git_push", { repo: "demo" });
    assert.equal(asked.code, "NEEDS_APPROVAL");
    assert.ok(calls.some(({ command }) => /remote set-url origin 'https:\/\/github\.com\/me\/demo\.git'/.test(command)), JSON.stringify(calls.map((c) => c.command)));
    assert.equal(approvals.length, 1);
    await approvals[0]();
    const push = calls.find(({ command }) => /^git push/.test(command));
    assert.ok(push, "the approved push ran");
    assert.match(push.env.GIT_CONFIG_VALUE_0 || "", /^AUTHORIZATION: basic /i);
    for (const { command } of calls) assert.doesNotMatch(command, /tok-secret-123/);
    assert.doesNotMatch(JSON.stringify(asked), /tok-secret-123/);
    const audit = db.prepare("SELECT detail FROM audit_log").all().map((row) => row.detail).join("\n");
    assert.doesNotMatch(audit, /tok-secret-123/);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
