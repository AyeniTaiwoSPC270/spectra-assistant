import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeApprovals } from "../lib/spectra/coding/approvals.js";
import { createCodeRunner } from "../lib/spectra/coding/runner.js";
import { createWorktrees } from "../lib/spectra/coding/worktrees.js";
import { MAX_UNITS, mergeOverlaps, parseUnits, planBatch, runBatch } from "../lib/spectra/coding/batch.js";

const git = (root, ...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] }).toString("utf8").trim();
const unit = (title, files, instruction = `do ${title}`) => ({ title, files, instruction });
const json = (units) => JSON.stringify({ units });

test("two units that share a file become one, so three disjoint units remain", () => {
  const parsed = parseUnits(json([unit("a", ["x.js"]), unit("b", ["y.js", "z.js"]), unit("c", ["x.js", "w.js"]), unit("d", ["q.js"])]));
  assert.equal(parsed.ok, true);
  const planned = planBatch({ goal: "g", units: parsed.units });
  assert.equal(planned.length, 3);
  const seen = planned.flatMap((entry) => entry.files);
  assert.equal(new Set(seen).size, seen.length, "no file is in two units");
  const merged = planned.find((entry) => entry.files.includes("x.js"));
  assert.deepEqual(merged.files.sort(), ["w.js", "x.js"]);
  assert.match(merged.title, /a \+ c/);
  assert.deepEqual(planned.map((entry) => entry.slug), ["u1", "u2", "u3"]);
});

test("a chain of overlaps collapses into one unit", () => {
  const merged = mergeOverlaps([unit("a", ["1"]), unit("b", ["2"]), unit("c", ["1", "2"])]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].files.sort(), ["1", "2"]);
});

test("the splitter's answer is refused when it is too big, empty, or not JSON", () => {
  assert.equal(parseUnits(json(Array.from({ length: MAX_UNITS + 1 }, (_, index) => unit(`u${index}`, [`f${index}`])))).code, "TOO_MANY_UNITS");
  assert.equal(parseUnits(json([unit("a", [])])).code, "BAD_UNIT");
  assert.equal(parseUnits(json([{ title: "a", files: ["x"], instruction: "" }])).code, "BAD_UNIT");
  assert.equal(parseUnits("no braces here").code, "BAD_SPLIT");
  assert.equal(parseUnits(json([])).code, "BAD_SPLIT");
  assert.equal(parseUnits(`Here you go:\n${json([unit("a", ["x.js"])])}\nDone.`).ok, true, "prose around the JSON is tolerated");
});

test("units run one at a time and the batch stops at the first conflict, leaving the rest queued", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-batch-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const order = [];
    let running = 0;
    let overlapped = false;
    let sessionId = 100;
    const runner = {
      start: ({ goal }) => (order.push(`start:${goal}`), { ok: true, sessionId: (sessionId += 1) }),
      settled: async () => {
        running += 1;
        if (running > 1) overlapped = true;
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
      },
      state: () => ({ status: "done", verifyState: "none" }),
    };
    const worktrees = { add: ({ slug }) => ({ ok: true, path: `/wt/${slug}` }), remove: () => ({ ok: true }) };
    const merges = [];
    const merge = ({ branch }) => (merges.push(branch), merges.length === 2 ? { ok: false, code: "CONFLICT", paths: ["a.js"], message: "It conflicts in a.js." } : { ok: true });
    const units = planBatch({ goal: "g", units: [unit("one", ["1"]), unit("two", ["2"]), unit("three", ["3"])] });
    const result = await runBatch({
      db, parentId: 7, repoRoot: "/repo", units, worktrees, runner, merge, commit: () => ({ ok: true, changed: true }), repo: "demo",
    });
    assert.equal(result.ok, false);
    assert.equal(result.stoppedAt, "two");
    assert.equal(overlapped, false);
    assert.deepEqual(order, ["start:do one", "start:do two"], "the third unit never started");
    assert.deepEqual(merges, ["spectra/7-u1", "spectra/7-u2"]);
    assert.deepEqual(db.prepare("SELECT detail, state FROM code_jobs ORDER BY id").all().map((row) => row.state), ["done", "failed", "queued"]);
    assert.deepEqual(result.report.at(-1).paths, ["a.js"]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

function realRepo() {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-code-batch-real-"));
  const root = path.join(workspace, "demo");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  writeFileSync(path.join(root, "a.js"), "base\n");
  writeFileSync(path.join(root, "b.js"), "base\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "initial");
  return { workspace, root, db: openSpectraDb(path.join(workspace, "spectra.db")) };
}

/** A runner whose "sessions" write the given file into the unit's worktree instead of calling a model. */
function writingRunner(writes) {
  let id = 0;
  const finished = new Map();
  return {
    start: ({ repoPath, goal }) => {
      id += 1;
      const [file, text] = writes[goal];
      writeFileSync(path.join(repoPath, file), text);
      finished.set(id, true);
      return { ok: true, sessionId: id };
    },
    settled: async () => {},
    state: () => ({ status: "done", verifyState: "none" }),
  };
}

test("disjoint units merge cleanly into the repo and their worktrees are removed", async () => {
  const { workspace, root, db } = realRepo();
  try {
    const units = planBatch({ goal: "g", units: [unit("alpha", ["a.js"], "alpha"), unit("beta", ["b.js"], "beta")] });
    const result = await runBatch({
      db, parentId: 1, repoRoot: root, units, worktrees: createWorktrees(),
      runner: writingRunner({ alpha: ["a.js", "alpha was here\n"], beta: ["b.js", "beta was here\n"] }), repo: "demo",
    });
    assert.equal(result.ok, true);
    assert.equal(readFileSync(path.join(root, "a.js"), "utf8").replace(/\r\n/g, "\n"), "alpha was here\n");
    assert.equal(readFileSync(path.join(root, "b.js"), "utf8").replace(/\r\n/g, "\n"), "beta was here\n");
    assert.equal(git(root, "status", "--porcelain"), "");
    assert.equal(git(root, "worktree", "list").split("\n").length, 1, "no worktree is left behind");
    assert.deepEqual(db.prepare("SELECT state FROM code_jobs ORDER BY id").all().map((row) => row.state), ["done", "done"]);
  } finally {
    db.close();
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("a real conflict is aborted, named by path, and the unit's worktree is kept", async () => {
  const { workspace, root, db } = realRepo();
  try {
    // Units branch from the merged result, so a conflict needs the base to move under a unit:
    // here the owner commits to a.js on main while beta is working.
    const units = planBatch({ goal: "g", units: [unit("alpha", ["b.js"], "alpha"), unit("beta", ["a.js"], "beta")] });
    const writer = writingRunner({ alpha: ["b.js", "from alpha\n"], beta: ["a.js", "from beta\n"] });
    const runner = {
      ...writer,
      start: (input) => {
        if (input.goal === "beta") {
          writeFileSync(path.join(root, "a.js"), "owner edit\n");
          git(root, "commit", "-qam", "owner edit while beta runs");
        }
        return writer.start(input);
      },
    };
    const result = await runBatch({ db, parentId: 2, repoRoot: root, units, worktrees: createWorktrees(), runner, repo: "demo" });
    assert.equal(result.ok, false);
    assert.equal(result.stoppedAt, "beta");
    assert.deepEqual(result.report.at(-1).paths, ["a.js"]);
    assert.equal(git(root, "status", "--porcelain"), "", "the aborted merge left the checkout clean");
    assert.equal(existsSync(result.report.at(-1).kept), true, "the conflicting worktree is kept for the owner");
    assert.equal(readFileSync(path.join(root, "a.js"), "utf8").replace(/\r\n/g, "\n"), "owner edit\n", "the owner's commit is intact");
    assert.equal(readFileSync(path.join(root, "b.js"), "utf8").replace(/\r\n/g, "\n"), "from alpha\n", "the clean unit is merged");
    assert.deepEqual(db.prepare("SELECT state FROM code_jobs ORDER BY id").all().map((row) => row.state), ["done", "failed"]);
  } finally {
    db.close();
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("the runner splits with the model, runs each unit in its own worktree and merges them", async () => {
  const { workspace, root, db } = realRepo();
  try {
    // The first call is the split, the unit's own session answers "done", and the second batch splits again.
    const replies = [{ text: json([unit("only", ["a.js"], "touch nothing")]) }, { text: "done, nothing to change", toolCalls: [] }, { text: json([unit("again", ["b.js"], "still nothing")]) }];
    const provider = { async generate() { return replies.shift() ?? { text: "done, nothing to change", toolCalls: [] }; } };
    const runner = createCodeRunner({
      db, provider, approvals: createCodeApprovals({ db }), events: new EventEmitter(), env: {}, shellEnvironment: () => ({ SPECTRA_WORKSPACE: root }),
    });
    const started = await runner.batch({ repoPath: root, repo: "demo", goal: "do a thing" });
    assert.equal(started.ok, true);
    assert.deepEqual(started.units, ["only"]);
    assert.equal(db.prepare("SELECT status FROM code_sessions WHERE id = ?").get(started.sessionId).status, "active");
    await runner.settled(started.sessionId);
    assert.equal(db.prepare("SELECT status FROM code_sessions WHERE id = ?").get(started.sessionId).status, "done");
    assert.deepEqual(db.prepare("SELECT state FROM code_jobs").all().map((row) => row.state), ["done"]);
    const second = await runner.batch({ repoPath: root, repo: "demo", goal: "again" });
    assert.equal(second.ok, true, "the repository is free again once the batch ended");
    await runner.settled(second.sessionId);
  } finally {
    db.close();
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("a broken split closes the parent session and says why", async () => {
  const { workspace, root, db } = realRepo();
  try {
    const provider = { async generate() { return { text: "I would rather not.", toolCalls: [] }; } };
    const runner = createCodeRunner({ db, provider, approvals: createCodeApprovals({ db }), events: new EventEmitter(), env: {} });
    const refused = await runner.batch({ repoPath: root, repo: "demo", goal: "x" });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "BAD_SPLIT");
    assert.equal(db.prepare("SELECT status FROM code_sessions ORDER BY id DESC LIMIT 1").get().status, "failed");
    assert.equal(runner.recover(), 0, "nothing is left active");
  } finally {
    db.close();
    rmSync(workspace, { recursive: true, force: true });
  }
});
