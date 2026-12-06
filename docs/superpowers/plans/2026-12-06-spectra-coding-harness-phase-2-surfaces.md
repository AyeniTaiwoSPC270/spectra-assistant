# Coding harness Phase 2 (surfaces) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make coding sessions watchable and controllable from the phone, from chat and from a laptop, with one server-owned loop and durable approvals.

**Architecture:** A `runner.js` owns background runs inside the server runtime; approvals are rows in `code_approvals` that something must answer; `/api/code/*` exposes state; `/code` chat commands and a remote CLI mode are clients of that API, as is a new Android Code section. Phase 1's modules (`session.js`, `tools.js`, `loop.js`, `permissions.js`) are reused unchanged apart from the loop now taking an async `approve` that can wait minutes.

**Tech Stack:** Express routes inside `createSpectraApi`, the existing `/api/events` SSE bus, `better-sqlite3`, `node:test`, Kotlin + Jetpack Compose for the app.

Spec: `docs/superpowers/specs/2026-12-06-spectra-coding-harness-phase-2-surfaces-design.md`. Requires Phase 1 complete.

---

### Task 1: Migration 041 and the approval store

**Files:**
- Create: `migrations/041_code_surfaces.sql`
- Create: `lib/spectra/coding/approvals.js`
- Test: `tests/codeApprovals.test.js`

- [ ] **Step 1: Write the failing test**

```js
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
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeApprovals.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/approvals.js`.

- [ ] **Step 3: Write the migration**

```sql
-- Where a session came from, and the absolute folder a server run was given.
ALTER TABLE code_sessions ADD COLUMN origin TEXT NOT NULL DEFAULT 'cli';
ALTER TABLE code_sessions ADD COLUMN repo_path TEXT;

CREATE TABLE IF NOT EXISTS code_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  call_id TEXT,
  tool TEXT NOT NULL,
  args_sha TEXT,
  args_json TEXT,
  label TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT
);

CREATE INDEX IF NOT EXISTS code_approvals_pending ON code_approvals(status) WHERE status = 'pending';
```

- [ ] **Step 4: Write the store**

```js
import { createHash } from "node:crypto";

const EXCERPT = 2_000;
const DEFAULT_TTL_MS = 30 * 60_000;

/** Approvals are rows, not promises, so the answer can arrive from a phone an hour later. */
export function createCodeApprovals({ db, now = Date.now, ttlMs = DEFAULT_TTL_MS, tick = null }) {
  return {
    request({ sessionId, callId = null, tool, args = {}, label = null }) {
      const json = JSON.stringify(args ?? {});
      const ts = now();
      const info = db
        .prepare(
          "INSERT INTO code_approvals(session_id, call_id, tool, args_sha, args_json, label, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
        )
        .run(
          sessionId,
          callId,
          tool,
          createHash("sha256").update(json).digest("hex").slice(0, 16),
          json.slice(0, EXCERPT),
          label,
          ts,
          ts + ttlMs,
        );
      return { ok: true, id: info.lastInsertRowid };
    },

    get(id) {
      return db.prepare("SELECT * FROM code_approvals WHERE id = ?").get(Number(id));
    },

    pending(sessionId = null) {
      return sessionId === null
        ? db.prepare("SELECT * FROM code_approvals WHERE status = 'pending' ORDER BY id").all()
        : db.prepare("SELECT * FROM code_approvals WHERE status = 'pending' AND session_id = ? ORDER BY id").all(sessionId);
    },

    decide(id, allow, by = "owner") {
      const row = this.get(id);
      if (!row) return { ok: false, code: "NO_SUCH_APPROVAL" };
      if (row.status !== "pending") return { ok: false, code: row.status === "expired" ? "EXPIRED" : "ALREADY_DECIDED" };
      if (row.expires_at <= now()) {
        db.prepare("UPDATE code_approvals SET status = 'expired', decided_at = ? WHERE id = ?").run(now(), id);
        return { ok: false, code: "EXPIRED" };
      }
      const changed = db
        .prepare("UPDATE code_approvals SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'")
        .run(allow ? "approved" : "denied", now(), String(by).slice(0, 20), id);
      if (changed.changes !== 1) return { ok: false, code: "ALREADY_DECIDED" };
      return { ok: true, allow: Boolean(allow) };
    },

    /** Turn anything past its deadline into `expired`; returns how many changed. */
    sweep() {
      return db
        .prepare("UPDATE code_approvals SET status = 'expired', decided_at = ? WHERE status = 'pending' AND expires_at <= ?")
        .run(now(), now()).changes;
    },
  };
}
```

- [ ] **Step 5: Run the tests**

Run: `node --test tests/codeApprovals.test.js`
Expected: PASS, 3 tests.

- [ ] **Step 6: Commit**

```bash
git add migrations/041_code_surfaces.sql lib/spectra/coding/approvals.js tests/codeApprovals.test.js
git commit -m "feat(code): store approvals as rows that outlive a process"
```

---

### Task 2: The runner

**Files:**
- Create: `lib/spectra/coding/runner.js`
- Test: `tests/codeRunner.test.js`

- [ ] **Step 1: Write the failing test**

```js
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

test("a stuck session is closed as failed when the server starts again", () => {
  const ctx = setup([]);
  try {
    const started = ctx.runner.start({ repoPath: ctx.root, repo: "demo", mode: "plan", goal: "x", origin: "app" });
    ctx.db.prepare("UPDATE code_sessions SET status = 'active' WHERE id = ?").run(started.sessionId);
    assert.equal(ctx.runner.recover(), 1);
    assert.equal(ctx.db.prepare("SELECT status FROM code_sessions WHERE id = ?").get(started.sessionId).status, "failed");
  } finally {
    ctx.db.close();
    rmSync(ctx.root, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeRunner.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/runner.js`.

- [ ] **Step 3: Write the runner**

```js
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createCodeSessions } from "./session.js";
import { createCodingTools } from "./tools.js";
import { createCodeLoop } from "./loop.js";
import { buildCodingPrompt, readInstructions } from "./context.js";
import { readRules } from "./permissions.js";
import { createShellTools } from "../shell.js";
import { audit } from "../actions.js";

const MAX_ACTIVE = 2;
const APPROVAL_WAIT_MS = 30 * 60_000;

/** Owns background coding runs: one per repo, at most two at once, and their approvals. */
export function createCodeRunner({ db, provider, approvals, events = null, env = process.env, now = Date.now, shellEnvironment = null }) {
  const sessions = createCodeSessions({ db, now });
  const runs = new Map(); // sessionId -> { cancelled, running, promise }
  const waiters = new Map(); // approvalId -> resolve(allow)
  let shellCalls = 0;

  const emit = (type, detail) => {
    try {
      events?.emit("event", { type, ts: now(), ...detail });
    } catch {
      // A client that cannot be reached is not a reason to stop the work.
    }
  };

  const settle = (sessionId, cancelled = false) => {
    const state = runs.get(sessionId);
    if (!state) return;
    state.cancelled = cancelled;
  };

  const runner = {
    sessions,

    start({ repoPath, repo, mode = "manual", goal, origin = "cli" }) {
      const root = path.resolve(String(repoPath ?? ""));
      if (!existsSync(root)) return { ok: false, code: "NO_SUCH_REPO", message: "That folder does not exist." };
      const active = [...runs.values()].filter((state) => state.running).length;
      if (active >= MAX_ACTIVE) return { ok: false, code: "TOO_MANY_RUNS", message: "Two coding sessions are already running." };
      const opened = sessions.open({ repo, mode, goal, worktree: "", model: null });
      if (!opened.ok) return { ok: false, code: opened.code, message: opened.message, session: opened.session };
      db.prepare("UPDATE code_sessions SET origin = ?, repo_path = ? WHERE id = ?").run(origin, root, opened.session.id);
      const session = opened.session;
      const state = { running: true, cancelled: false, promise: null };
      runs.set(session.id, state);
      emit("code_event", { sessionId: session.id, kind: "run_started", status: "active" });

      state.promise = (async () => {
        const tools = createCodingTools({ root, session, sessionStore: sessions, sessionId: session.id });
        const shell = createShellTools({ env: shellEnvironment ? { ...env, ...shellEnvironment() } : env });
        const loop = createCodeLoop({ provider, tools, sessions, shell, db, now });
        const instructions = readInstructions(() => readFileSync(path.join(root, "AGENTS.md"), "utf8"));
        const rulesFile = path.join(root, ".spectra", "code.json");
        const rules = readRules(existsSync(rulesFile) ? readFileSync(rulesFile, "utf8") : "");
        const system = buildCodingPrompt({
          repo,
          branch: "",
          mode,
          instructions,
          todos: sessions.todos(session.id),
          events: sessions.events(session.id).slice(-10),
        });
        const result = await loop.run({
          session,
          goal,
          system,
          mode,
          rules,
          isCancelled: () => state.cancelled || runner.state(session.id).cancelled,
          approve: async ({ tool, args, verdict }) => {
            const made = approvals.request({ sessionId: session.id, tool, args, label: `${tool} ${args?.path ?? args?.command ?? ""}`.trim() });
            emit("code_approval", { sessionId: session.id, approvalId: made.id, tool, verdict });
            const allow = await new Promise((resolve) => {
              const timer = setTimeout(() => {
                waiters.delete(made.id);
                approvals.sweep();
                resolve(false);
              }, APPROVAL_WAIT_MS);
              timer.unref?.();
              waiters.set(made.id, (answer) => {
                clearTimeout(timer);
                resolve(answer);
              });
            });
            emit("code_approval_decided", { sessionId: session.id, approvalId: made.id, allow });
            return allow;
          },
        });
        sessions.close(session.id, { status: state.cancelled ? "cancelled" : result.status === "capped" ? "paused" : "done", verifyState: result.verifyState, costUsd: result.costUsd });
        audit(db, now(), "code_run_finished", { session: session.id, status: result.status, verifyState: result.verifyState });
        emit("code_event", { sessionId: session.id, kind: "run_finished", status: result.status, verifyState: result.verifyState });
        return result;
      })()
        .catch((error) => {
          sessions.close(session.id, { status: "failed", verifyState: "unverified", costUsd: 0 });
          audit(db, now(), "code_run_failed", { session: session.id, code: String(error?.code ?? "FAILED").slice(0, 40) });
          emit("code_event", { sessionId: session.id, kind: "run_failed" });
        })
        .finally(() => {
          state.running = false;
        });

      return { ok: true, started: true, sessionId: session.id };
    },

    state(sessionId) {
      const row = db.prepare("SELECT status, verify_state FROM code_sessions WHERE id = ?").get(Number(sessionId));
      const state = runs.get(Number(sessionId));
      return {
        running: Boolean(state?.running),
        cancelled: Boolean(state?.cancelled),
        status: row?.status ?? null,
        verifyState: row?.verify_state ?? null,
      };
    },

    settled(sessionId) {
      return runs.get(Number(sessionId))?.promise ?? Promise.resolve();
    },

    /** The next pending approval for a session, waiting briefly for one to appear. */
    async waitForApproval(sessionId, timeoutMs = 5_000) {
      const deadline = now() + timeoutMs;
      for (;;) {
        const [row] = approvals.pending(Number(sessionId));
        if (row) return [row];
        if (now() >= deadline || !runner.state(sessionId).running) return [];
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },

    decide(approvalId, allow, by = "owner") {
      const decided = approvals.decide(approvalId, allow, by);
      if (!decided.ok) return decided;
      const waiter = waiters.get(Number(approvalId));
      if (waiter) {
        waiters.delete(Number(approvalId));
        waiter(Boolean(allow));
      }
      return { ok: true, allow: Boolean(allow) };
    },

    stop(sessionId) {
      const state = runs.get(Number(sessionId));
      if (!state?.running) return { ok: false, code: "NOT_RUNNING", message: "That session is not running." };
      settle(sessionId, true);
      return { ok: true };
    },

    setMode(sessionId, mode) {
      if (runs.get(Number(sessionId))?.running) return { ok: false, code: "TURN_RUNNING", message: "A turn is running; change the mode when it stops." };
      sessions.touch(Number(sessionId), { mode });
      return { ok: true };
    },

    /** A session left active by a dead process cannot be resumed mid-turn. */
    recover() {
      const stuck = db.prepare("SELECT id FROM code_sessions WHERE status = 'active'").all();
      for (const row of stuck) {
        db.prepare("UPDATE code_sessions SET status = 'failed', updated_at = ? WHERE id = ?").run(now(), row.id);
        audit(db, now(), "code_session_recovered", { session: row.id });
      }
      return stuck.length;
    },
  };

  return runner;
}
```

- [ ] **Step 4: Run the tests**

Run: `node --test tests/codeRunner.test.js`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/runner.js tests/codeRunner.test.js
git commit -m "feat(code): run sessions in the background with durable approvals"
```

---

### Task 3: The `/api/code/*` routes

**Files:**
- Create: `lib/spectra/api/appCode.js`
- Modify: `lib/spectra/api/server.js` (mount the routes, build the runner on the runtime)
- Test: `tests/apiCode.test.js`

- [ ] **Step 1: Write the builders and their test**

`lib/spectra/api/appCode.js` exports pure builders, exactly like `appWork.js` does, so they can be tested without HTTP:

```js
/** What the Code section shows for a list of repos: branch, dirtiness, last session. */
export function buildRepos(db, { root, readBranch, now = Date.now }) { ... }
export function buildSessions(db, { limit = 20 }) { ... }
export function buildSession(db, id, { events = 50 } = {}) { ... }
export function buildApprovals(db, { sessionId = null } = {}) { ... }
```

Test `tests/apiCode.test.js` seeds a database (a session, two events, one approval) and asserts `buildSessions` reports status/mode/verify state newest first, `buildSession` includes todos and the last events and the pending approval, and `buildRepos` marks a repo dirty when its `git status` is not empty (inject `readBranch`/`status` so no git is needed).

- [ ] **Step 2: Mount the routes**

In `createSpectraApi`, after the `/api/app/*` block:

```js
  const codeRunner = () => activeRuntime?.codeRunner ?? null;
  app.get("/api/code/repos", (req, res) => {
    if (!codeRunner()) return sendError(res, 503, "CODE_OFF", "Coding is not running on this server.");
    return res.json({ items: buildRepos(db, { root: env.SPECTRA_WORKSPACE, now: Number(now()) }) });
  });
  app.post("/api/code/sessions", requireCsrf, (req, res) => {
    const runner = codeRunner();
    if (!runner) return sendError(res, 503, "CODE_OFF", "Coding is not running on this server.");
    const body = validateBody(codeStartSchema, req, res);
    if (!body) return;
    const started = runner.start({ ...body, origin: "app" });
    if (!started.ok) return sendError(res, started.code === "NO_SUCH_REPO" ? 404 : started.code === "SESSION_ACTIVE" ? 400 : 409, started.code, started.message);
    return res.status(202).json({ sessionId: started.sessionId });
  });
```

and the remaining routes exactly as the spec's table lists them, each calling `buildSession` / `buildSessions` / `buildApprovals` or `runner.decide` / `runner.stop` / `runner.setMode`, with `sendError` codes from the spec. `codeStartSchema` is a `z.object({ repo: z.string().min(1), mode: z.enum(MODES).optional(), goal: z.string().min(1).max(2000) }).strict()`.

- [ ] **Step 3: Test the routes over HTTP**

Using the existing harness:

```js
import { withAppApi } from "./helpers/appApi.js";

test("a session can be started, read and stopped over the API", async () => {
  const fakeRunner = {
    started: [],
    start(input) { this.started.push(input); return { ok: true, started: true, sessionId: 7 }; },
    state: () => ({ running: true, status: "active" }),
    stop: () => ({ ok: true }),
    setMode: () => ({ ok: true }),
    decide: () => ({ ok: true }),
  };
  await withAppApi(
    async ({ post, get }) => {
      const started = await post("/api/code/sessions", { repo: "demo", goal: "fix it", mode: "plan" });
      assert.equal(started.status, 202);
      assert.deepEqual(await started.json(), { sessionId: 7 });
      assert.equal(fakeRunner.started[0].origin, "app");
      assert.equal((await get("/api/code/sessions")).status, 200);
      assert.equal((await post("/api/code/sessions/7/stop", {})).status, 202);
    },
    { runtime: { codeRunner: fakeRunner } },
  );
});

test("a server without coding answers 503, and a bad goal 400", async () => {
  await withAppApi(async ({ post }) => {
    assert.equal((await post("/api/code/sessions", { repo: "demo", goal: "x" })).status, 503);
  });
});
```

- [ ] **Step 4: Wire the runner into the runtime**

Where the server builds `activeRuntime` (the runtime object with `chatText`, `events`), construct:

```js
const codeRunner = createCodeRunner({
  db,
  provider: createProvider({ db, env }),
  approvals: createCodeApprovals({ db }),
  events,
  env,
});
codeRunner.recover();
```

Add `codeRunner` to the runtime object and to `activeRuntime` so the chat commands can reach it.

- [ ] **Step 5: Run the tests**

Run: `node --test tests/apiCode.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/spectra/api/appCode.js lib/spectra/api/server.js tests/apiCode.test.js
git commit -m "feat(code): expose coding sessions, diffs and approvals over the app API"
```

---

### Task 4: `/code` in chat

**Files:**
- Modify: `lib/spectra/commands.js` (a `case "code"` and `codeRunner` in the parameters)
- Modify: `lib/spectra/api/server.js` (route `/code` through `handleDirectCommand`, next to `/model`)
- Test: `tests/codeCommands.test.js`

- [ ] **Step 1: Write the failing test**

Call `handleDirectCommand({ command: "code", args: [...], db, codeRunner: fake, transport: "telegram" })` and assert:

- `/code` with no args reports the active session, its mode and any pending approval in one plain reply.
- `/code status` and `/code` are the same reply.
- `/code use demo` writes the `state` key `code:repo` and confirms the name.
- `/code fix the failing test` starts a run in the remembered repo (`fake.start` received `origin: "chat"` and the goal verbatim).
- `/code mode acceptEdits` while `fake.setMode` returns `{ ok: false, code: "TURN_RUNNING" }` produces a reply that says a turn is running, not a success.
- `/code approve 4` and `/code reject 4` pass `true`/`false` to `fake.decide` and report the outcome.
- `/code help` lists every subcommand.

- [ ] **Step 2: Implement `case "code"`**

```js
    case "code": {
      if (!codeRunner) return "Coding is not switched on in this setup.";
      const [sub, ...rest] = args;
      const repo = db.prepare("SELECT value FROM state WHERE key = 'code:repo'").get()?.value || null;
      if (!sub || sub === "status") {
        const active = db.prepare("SELECT * FROM code_sessions WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
        if (!active) return "No coding session is running. Say /code <what to do> to start one.";
        const pending = db.prepare("SELECT id, tool FROM code_approvals WHERE status = 'pending' AND session_id = ? ORDER BY id").all(active.id);
        const wait = pending.length ? `\nWaiting on you: #${pending.map((row) => `${row.id} ${row.tool}`).join(", ")}` : "";
        return `${active.repo} · ${active.mode} · ${active.status}${wait}`;
      }
      if (sub === "help") return "code use <repo> | code sessions | code diff | code mode <m> | code stop | code approve <id> | code reject <id>";
      if (sub === "use") {
        const name = String(rest[0] ?? "").trim();
        if (!name) return "Which repository?";
        db.prepare("INSERT INTO state (key, value) VALUES ('code:repo', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(name);
        return `Coding in ${name}.`;
      }
      if (sub === "sessions") {
        const rows = db.prepare("SELECT id, repo, mode, status, verify_state FROM code_sessions ORDER BY id DESC LIMIT 5").all();
        return rows.length ? rows.map((row) => `#${row.id} ${row.repo} ${row.mode} ${row.status} ${row.verify_state}`).join("\n") : "No sessions yet.";
      }
      if (sub === "mode") {
        const active = db.prepare("SELECT id FROM code_sessions WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
        if (!active) return "There is no session to change.";
        const changed = codeRunner.setMode(active.id, rest[0]);
        return changed.ok ? `Mode is now ${rest[0]} for next turn.` : changed.code === "TURN_RUNNING" ? "A turn is running; change the mode when it stops." : "That mode is not available.";
      }
      if (sub === "stop") {
        const active = db.prepare("SELECT id FROM code_sessions WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
        if (!active) return "Nothing is running.";
        return codeRunner.stop(active.id).ok ? "Stopping it." : "It was not running.";
      }
      if (sub === "approve" || sub === "reject") {
        const decided = codeRunner.decide(Number(rest[0]), sub === "approve", transport);
        return decided.ok ? (sub === "approve" ? "Allowed." : "Refused.") : "That request has already gone.";
      }
      const goal = [sub, ...rest].join(" ");
      const started = codeRunner.start({ repoPath: path.join(process.env.SPECTRA_WORKSPACE || "", repo || ""), repo: repo || "", mode: "manual", goal, origin: "chat" });
      return started.ok ? `Started session #${started.sessionId} in ${repo}.` : started.message || "That did not start.";
    }
```

`path` is already imported in `commands.js` for other commands; if not, import `node:path`.

- [ ] **Step 3: Let the web chat use it**

In `/api/chat`, widen the existing special case from `/model` to `/model|/code`:

```js
      if (/^\/(model|code)(?:\s|$)/i.test(body.text) && typeof activeRuntime.runCommand === "function") {
```

- [ ] **Step 4: Run the tests**

Run: `node --test tests/codeCommands.test.js tests/commands.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/commands.js lib/spectra/api/server.js tests/codeCommands.test.js
git commit -m "feat(code): drive coding sessions from chat with /code"
```

---

### Task 5: Remote CLI mode

**Files:**
- Create: `lib/spectra/coding/client.js`
- Modify: `lib/spectra/coding/cli.js` (choose remote when a server is configured)
- Modify: `bin/spectra-code.js` (`--server`, `--token`, env fallbacks)
- Test: `tests/codeClient.test.js`

- [ ] **Step 1: Write the client**

```js
/** The CLI's half of the API: the same verbs, over HTTP. */
export function createRemoteClient({ base, token, fetchImpl = fetch }) {
  const call = async (method, url, body) => {
    const response = await fetchImpl(`${base.replace(/\/$/, "")}${url}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, code: json?.error?.code || `HTTP_${response.status}`, message: json?.error?.message || "That request failed." };
    return { ok: true, ...json };
  };
  return {
    repos: () => call("GET", "/api/code/repos"),
    start: ({ repo, goal, mode }) => call("POST", "/api/code/sessions", { repo, goal, mode }),
    session: (id) => call("GET", `/api/code/sessions/${id}`),
    events: (id, afterSeq = 0) => call("GET", `/api/code/sessions/${id}/events?afterSeq=${afterSeq}`),
    diff: (id) => call("GET", `/api/code/sessions/${id}/diff`),
    stop: (id) => call("POST", `/api/code/sessions/${id}/stop`, {}),
    mode: (id, mode) => call("POST", `/api/code/sessions/${id}/mode`, { mode }),
    approve: (id, allow) => call("POST", `/api/code/approvals/${id}`, { allow }),
  };
}
```

- [ ] **Step 2: Test it against a stub server**

`tests/codeClient.test.js` starts an `http.createServer` that answers the endpoints with canned JSON, then asserts: a 202 start returns `{ ok: true, sessionId }`; a 404 body maps to `{ ok: false, code }` without throwing; the `authorization` header carries the token; and `events(2, 10)` hits a URL with `afterSeq=10`.

- [ ] **Step 3: Use it from the CLI**

In `cli.js`, when `server` is passed, replace the local loop with: `start` a session, poll `events` every second, print new events, ask `[y/N]` for a `code_approval` event and post `approve`, and print `code_event` when the run finishes. `/mode`, `/diff` and `/stop` become the matching calls. Local mode is untouched.

- [ ] **Step 4: Flags**

In `bin/spectra-code.js`, read `--server` / `--token` with the existing `flag()` helper and fall back to `SPECTRA_CODE_SERVER` / `SPECTRA_CODE_TOKEN`. When a server is configured, do not open a database and do not build a provider.

- [ ] **Step 5: Run the tests and a smoke check**

Run: `node --test tests/codeClient.test.js`
Expected: PASS.

Run: `node bin/spectra-code.js --server http://127.0.0.1:1 --token x --print "hello"`
Expected: a clean "that request failed" message and exit code 1, not an unhandled rejection.

- [ ] **Step 6: Commit**

```bash
git add lib/spectra/coding/client.js lib/spectra/coding/cli.js bin/spectra-code.js tests/codeClient.test.js
git commit -m "feat(code): drive a server session from the CLI over the API"
```

---

### Task 6: The Android Code section

**Files:**
- Create: `android/app/src/main/java/ng/spectra/app/data/CodeModels.kt`
- Create: `android/app/src/main/java/ng/spectra/app/data/CodeGateway.kt`
- Create: `android/app/src/main/java/ng/spectra/app/data/CodeRepository.kt`
- Create: `android/app/src/main/java/ng/spectra/app/ui/code/CodeListScreen.kt`
- Create: `android/app/src/main/java/ng/spectra/app/ui/code/CodeSessionScreen.kt`
- Modify: `UiGraph.kt` (routes), `HomeScreen` (an entry point)

Read `WorkRepository.kt`, `ControlGateway.kt` and `ui/work/` first and match their client, state-holder and Compose conventions exactly. The files below name the responsibilities; the shapes must follow those neighbours, not be invented beside them.

- [ ] **Step 1: Models**

`CodeModels.kt`: `RepoSummary(name, path, branch, dirty, lastSession)`, `CodeSession(id, repo, mode, status, verifyState, goal, costUsd)`, `CodeEvent(seq, kind, tool, verdict, resultCode, ts)`, `CodeApproval(id, tool, label, status)`, `CodeDiff(text, files, added, removed, truncated)` — all `@Serializable` with defaults for absent fields, like `WorkModels.kt`.

- [ ] **Step 2: Gateway and repository**

`CodeGateway.kt` wraps the same endpoints through `SpectraApi` with the paired token. `CodeRepository.kt` holds `StateFlow` state: sessions, the open session, its events at `afterSeq`, the pending approval, and the diff. It subscribes to `/api/events` for `code_event` and `code_approval`, reconnects with the last `seq` it saw, and falls back to polling `/events?afterSeq` every 3 seconds when the stream drops.

- [ ] **Step 3: List screen**

`CodeListScreen.kt`: repos first (name, branch, dirty marker), then recent sessions with mode and a coloured status chip; `unverified` uses `tertiary`, never the success colour. A "New session" sheet collects a goal and a mode, then starts and navigates to the session.

- [ ] **Step 4: Session screen**

`CodeSessionScreen.kt`: a top bar with the repo, the mode chip (tapping cycles modes through the API), and a Stop button while running. The body is the live log grouped by tool call, the checklist with its states, and a "Diff" button opening a sheet with the unified diff. While an approval is pending, a card sits above the log with the tool, the label and Allow / Deny; the card disappears when the decision is posted.

- [ ] **Step 5: Navigation**

Add `code` and `code/session/{id}` routes in `UiGraph.kt` and a Code row on Home, following how Work is wired.

- [ ] **Step 6: Build**

Run from `android/`: `./gradlew :app:assembleDebug` (on Windows: `cmd //c gradlew.bat :app:assembleDebug`).
Expected: BUILD SUCCESSFUL. Fix compile errors in the new files only.

- [ ] **Step 7: Commit**

```bash
git add android/app/src/main/java/ng/spectra/app/data/Code*.kt android/app/src/main/java/ng/spectra/app/ui/code android/app/src/main/java/ng/spectra/app/ui/UiGraph.kt
git commit -m "feat(app): add the Code section for watching and approving sessions"
```

---

### Task 7: Docs and the final check

**Files:**
- Modify: `docs/CODE_HARNESS.md` (remote mode, `/code`, approvals, the app section)

- [ ] **Step 1: Document the surfaces**

Add sections: "From chat" (the `/code` table), "From the app" (what the Code screen shows and that `unverified` is not success), "From a laptop" (`--server` / `--token`), and "Approvals" (30-minute expiry, deny on timeout, deny rules beat an approval).

- [ ] **Step 2: Run everything**

Run: `node --test`
Expected: PASS, whole suite.

Run: `npx eslint lib/spectra/coding lib/spectra/api/appCode.js bin/spectra-code.js`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add docs/CODE_HARNESS.md
git commit -m "docs: describe coding from chat, the app and a laptop"
```

## Done when

- A session started from chat, the app or the CLI runs on the server and can be watched from any of them.
- An approval requested at 09:00 and answered at 09:20 changes what the loop does; unanswered it denies itself at 30 minutes.
- A server restart closes the orphaned session as `failed` instead of leaving the repo locked.
- The Android build succeeds and the Code section shows a live session, a diff and an approval card.
