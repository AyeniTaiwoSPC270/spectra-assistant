# Coding harness Phase 4 (undo and parallelism) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command puts a bad turn back, parallel tasks cannot fight over the same files, and heavy commands queue honestly on a single core.

**Architecture:** Checkpoints are commit objects on private refs, built through a temporary index so nothing the owner has staged is touched. A process-wide FIFO serialises anything CPU-heavy. Worktrees give batch units their own checkout, and batch runs units one at a time because isolation is the point, not throughput.

Spec: `docs/superpowers/specs/2026-12-06-spectra-coding-harness-phase-4-undo-parallel-design.md`. Requires Phases 1–2.

---

### Task 1: Schema and the heavy-command queue

**Files:**
- Create: `migrations/043_code_checkpoints.sql`
- Create: `lib/spectra/coding/queue.js`
- Test: `tests/codeQueue.test.js`

- [ ] **Step 1: Write the failing test**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { createHeavyQueue } from "../lib/spectra/coding/queue.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("heavy work runs one at a time, in the order it was asked for", async () => {
  const queue = createHeavyQueue();
  const order = [];
  let inside = 0;
  let overlapped = false;
  const task = (name, ms) => async () => {
    inside += 1;
    if (inside > 1) overlapped = true;
    order.push(`start:${name}`);
    await wait(ms);
    order.push(`end:${name}`);
    inside -= 1;
    return name;
  };
  const results = await Promise.all([queue.run("a", task("a", 20)), queue.run("b", task("b", 5)), queue.run("c", task("c", 1))]);
  assert.deepEqual(results, ["a", "b", "c"]);
  assert.deepEqual(order, ["start:a", "end:a", "start:b", "end:b", "start:c", "end:c"]);
  assert.equal(overlapped, false);
});

test("the depth and the current label are visible while work waits", async () => {
  const queue = createHeavyQueue();
  const first = queue.run("test", async () => wait(20));
  queue.run("build", async () => wait(1));
  assert.equal(queue.depth(), 2);
  assert.equal(queue.current(), "test");
  await first;
  assert.equal(queue.depth(), 0);
});

test("a failing task does not poison the queue", async () => {
  const queue = createHeavyQueue();
  await assert.rejects(queue.run("bad", async () => { throw new Error("boom"); }), /boom/);
  assert.equal(await queue.run("good", async () => "fine"), "fine");
  assert.equal(queue.depth(), 0);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeQueue.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/queue.js`.

- [ ] **Step 3: Write the migration and the queue**

```sql
CREATE TABLE IF NOT EXISTS code_checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  commit_sha TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  label TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS code_checkpoints_seq ON code_checkpoints(session_id, seq);

CREATE TABLE IF NOT EXISTS code_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);

CREATE INDEX IF NOT EXISTS code_jobs_session ON code_jobs(session_id, id);
```

```js
/**
 * One core means one heavy command. Everything that compiles, installs or tests goes
 * through here, so a second session waits its turn instead of making the first one's
 * timings a lie.
 */
export function createHeavyQueue() {
  let tail = Promise.resolve();
  let waiting = 0;
  let current = null;

  return {
    run(label, fn) {
      waiting += 1;
      const started = tail.then(async () => {
        current = label;
        try {
          return await fn();
        } finally {
          current = null;
        }
      });
      // The chain must survive a failure, or one bad test run blocks every later command.
      tail = started.then(
        () => {
          waiting -= 1;
        },
        () => {
          waiting -= 1;
        },
      );
      return started;
    },
    depth() {
      return waiting;
    },
    current() {
      return current;
    },
  };
}

/** The commands that must queue: anything the shell would not run unattended, plus test runs. */
export function isHeavyCommand(command, verdict) {
  if (verdict !== "run") return true;
  return /^(?:npm|yarn|pnpm)\s+(?:run\s+)?test\b/.test(String(command ?? "").trim());
}
```

- [ ] **Step 4: Run the tests**

Run: `node --test tests/codeQueue.test.js`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add migrations/043_code_checkpoints.sql lib/spectra/coding/queue.js tests/codeQueue.test.js
git commit -m "feat(code): queue heavy commands behind one lock"
```

---

### Task 2: Checkpoints

**Files:**
- Create: `lib/spectra/coding/checkpoints.js`
- Test: `tests/codeCheckpoints.test.js`

- [ ] **Step 1: Write the failing test**

Create a temp repo with git config, one committed file and one uncommitted edit. Then assert:

- `create({ root, sessionId: 1, seq: 1 })` returns a sha, and `git cat-file -p <sha>` shows the edited content, while `git status --porcelain` and the staged index are unchanged (the owner's staged work was not disturbed).
- An untracked file appears in the checkpoint tree.
- A second checkpoint after a further edit restores independently.
- `restore({ root, sha })` brings back the older contents **and deletes a file created after that checkpoint**, with `HEAD` still pointing at the same commit.
- `create` on a repo with no commits returns `NO_COMMITS`.
- `list(sessionId)` returns newest first.

- [ ] **Step 2: Implement**

```js
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const git = (root, args, env = {}) =>
  execFileSync("git", args, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }).toString("utf8").trim();

export function createCodeCheckpoints({ db, now = Date.now }) {
  return {
    create({ root, sessionId, seq, label = null }) {
      const tmpIndex = path.join(mkdtempSync(path.join(os.tmpdir(), "spectra-index-")), "index");
      try {
        try {
          git(root, ["rev-parse", "HEAD"]);
        } catch {
          return { ok: false, code: "NO_COMMITS", message: "This repository has no commits yet, so there is nothing to check back to." };
        }
        git(root, ["add", "-A"], { GIT_INDEX_FILE: tmpIndex });
        const tree = git(root, ["write-tree"], { GIT_INDEX_FILE: tmpIndex });
        const commit = git(root, ["commit-tree", tree, "-p", "HEAD", "-m", `spectra checkpoint ${seq}`]);
        git(root, ["update-ref", `refs/spectra/${sessionId}/${seq}`, commit]);
        db.prepare("INSERT OR REPLACE INTO code_checkpoints(session_id, seq, commit_sha, created_at, label) VALUES (?, ?, ?, ?, ?)").run(
          sessionId,
          seq,
          commit,
          now(),
          label,
        );
        return { ok: true, sha: commit, seq };
      } finally {
        rmSync(path.dirname(tmpIndex), { recursive: true, force: true });
      }
    },

    list(sessionId, limit = 5) {
      return db.prepare("SELECT * FROM code_checkpoints WHERE session_id = ? ORDER BY seq DESC LIMIT ?").all(sessionId, limit);
    },

    /** Put the working tree back to a checkpoint, without moving HEAD or the branch. */
    restore({ root, sessionId, sha }) {
      const row = db.prepare("SELECT * FROM code_checkpoints WHERE session_id = ? AND commit_sha = ?").get(sessionId, sha);
      if (!row) return { ok: false, code: "NO_SUCH_CHECKPOINT" };
      try {
        git(root, ["rev-parse", "--verify", "MERGE_HEAD"]);
        return { ok: false, code: "MID_MERGE", message: "A merge is in progress, so I will not rewrite the working tree." };
      } catch {
        // No merge in progress is the normal path.
      }
      const wanted = new Set(git(root, ["ls-tree", "-r", "--name-only", sha]).split("\n").filter(Boolean));
      git(root, ["checkout", sha, "--", "."]);
      const extra = git(root, ["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean);
      const removed = [];
      for (const file of extra) {
        if (wanted.has(file)) continue;
        rmSync(path.join(root, file), { force: true });
        removed.push(file);
      }
      const head = git(root, ["rev-parse", "HEAD"]);
      return { ok: true, files: wanted.size, removed, head };
    },
  };
}
```

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeCheckpoints.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/checkpoints.js tests/codeCheckpoints.test.js
git commit -m "feat(code): checkpoint the working tree without touching HEAD"
```

---

### Task 3: Worktrees

**Files:**
- Create: `lib/spectra/coding/worktrees.js`
- Test: `tests/codeWorktrees.test.js`

- [ ] **Step 1: Write the failing test**

Assert `add({ repoRoot, branch: "spectra/1-a", slug: "a" })` creates `.spectra/worktrees/a` on that branch and that a file written there does not appear in the main checkout; `add` again on the same slug returns `EXISTS`; `add` with `branch: "main"` returns `PROTECTED_BRANCH`; `remove` refuses a dirty worktree with `DIRTY` and succeeds with `force: true`; and a fourth concurrent worktree is refused with `TOO_MANY_WORKTREES`.

- [ ] **Step 2: Implement**

```js
const MAX_WORKTREES = 3;
const PROTECTED = new Set(["main", "master", "trunk", "develop", "release"]);

export function createWorktrees({ git, existsSync, now = Date.now }) {
  return {
    add({ repoRoot, branch, slug }) {
      if (!/^[A-Za-z0-9._-]{1,40}$/.test(slug)) return { ok: false, code: "BAD_SLUG" };
      if (PROTECTED.has(branch)) return { ok: false, code: "PROTECTED_BRANCH", message: "I do not work on the default branch." };
      const listed = git(repoRoot, ["worktree", "list", "--porcelain"]).split("\n").filter((line) => line.startsWith("worktree "));
      if (listed.length - 1 >= MAX_WORKTREES) return { ok: false, code: "TOO_MANY_WORKTREES", message: `At most ${MAX_WORKTREES} worktrees at once.` };
      const target = path.join(repoRoot, ".spectra", "worktrees", slug);
      if (existsSync(target)) return { ok: false, code: "EXISTS" };
      git(repoRoot, ["worktree", "add", target, "-b", branch]);
      return { ok: true, path: target, branch };
    },

    remove({ repoRoot, path: target, force = false }) {
      const dirty = git(target, ["status", "--porcelain"]);
      if (dirty && !force) return { ok: false, code: "DIRTY", message: "That worktree still has changes." };
      git(repoRoot, ["worktree", "remove", ...(force ? ["--force"] : []), target]);
      git(repoRoot, ["worktree", "prune"]);
      return { ok: true };
    },
  };
}
```

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeWorktrees.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/worktrees.js tests/codeWorktrees.test.js
git commit -m "feat(code): give parallel tasks their own worktree"
```

---

### Task 4: Wire checkpoints and the queue into the loop

**Files:**
- Modify: `lib/spectra/coding/loop.js` (checkpoint before the first write; queue heavy commands)
- Modify: `lib/spectra/coding/runner.js` (own a queue and a checkpoint store per run)
- Test: `tests/codeLoop.test.js` (extended)

- [ ] **Step 1: Extend the test**

With a fake `checkpoints` and a fake `queue`, assert:

- A turn whose first call is `edit_file` takes exactly one checkpoint, before the write, labelled with the session's next sequence number.
- A turn with no writes takes none.
- A `run_command` with `yarn test` goes through `queue.run`, and a plain `ls` does not.
- While a heavy command is queued, a `queued` event with the position is appended.

- [ ] **Step 2: Implement in the loop**

Accept `checkpoints = null` and `queue = null`. In `executeOne`, before performing a write:

```js
    if (WRITE_TOOLS.has(name) && result?.ok && !session.checkpointed) {
      const seq = sessions.events(session.id).length + 1;
      checkpoints?.create({ root, sessionId: session.id, seq, label: `${name} ${args.path ?? ""}`.trim() });
      session.checkpointed = true;
    }
```

and for commands:

```js
      result = await (queue && isHeavyCommand(args.command, classify(args.command).verdict)
        ? queue.run(args.command, () => shell.run(name, args))
        : shell.run(name, args));
```

Reset `session.checkpointed = false` at the top of every `run()` so each turn can checkpoint once.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeLoop.test.js`
Expected: PASS, including the Phase 1 cases.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/loop.js lib/spectra/coding/runner.js tests/codeLoop.test.js
git commit -m "feat(code): checkpoint before writing and queue what is heavy"
```

---

### Task 5: `/code undo`, `checkpoints`, `queue`, `bg`, `jobs`

**Files:**
- Modify: `lib/spectra/commands.js`
- Test: `tests/codeUndoCommands.test.js`

- [ ] **Step 1: Implement**

- `/code checkpoints` → the last five rows as `#3 seq=12 edit_file src/a.js` (label or tool).
- `/code undo [n]` → the `n`th most recent checkpoint for the active session; calls `checkpoints.restore`; appends a `rollback` event and the note `"The last change was undone; do not repeat it"` so the next turn knows; replies with how many files were restored and which were removed. No session → "no session to undo".
- `/code queue` → `queue.current()` and `queue.depth()`, plus the elapsed time of the running command.
- `/code bg <goal>` → starts with `origin: "chat"` and replies "Started #id; it keeps going while we talk."
- `/code jobs` → the last ten `code_jobs` rows with state.

- [ ] **Step 2: Test and run**

Assert each reply for: no active session, happy path, and `MID_MERGE`/`NO_SUCH_CHECKPOINT` refusals passed through verbatim.

Run: `node --test tests/codeUndoCommands.test.js tests/codeCommands.test.js`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add lib/spectra/commands.js tests/codeUndoCommands.test.js
git commit -m "feat(code): undo a turn, and see what is queued"
```

---

### Task 6: Batch mode

**Files:**
- Create: `lib/spectra/coding/batch.js`
- Test: `tests/codeBatch.test.js`

- [ ] **Step 1: Write the failing test**

With a fake provider returning four units where two share a file, assert:

- `planBatch` merges the overlapping two into one, so three units remain, each with a disjoint file set.
- More than four units is refused with `TOO_MANY_UNITS`.
- A unit with no files is refused with `BAD_UNIT`.
- `runBatch` with fake worktrees and a fake runner creates one job per unit, runs them sequentially (the fake records order and asserts no overlap), and stops at the first unit whose merge returns a conflict, leaving the remaining units `queued`.

- [ ] **Step 2: Implement the splitter and the runner**

`parseUnits(text)` reads the model's JSON, validates and merges overlaps. `planBatch({ goal, units })` returns the normalised list. `runBatch({ session, units, worktrees, runner, merge })` creates a job row per unit, then for each: `worktrees.add`, `runner.start({ repoPath: worktree.path, worktree: slug })`, wait for `settled`, `merge({ branch })`, and record `done` or `failed`. Merging happens only when the parent worktree is clean.

The prompt for the split lives in the command, not the module:

```
Split this goal into at most 4 pieces that can be done independently. Each piece names
the files it will touch. Return one JSON object: {"units":[{"title":"","files":[],"instruction":""}]}
Goal: <goal>
```

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeBatch.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/batch.js tests/codeBatch.test.js
git commit -m "feat(code): split a goal into disjoint units and merge them in order"
```

---

### Task 7: Docs and the final check

**Files:**
- Modify: `docs/CODE_HARNESS.md`

- [ ] **Step 1: Document it**

Add "Undo" (what a checkpoint contains, what `restore` does to `HEAD` — nothing — and that history keeps the mistake), "Worktrees" (three at once, `.spectra/worktrees`, removed when clean), "The queue" (one heavy command, why), and "Batch mode" (four units, disjoint files, sequential, stops on conflict).

- [ ] **Step 2: Run everything**

Run: `node --test`
Expected: PASS.

Run: `npx eslint lib/spectra/coding`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add docs/CODE_HARNESS.md
git commit -m "docs: describe undo, worktrees, the queue and batch mode"
```

## Done when

- A turn that edits three files can be undone with one command, and the repo is byte-identical to before it.
- `HEAD` and the branch have not moved after an undo.
- Two sessions running tests produce queue depth 2, and neither test run overlaps.
- A four-unit batch creates three worktrees after overlap merging, merges the clean ones, and reports the conflicting paths when one cannot merge.
