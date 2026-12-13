# Spectra Code: chat-to-build Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner type an app idea into a terminal or a local web window, answer a few questions, approve a plan, and watch it get built, with no Spectra server needed.

**Architecture:** Move the coding loop out of `lib/spectra/coding/` into a self-contained `packages/engine/` (no imports from the rest of Spectra; the old paths become re-export shims so the live server and its tests keep working). Add three things inside the engine: bring-your-own-key model adapters, an `ask_user` tool, and a `submit_plan` gate that keeps writes blocked until approved. One session driver sits on top; a terminal front end (`apps/cli`) and a local web front end (`apps/web`) both use it.

**Tech Stack:** Node >= 22 ESM, `node --test`, `better-sqlite3` (already a dependency), `@anthropic-ai/sdk` (already a dependency), plain `fetch` for OpenAI-compatible providers, plain HTML/JS for the web UI. No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-13-spectra-code-chat-to-build-design.md`

## Global Constraints

- Everything in `packages/engine/src/` imports only `node:*`, `better-sqlite3`, `@anthropic-ai/sdk` and its own files. A test enforces it (Task 1).
- The deployed server must not change behaviour: after every task, `node --test tests/code*.test.js tests/shell*.test.js tests/apiCode.test.js` stays green with the same pass count recorded in Task 1 Step 1.
- Hooks, MCP, a repo's LSP override and `.spectra/code.json` overrides stay off in the standalone tool (they are off by default in the harness; this plan does not add a way to switch them on).
- Keys never appear in session events, the audit file, error messages or any file inside a project folder. A test enforces it (Task 3).
- The config file is `~/.spectra-code/config.json` (override the folder with `SPECTRA_CODE_HOME`); env vars `SPECTRA_CODE_PROVIDER`, `SPECTRA_CODE_MODEL`, `SPECTRA_CODE_API_KEY`, `SPECTRA_CODE_BASE_URL` override the file.
- The web server binds `127.0.0.1` only, requires a random per-run token on every API call, and checks the `Host` and `Origin` headers.
- Model output is untrusted: the web UI inserts it with `textContent`, never `innerHTML`.
- Wording: never claim a build works unless a build or test command passed after the last change ("verified"); otherwise say "unverified".
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Out of scope: live preview, Android, phone remote, GitHub push, any change to the deployed server's behaviour, Electron or Tauri.

## Decisions this plan makes (the spec left them open)

- **No npm workspaces.** `packages/engine/` has its own `package.json` (so it can be published later) but resolves dependencies from the root `node_modules`. This avoids touching `package-lock.json`, `yarn.lock`, the Dockerfile or the VM deploy.
- **SSE, not WebSocket**, for the web UI event stream.
- **Numbered choices, not arrow keys,** for questions in the CLI (`1`, `2`, or type your own). Arrow-key menus need raw terminal mode and break on some Windows terminals. Deliberate simplification of the spec's wording.
- **Streaming** is added in Task 9, after the whole flow works without it.
- **Cost cap:** the standalone tool cannot price a BYO-key call, so `costUsd` is `0` and the cost cap never fires. The step cap and the wall-clock cap still apply. The docs say so.
- **`bin/spectra-code.js` becomes a dispatcher.** The existing server-bound script moves to `bin/spectra-code-server.js` and is reached with `--server`, `--legacy`, or `SPECTRA_CODE_SERVER`. Everything else goes to the new standalone CLI.

## File Structure

```
packages/engine/
  package.json
  schema.sql                       standalone store schema (mirror of migrations 040-044)
  src/
    (moved, unchanged but for seams)  loop.js session.js tools.js permissions.js paths.js
      checkpoints.js approvals.js context.js compact.js gather.js memory.js patch.js
      notebook.js repoMap.js repoConfig.js extensions.js hooks.js init.js queue.js
      subagents.js worktrees.js batch.js mcpTools.js shell.js lsp/{client,servers,tools}.js
    store.js                       openStore(file), defaultHome()
    config.js                      load/save/describe config, isConfigured
    audit.js                       createFileAudit(file) -> auditFn
    model/errors.js                ModelError, redactKey
    model/openaiCompatible.js      createOpenAiCompatibleModel
    model/anthropic.js             createAnthropicModel
    model/index.js                 createModel(config)
    interview.js                   ask_user / submit_plan definitions, validators, pendingQuestion
    intake.js                      inspectFolder, classifyRequest, classifyWithModel, guides
    driver.js                      createDriver (one session, one folder)
    index.js                       public exports
  test/                            engine tests
apps/cli/
  main.js                          entry used by bin/spectra-code.js
  terminal.js                      prompts, formatting, front end for the driver
  setup.js                         first-run wizard
  test/
apps/web/
  server.js                        startWebServer
  public/{index.html,app.js,style.css}
  test/
bin/spectra-code.js                dispatcher (new)
bin/spectra-code-server.js         the old script, moved
docs/SPECTRA_CODE.md               user doc
tests/engineSchemaDrift.test.js    keeps the standalone schema in step with the server migrations
```

Shims left behind (each one line, `export * from ".../packages/engine/src/<file>.js";`) at the old paths in `lib/spectra/coding/`, `lib/spectra/coding/lsp/` and `lib/spectra/shell.js`; `loop.js` and `session.js` are two-line wrappers that inject the server's `audit`.

---

### Task 1: Move the coding code into `packages/engine` behind shims

**Files:**
- Create: `packages/engine/package.json`, `packages/engine/test/boundary.test.js`
- Move (`git mv`) into `packages/engine/src/`: `approvals batch checkpoints compact context extensions gather hooks init loop mcpTools memory notebook patch paths permissions queue repoConfig repoMap session subagents tools worktrees` (from `lib/spectra/coding/`), `lsp/{client,servers,tools}.js`, and `lib/spectra/shell.js`
- Create (shims at the old paths): one per moved file; `lib/spectra/coding/loop.js` and `lib/spectra/coding/session.js` are wrappers
- Modify: `packages/engine/src/loop.js`, `session.js`, `permissions.js`, `paths.js`, `tools.js`
- Test: `packages/engine/test/boundary.test.js`, `packages/engine/test/paths.test.js`

**Interfaces:**
- Produces: `createCodeSessions({ db, now, auditFn = noop, onEvent = null })`; `createCodeLoop({ ..., auditFn = noop })`; `createCodingTools({ ..., secretPattern = SECRET_PATH })`; `resolveInside(root, relative, { secretPattern })`; `writablePath(relative, { secretPattern })`; `GENERAL_SECRET_PATH` (exported from `paths.js`). `runner.js`, `chat.js`, `cli.js`, `client.js` stay in `lib/spectra/coding/` and keep importing `./session.js` etc., which are now shims.

- [ ] **Step 1: Record the baseline**

Run: `node --test tests/code*.test.js tests/shell*.test.js tests/apiCode.test.js 2>&1 | tail -12`
Expected: all pass. Write the `pass` and `tests` numbers in your commit message for this task. If anything already fails, stop and tell the owner before changing code.

- [ ] **Step 2: Write the failing boundary test**

Create `packages/engine/test/boundary.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const ALLOWED_BARE = new Set(["better-sqlite3", "@anthropic-ai/sdk"]);

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : name.endsWith(".js") ? [full] : [];
  });
}

function specifiers(text) {
  const found = [];
  for (const match of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*["']([^"']+)["']/g)) found.push(match[1]);
  for (const match of text.matchAll(/(?:^|\n)\s*import\s*["']([^"']+)["']/g)) found.push(match[1]);
  for (const match of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) found.push(match[1]);
  return found;
}

test("the engine imports nothing outside its own folder", () => {
  const problems = [];
  for (const file of sourceFiles(SRC)) {
    for (const spec of specifiers(readFileSync(file, "utf8"))) {
      if (spec.startsWith("node:")) continue;
      if (spec.startsWith(".")) {
        const target = path.resolve(path.dirname(file), spec);
        if (path.relative(SRC, target).startsWith("..")) problems.push(`${path.relative(SRC, file)} -> ${spec}`);
      } else if (!ALLOWED_BARE.has(spec)) {
        problems.push(`${path.relative(SRC, file)} -> ${spec}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});
```

- [ ] **Step 3: Run it and see it fail**

Run: `node --test packages/engine/test/boundary.test.js`
Expected: FAIL (the `src` folder does not exist yet, `ENOENT`).

- [ ] **Step 4: Create the package file**

Run:

```bash
mkdir -p packages/engine/src/lsp packages/engine/test
node --input-type=commonjs -e '
const fs = require("fs");
const root = JSON.parse(fs.readFileSync("package.json", "utf8"));
const pkg = {
  name: "@spectra/code-engine", version: "0.1.0", private: true, type: "module",
  description: "The Spectra coding engine: agent loop, tools, permissions and sessions. No dependency on the rest of Spectra.",
  main: "src/index.js", engines: { node: ">=22" },
  dependencies: { "@anthropic-ai/sdk": root.dependencies["@anthropic-ai/sdk"], "better-sqlite3": root.dependencies["better-sqlite3"] },
};
fs.writeFileSync("packages/engine/package.json", JSON.stringify(pkg, null, 2) + "\n");
'
cat packages/engine/package.json
```

Expected: both dependency values are real version ranges (not `undefined`).

- [ ] **Step 5: Move the files and leave one-line shims**

Run:

```bash
for f in approvals batch checkpoints compact context extensions gather hooks init mcpTools memory notebook patch paths permissions queue repoConfig repoMap subagents tools worktrees; do
  git mv "lib/spectra/coding/$f.js" "packages/engine/src/$f.js"
  printf 'export * from "../../../packages/engine/src/%s.js";\n' "$f" > "lib/spectra/coding/$f.js"
done
for f in client servers tools; do
  git mv "lib/spectra/coding/lsp/$f.js" "packages/engine/src/lsp/$f.js"
  printf 'export * from "../../../../packages/engine/src/lsp/%s.js";\n' "$f" > "lib/spectra/coding/lsp/$f.js"
done
git mv lib/spectra/coding/loop.js packages/engine/src/loop.js
git mv lib/spectra/coding/session.js packages/engine/src/session.js
git mv lib/spectra/shell.js packages/engine/src/shell.js
printf 'export * from "../../packages/engine/src/shell.js";\n' > lib/spectra/shell.js
grep -n "export default" packages/engine/src/*.js packages/engine/src/lsp/*.js
```

Expected: the last command prints nothing (no default exports, so `export *` shims lose nothing).

- [ ] **Step 6: Cut the engine's three outward imports**

In `packages/engine/src/loop.js`, replace the first three lines:

```js
import { WRITE_TOOLS, decide, isMcpTool } from "./permissions.js";
import { classify, shellToolDefinitions } from "../shell.js";
import { audit } from "../actions.js";
```

with:

```js
import { WRITE_TOOLS, decide, isMcpTool } from "./permissions.js";
import { classify, shellToolDefinitions } from "./shell.js";
```

Replace the factory signature:

```js
export function createCodeLoop({ provider, tools, sessions, shell, db = null, now = Date.now, checkpoints = null, queue = null, hooks = null, mcp = null }) {
```

with:

```js
export function createCodeLoop({ provider, tools, sessions, shell, db = null, now = Date.now, checkpoints = null, queue = null, hooks = null, mcp = null, auditFn = () => {} }) {
```

Replace `if (db) audit(db, now(), "code_tool_call", { session: session.id, tool: name, verdict });` with `if (db) auditFn(db, now(), "code_tool_call", { session: session.id, tool: name, verdict });`.

In `packages/engine/src/permissions.js` replace `import { classify } from "../shell.js";` with `import { classify } from "./shell.js";`.

In `packages/engine/src/session.js` delete the line `import { audit } from "../actions.js";`, then replace the factory head:

```js
export function createCodeSessions({ db, now = Date.now, auditFn = audit }) {
```

with:

```js
export function createCodeSessions({ db, now = Date.now, auditFn = () => {}, onEvent = null }) {
```

and, inside `append`, immediately before `return { ok: true, seq: next };`, add:

```js
      if (onEvent) {
        try {
          onEvent({ sessionId, seq: next, kind: String(event.kind), tool: event.tool ?? null, verdict: event.verdict ?? null, resultCode: event.resultCode ?? null, diffStat: event.diffStat ?? null, args: event.args === undefined ? null : redact(event.args), ts: event.ts ?? now() });
        } catch {
          // A broken listener must never stop a coding turn.
        }
      }
```

- [ ] **Step 7: Write the server-side wrappers for the two files that need `audit`**

`lib/spectra/coding/session.js`:

```js
import { audit } from "../actions.js";
import { createCodeSessions as createEngineSessions } from "../../../packages/engine/src/session.js";

// The server writes session events to its own audit_log; the engine takes the writer as a seam.
export const createCodeSessions = (options) => createEngineSessions({ auditFn: audit, ...options });
```

`lib/spectra/coding/loop.js`:

```js
import { audit } from "../actions.js";
import { createCodeLoop as createEngineLoop } from "../../../packages/engine/src/loop.js";

export * from "../../../packages/engine/src/loop.js";
export const createCodeLoop = (options) => createEngineLoop({ auditFn: audit, ...options });
```

- [ ] **Step 8: Add the general-purpose path guard**

The harness refuses any path containing words such as `session`, `credentials` or `cookies` (it protects Spectra's own state). That would block ordinary app code (`src/auth/session.ts`), so the standalone tool needs a narrower list.

In `packages/engine/src/paths.js`, add below the `SECRET_PATH` constant:

```js
// For projects the tool builds: only the files that really hold secrets.
export const GENERAL_SECRET_PATH =
  /(^|\/)\.env(\.(local|production|development|staging))?$|(^|\/)\.ssh(\/|$)|id_rsa|id_ed25519|\.git-credentials|(^|\/)\.netrc$/i;
export { SECRET_PATH };
```

Change `export function resolveInside(root, relative) {` to `export function resolveInside(root, relative, { secretPattern = SECRET_PATH } = {}) {`, change `if (SECRET_PATH.test(rel))` to `if (secretPattern.test(rel))`, change `export function writablePath(relative) {` to `export function writablePath(relative, { secretPattern = SECRET_PATH } = {}) {`, and change `return !SECRET_PATH.test(rel) && !WRITE_DENY.test(rel);` to `return !secretPattern.test(rel) && !WRITE_DENY.test(rel);`.

In `packages/engine/src/tools.js` change the import line `import { resolveInside, writablePath } from "./paths.js";` to `import { SECRET_PATH, resolveInside, writablePath } from "./paths.js";`, add `secretPattern = SECRET_PATH` to the destructured options of `createCodingTools` (after `notebook = false`), add this line as the first line of the function body:

```js
  const guard = { secretPattern };
```

and update every call site with:

```bash
sed -i -E 's/resolveInside\(root, ([A-Za-z.]+)\)/resolveInside(root, \1, guard)/g; s/writablePath\(([A-Za-z.]+)\)/writablePath(\1, guard)/g' packages/engine/src/tools.js
grep -n "resolveInside(\|writablePath(" packages/engine/src/tools.js
```

Expected: every printed call ends in `, guard)` (the import line is not printed).

- [ ] **Step 9: Write the path-guard test**

Create `packages/engine/test/paths.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GENERAL_SECRET_PATH, resolveInside, writablePath } from "../src/paths.js";

test("the harness guard blocks session.ts, the general guard allows it", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "engine-paths-"));
  try {
    assert.equal(resolveInside(root, "src/auth/session.ts").code, "SECRET_PATH");
    assert.equal(resolveInside(root, "src/auth/session.ts", { secretPattern: GENERAL_SECRET_PATH }).ok, true);
    assert.equal(writablePath("src/auth/session.ts", { secretPattern: GENERAL_SECRET_PATH }), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the general guard still protects real secrets and the repo's own rules", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "engine-paths-"));
  try {
    for (const secret of [".env", ".env.local", ".ssh/id_rsa", "deploy/id_ed25519", ".git-credentials"])
      assert.equal(resolveInside(root, secret, { secretPattern: GENERAL_SECRET_PATH }).code, "SECRET_PATH", secret);
    assert.equal(resolveInside(root, ".env.example", { secretPattern: GENERAL_SECRET_PATH }).ok, true);
    assert.equal(writablePath(".git/config", { secretPattern: GENERAL_SECRET_PATH }), false);
    assert.equal(writablePath("node_modules/x/index.js", { secretPattern: GENERAL_SECRET_PATH }), false);
    assert.equal(resolveInside(root, "../escape.txt", { secretPattern: GENERAL_SECRET_PATH }).code, "OUTSIDE_REPO");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
```

- [ ] **Step 10: Run the new tests, then the server's tests**

Run: `node --test packages/engine/test/`
Expected: PASS (3 tests).

Run: `node --test tests/code*.test.js tests/shell*.test.js tests/apiCode.test.js 2>&1 | tail -12`
Expected: same pass count as Step 1, no failures. If a test fails, the usual causes are a missed `../` import (the boundary test names it) or a test that reads a file next to the old path; fix the engine file, not the test.

- [ ] **Step 11: Commit**

```bash
git add packages lib/spectra
git commit -m "refactor(code): move the coding engine into packages/engine behind re-export shims

The loop, tools, permissions, sessions and shell now live in a folder that imports nothing from the rest of Spectra, so a standalone tool can use them. The old paths re-export from there and the server's audit writer is injected, so the deployed server behaves the same. Adds a general-purpose secret-path guard for projects the tool builds, because the harness guard blocks ordinary names like session.ts.

Baseline before the move: <pass>/<tests> in the code and shell tests.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: A standalone store and its schema

**Files:**
- Create: `packages/engine/schema.sql`, `packages/engine/src/store.js`, `packages/engine/src/audit.js`
- Test: `packages/engine/test/store.test.js`, `tests/engineSchemaDrift.test.js`

**Interfaces:**
- Produces: `openStore(file) -> better-sqlite3 Database` (schema applied, idempotent); `defaultHome(env = process.env) -> string` (`SPECTRA_CODE_HOME` or `~/.spectra-code`); `createFileAudit(file) -> (db, ts, event, detail) => void`, the `auditFn` shape the loop and sessions already take.

- [ ] **Step 1: Write the failing tests**

`packages/engine/test/store.test.js`:

```js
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
```

`tests/engineSchemaDrift.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { openStore } from "../packages/engine/src/store.js";

const TABLES = ["code_sessions", "code_events", "code_todos", "code_approvals", "code_memory", "code_checkpoints", "code_jobs"];

const columns = (db, table) =>
  Object.fromEntries(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((c) => [c.name, `${c.type}|notnull=${c.notnull}|default=${c.dflt_value}|pk=${c.pk}`]),
  );

test("the standalone schema has the same columns as the server's code_* migrations", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-drift-"));
  try {
    const server = openSpectraDb(path.join(dir, "server.db"));
    const standalone = openStore(path.join(dir, "standalone.db"));
    for (const table of TABLES) assert.deepEqual(columns(standalone, table), columns(server, table), table);
    server.close();
    standalone.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `node --test packages/engine/test/store.test.js tests/engineSchemaDrift.test.js`
Expected: FAIL (`Cannot find module '../src/store.js'`).

- [ ] **Step 3: Write the schema**

`packages/engine/schema.sql` (the server's migrations 040 to 044 folded into one idempotent file; column set must match exactly, the drift test checks it):

```sql
CREATE TABLE IF NOT EXISTS code_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo TEXT NOT NULL,
  worktree TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL,
  model TEXT,
  goal TEXT,
  status TEXT NOT NULL,
  verify_state TEXT NOT NULL DEFAULT 'none',
  cost_usd REAL NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER,
  origin TEXT NOT NULL DEFAULT 'cli',
  repo_path TEXT,
  compacted_through INTEGER NOT NULL DEFAULT 0,
  result_text TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS code_sessions_live
  ON code_sessions(repo, worktree) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS code_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  tool TEXT,
  verdict TEXT,
  args_sha TEXT,
  args_json TEXT,
  result_code TEXT,
  diff_stat TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS code_events_session ON code_events(session_id, seq);

CREATE TABLE IF NOT EXISTS code_todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS code_todos_session ON code_todos(session_id, seq);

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

CREATE TABLE IF NOT EXISTS code_memory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'model',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS code_memory_repo ON code_memory(repo, updated_at);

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

- [ ] **Step 4: Write the store and the audit file**

`packages/engine/src/store.js`:

```js
import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCHEMA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "schema.sql");

/** Where the standalone tool keeps its config, sessions and audit log. */
export function defaultHome(env = process.env) {
  return env.SPECTRA_CODE_HOME || path.join(os.homedir(), ".spectra-code");
}

/** The session store: one SQLite file with the coding tables. Safe to open again and again. */
export function openStore(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(readFileSync(SCHEMA_FILE, "utf8"));
  return db;
}
```

`packages/engine/src/audit.js`:

```js
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/** An auditFn that appends one JSON line per event. Never throws: an audit failure must not stop a turn. */
export function createFileAudit(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  return (_db, ts, event, detail) => {
    try {
      appendFileSync(file, `${JSON.stringify({ ts, event, detail })}\n`);
    } catch {
      // See above.
    }
  };
}
```

- [ ] **Step 5: Run the tests**

Run: `node --test packages/engine/test/ tests/engineSchemaDrift.test.js`
Expected: PASS. If the drift test fails, the message names the table and the differing column; fix `schema.sql` (the migrations are the source of truth).

- [ ] **Step 6: Commit**

```bash
git add packages/engine tests/engineSchemaDrift.test.js
git commit -m "feat(engine): a standalone session store and file audit log

One SQLite file in ~/.spectra-code holds the same code_* tables as the server. A drift test compares the columns against the server migrations so the two cannot quietly diverge.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Config and bring-your-own-key model adapters

**Files:**
- Create: `packages/engine/src/config.js`, `packages/engine/src/model/errors.js`, `packages/engine/src/model/openaiCompatible.js`, `packages/engine/src/model/anthropic.js`, `packages/engine/src/model/index.js`
- Test: `packages/engine/test/config.test.js`, `packages/engine/test/model.test.js`

**Interfaces:**
- Produces:
  - `loadConfig({ home, env }) -> { provider, model, apiKey, baseUrl, maxTokens, maxIterations, wallClockMs }`; `saveConfig({ home, config })`; `isConfigured(config) -> boolean`; `describeConfig(config) -> object` (key masked); `PROVIDERS = ["anthropic", "openai-compatible", "ollama"]`.
  - `createModel(config, deps?) -> { generate(request), label }` where `request = { system, messages, tools, maxTokens, onText?, signal? }` and the result is `{ text, toolCalls, usage, costUsd }`. `toolCalls` are either `{ id, name, args }` (Anthropic) or OpenAI-shaped `{ id, type: "function", function: { name, arguments } }` (OpenAI-compatible); the loop's `normaliseCalls` accepts both.
  - `ModelError` with `.code` in `BAD_KEY | NO_SUCH_MODEL | RATE_LIMITED | PROVIDER_DOWN | BAD_REQUEST | NETWORK | BAD_RESPONSE`, `.status`, `.retryable`; `redactKey(text, key)`.

- [ ] **Step 1: Write the failing config tests**

`packages/engine/test/config.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describeConfig, isConfigured, loadConfig, saveConfig } from "../src/config.js";

const temp = () => mkdtempSync(path.join(os.tmpdir(), "engine-config-"));

test("defaults when nothing is configured", () => {
  const home = temp();
  try {
    const config = loadConfig({ home, env: {} });
    assert.equal(config.provider, "anthropic");
    assert.equal(config.apiKey, "");
    assert.equal(config.maxTokens, 8192);
    assert.equal(config.maxIterations, 120);
    assert.equal(isConfigured(config), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a saved config is read back, and env vars win over the file", () => {
  const home = temp();
  try {
    saveConfig({ home, config: { provider: "openai-compatible", model: "m1", apiKey: "sk-file-1234", baseUrl: "https://example.test/v1" } });
    const fromFile = loadConfig({ home, env: {} });
    assert.equal(fromFile.model, "m1");
    assert.equal(isConfigured(fromFile), true);
    const overridden = loadConfig({ home, env: { SPECTRA_CODE_MODEL: "m2", SPECTRA_CODE_API_KEY: "sk-env-9999" } });
    assert.equal(overridden.model, "m2");
    assert.equal(overridden.apiKey, "sk-env-9999");
    assert.equal(overridden.baseUrl, "https://example.test/v1");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("ollama needs a model but no key", () => {
  const home = temp();
  try {
    const config = loadConfig({ home, env: { SPECTRA_CODE_PROVIDER: "ollama", SPECTRA_CODE_MODEL: "qwen2.5-coder" } });
    assert.equal(config.baseUrl, "http://localhost:11434/v1");
    assert.equal(isConfigured(config), true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the file is private on systems that support modes, and the key is masked when described", () => {
  const home = temp();
  try {
    saveConfig({ home, config: { provider: "anthropic", model: "m", apiKey: "sk-ant-secret-ABCD" } });
    const file = path.join(home, "config.json");
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o077, 0);
    assert.match(readFileSync(file, "utf8"), /sk-ant-secret-ABCD/);
    const shown = JSON.stringify(describeConfig(loadConfig({ home, env: {} })));
    assert.ok(!shown.includes("sk-ant-secret-ABCD"));
    assert.match(shown, /ABCD/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a broken config file is ignored rather than crashing", () => {
  const home = temp();
  try {
    saveConfig({ home, config: { provider: "anthropic", model: "m", apiKey: "k" } });
    const config = loadConfig({ home, env: {}, read: () => "{not json" });
    assert.equal(config.apiKey, "");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test packages/engine/test/config.test.js`
Expected: FAIL (`Cannot find module '../src/config.js'`).

- [ ] **Step 3: Write `config.js`**

```js
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defaultHome } from "./store.js";

export const PROVIDERS = ["anthropic", "openai-compatible", "ollama"];
const OLLAMA_URL = "http://localhost:11434/v1";
const FILE = "config.json";

const DEFAULTS = {
  provider: "anthropic",
  model: "",
  apiKey: "",
  baseUrl: "",
  // A whole file is often written in one tool call, so the harness default of 4096 truncates real builds.
  maxTokens: 8192,
  maxIterations: 120,
  wallClockMs: 30 * 60_000,
};

const number = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);

/** The file, then the environment on top. Anything unreadable falls back to defaults. */
export function loadConfig({ home = defaultHome(), env = process.env, read = (file) => readFileSync(file, "utf8") } = {}) {
  let saved = {};
  try {
    const parsed = JSON.parse(read(path.join(home, FILE)));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed;
  } catch {
    // No file yet, or a broken one: first-run setup handles it.
  }
  const provider = String(env.SPECTRA_CODE_PROVIDER || saved.provider || DEFAULTS.provider);
  const config = {
    provider: PROVIDERS.includes(provider) ? provider : DEFAULTS.provider,
    model: String(env.SPECTRA_CODE_MODEL || saved.model || DEFAULTS.model),
    apiKey: String(env.SPECTRA_CODE_API_KEY || saved.apiKey || DEFAULTS.apiKey),
    baseUrl: String(env.SPECTRA_CODE_BASE_URL || saved.baseUrl || DEFAULTS.baseUrl),
    maxTokens: number(saved.maxTokens, DEFAULTS.maxTokens),
    maxIterations: number(saved.maxIterations, DEFAULTS.maxIterations),
    wallClockMs: number(saved.wallClockMs, DEFAULTS.wallClockMs),
  };
  if (config.provider === "ollama" && !config.baseUrl) config.baseUrl = OLLAMA_URL;
  return config;
}

export function saveConfig({ home = defaultHome(), config }) {
  mkdirSync(home, { recursive: true });
  const file = path.join(home, FILE);
  const clean = {
    provider: config.provider,
    model: config.model,
    apiKey: config.apiKey ?? "",
    baseUrl: config.baseUrl ?? "",
    ...(config.maxTokens ? { maxTokens: config.maxTokens } : {}),
    ...(config.maxIterations ? { maxIterations: config.maxIterations } : {}),
    ...(config.wallClockMs ? { wallClockMs: config.wallClockMs } : {}),
  };
  writeFileSync(file, `${JSON.stringify(clean, null, 2)}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows has no modes; the file relies on the user profile's permissions and the docs say so.
  }
  return file;
}

export function isConfigured(config) {
  if (!config.model) return false;
  if (config.provider === "ollama") return true;
  if (config.provider === "openai-compatible") return Boolean(config.apiKey && config.baseUrl);
  return Boolean(config.apiKey);
}

/** What is safe to print: the key shows only its last four characters. */
export function describeConfig(config) {
  const key = config.apiKey || "";
  return { ...config, apiKey: key ? `…${key.slice(-4)}` : "" };
}
```

- [ ] **Step 4: Run the config tests**

Run: `node --test packages/engine/test/config.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Write the failing model tests**

`packages/engine/test/model.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "../src/model/index.js";
import { createOpenAiCompatibleModel } from "../src/model/openaiCompatible.js";
import { createAnthropicModel, toAnthropicMessages } from "../src/model/anthropic.js";
import { ModelError, redactKey } from "../src/model/errors.js";

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("openai-compatible: sends system + messages + tools and returns text and calls untouched", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return jsonResponse(200, {
      choices: [{ message: { content: "hi", tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a"}' } }] } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
  };
  const model = createOpenAiCompatibleModel({ apiKey: "sk-test-WXYZ", baseUrl: "https://llm.test/v1/", model: "m", fetchImpl, sleep: async () => {} });
  const reply = await model.generate({
    system: "be brief",
    messages: [{ role: "user", content: "go" }],
    tools: [{ type: "function", function: { name: "read_file", parameters: { type: "object" } } }],
    maxTokens: 777,
  });
  assert.equal(seen.url, "https://llm.test/v1/chat/completions");
  assert.equal(seen.init.headers.authorization, "Bearer sk-test-WXYZ");
  assert.deepEqual(seen.body.messages[0], { role: "system", content: "be brief" });
  assert.equal(seen.body.max_tokens, 777);
  assert.equal(seen.body.tools.length, 1);
  assert.equal(reply.text, "hi");
  assert.equal(reply.toolCalls[0].function.arguments, '{"path":"a"}');
  assert.deepEqual(reply.usage, { prompt_tokens: 10, completion_tokens: 5 });
  assert.equal(reply.costUsd, 0);
});

test("openai-compatible: no tools key when there are none, and no authorization header without a key", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { init, body: JSON.parse(init.body) };
    return jsonResponse(200, { choices: [{ message: { content: "ok" } }] });
  };
  const model = createOpenAiCompatibleModel({ apiKey: "", baseUrl: "http://localhost:11434/v1", model: "m", fetchImpl, sleep: async () => {} });
  await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], tools: [] });
  assert.equal("tools" in seen.body, false);
  assert.equal("authorization" in seen.init.headers, false);
});

test("openai-compatible: 401 is BAD_KEY and the key never appears in the message", async () => {
  const key = "sk-live-SECRET1234";
  const fetchImpl = async () => jsonResponse(401, { error: { message: `Incorrect API key provided: ${key}` } });
  const model = createOpenAiCompatibleModel({ apiKey: key, baseUrl: "https://llm.test/v1", model: "m", fetchImpl, sleep: async () => {} });
  await assert.rejects(
    () => model.generate({ system: "s", messages: [{ role: "user", content: "x" }] }),
    (error) => {
      assert.ok(error instanceof ModelError);
      assert.equal(error.code, "BAD_KEY");
      assert.ok(!error.message.includes(key));
      return true;
    },
  );
});

test("openai-compatible: 429 then success is retried; a persistent 500 gives up as PROVIDER_DOWN", async () => {
  let calls = 0;
  const flaky = async () => (++calls === 1 ? jsonResponse(429, { error: { message: "slow down" } }) : jsonResponse(200, { choices: [{ message: { content: "ok" } }] }));
  const model = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://llm.test/v1", model: "m", fetchImpl: flaky, sleep: async () => {} });
  assert.equal((await model.generate({ system: "s", messages: [{ role: "user", content: "x" }] })).text, "ok");
  assert.equal(calls, 2);

  const down = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://llm.test/v1", model: "m", fetchImpl: async () => jsonResponse(500, {}), sleep: async () => {} });
  await assert.rejects(() => down.generate({ system: "s", messages: [{ role: "user", content: "x" }] }), { code: "PROVIDER_DOWN" });
});

test("openai-compatible: a network failure is NETWORK", async () => {
  const model = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://llm.test/v1", model: "m", fetchImpl: async () => { throw new TypeError("fetch failed"); }, sleep: async () => {} });
  await assert.rejects(() => model.generate({ system: "s", messages: [{ role: "user", content: "x" }] }), { code: "NETWORK" });
});

test("anthropic: converts the loop's conversation and answers in the provider shape", async () => {
  let body;
  const client = {
    messages: {
      async create(request) {
        body = request;
        return { content: [{ type: "text", text: "done" }, { type: "tool_use", id: "t1", name: "glob", input: { pattern: "*.js" } }], usage: { input_tokens: 4, output_tokens: 2 } };
      },
    },
  };
  const model = createAnthropicModel({ client, model: "claude-test" });
  const reply = await model.generate({
    system: "sys",
    messages: [
      { role: "user", content: "start" },
      { role: "assistant", content: "", tool_calls: [{ id: "a", type: "function", function: { name: "read_file", arguments: '{"path":"x"}' } }] },
      { role: "tool", tool_call_id: "a", content: '{"ok":true}' },
    ],
    tools: [{ type: "function", function: { name: "glob", description: "d", parameters: { type: "object", properties: {} } } }],
    maxTokens: 900,
  });
  assert.equal(body.model, "claude-test");
  assert.equal(body.max_tokens, 900);
  assert.equal(body.system, "sys");
  assert.equal("temperature" in body, false);
  assert.equal(body.tools[0].input_schema.type, "object");
  assert.equal(body.messages[1].content[0].type, "tool_use");
  assert.equal(body.messages[2].content[0].type, "tool_result");
  assert.equal(reply.text, "done");
  assert.deepEqual(reply.toolCalls, [{ id: "t1", name: "glob", args: { pattern: "*.js" } }]);
  assert.deepEqual(reply.usage, { prompt_tokens: 4, completion_tokens: 2 });
});

test("anthropic: adjacent tool results are folded into one user turn and the thread opens with the user", () => {
  const { messages } = toAnthropicMessages([
    { role: "assistant", content: "x", tool_calls: [{ id: "1", function: { name: "a", arguments: "{}" } }, { id: "2", function: { name: "b", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "1", content: "r1" },
    { role: "tool", tool_call_id: "2", content: "r2" },
  ]);
  assert.equal(messages[0].role, "user");
  assert.equal(messages[2].content.length, 2);
});

test("anthropic: a 401 from the SDK becomes BAD_KEY without the key", async () => {
  const error = Object.assign(new Error("401 invalid x-api-key sk-ant-LEAK"), { status: 401 });
  const model = createAnthropicModel({ client: { messages: { create: async () => { throw error; } } }, model: "m", apiKey: "sk-ant-LEAK" });
  await assert.rejects(
    () => model.generate({ system: "s", messages: [{ role: "user", content: "x" }] }),
    (e) => e.code === "BAD_KEY" && !e.message.includes("sk-ant-LEAK"),
  );
});

test("createModel picks an adapter by provider and labels it", () => {
  const a = createModel({ provider: "anthropic", model: "m1", apiKey: "k", baseUrl: "" });
  assert.equal(a.label, "anthropic:m1");
  const o = createModel({ provider: "ollama", model: "q", apiKey: "", baseUrl: "http://localhost:11434/v1" });
  assert.equal(o.label, "ollama:q");
  assert.throws(() => createModel({ provider: "nope", model: "m" }), /provider/);
});

test("redactKey removes every occurrence and ignores short keys", () => {
  assert.equal(redactKey("a sk-123456 b sk-123456", "sk-123456"), "a [key] b [key]");
  assert.equal(redactKey("abc", "ab"), "abc");
});
```

- [ ] **Step 6: Run to see it fail**

Run: `node --test packages/engine/test/model.test.js`
Expected: FAIL (`Cannot find module '../src/model/index.js'`).

- [ ] **Step 7: Write the errors module**

`packages/engine/src/model/errors.js`:

```js
export class ModelError extends Error {
  constructor(message, { code = "BAD_RESPONSE", status = null, retryable = false, retryAfterMs = null } = {}) {
    super(message);
    this.name = "ModelError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Replace a key wherever a provider echoed it back. Keys shorter than 8 characters are not worth matching. */
export function redactKey(text, key) {
  const value = String(text ?? "");
  if (!key || String(key).length < 8) return value;
  return value.split(String(key)).join("[key]");
}

/** One mapping from an HTTP status to what the owner should be told. */
export function errorForStatus(status, providerMessage, key) {
  const detail = redactKey(String(providerMessage ?? ""), key).slice(0, 300);
  const suffix = detail ? ` (${detail})` : "";
  if (status === 401 || status === 403)
    return new ModelError(`The provider rejected the API key${suffix}. Check it with /setup or in ~/.spectra-code/config.json.`, { code: "BAD_KEY", status });
  if (status === 404) return new ModelError(`The provider does not know that model${suffix}. Check the model name with /model.`, { code: "NO_SUCH_MODEL", status });
  if (status === 429) return new ModelError(`The provider is rate-limiting this key${suffix}.`, { code: "RATE_LIMITED", status, retryable: true });
  if (status >= 500) return new ModelError(`The provider had an error (HTTP ${status})${suffix}.`, { code: "PROVIDER_DOWN", status, retryable: true });
  return new ModelError(`The provider refused the request (HTTP ${status})${suffix}.`, { code: "BAD_REQUEST", status });
}
```

- [ ] **Step 8: Write the OpenAI-compatible adapter**

`packages/engine/src/model/openaiCompatible.js`:

```js
import { ModelError, errorForStatus, redactKey } from "./errors.js";

const RETRIES = 2;

/** Any server that speaks POST /chat/completions: OpenAI, OpenRouter, Ollama, LM Studio, and so on. */
export function createOpenAiCompatibleModel({ apiKey = "", baseUrl, model, fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const url = `${String(baseUrl).replace(/\/+$/, "")}/chat/completions`;

  async function once(body, signal) {
    const headers = { "content-type": "application/json" };
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    let response;
    try {
      response = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(body), signal });
    } catch (error) {
      if (signal?.aborted) throw new ModelError("The request was stopped.", { code: "NETWORK" });
      throw new ModelError(`Could not reach the provider: ${redactKey(error?.message, apiKey)}`, { code: "NETWORK", retryable: true });
    }
    if (!response.ok) {
      let message = "";
      try {
        const parsed = await response.json();
        message = parsed?.error?.message ?? parsed?.message ?? "";
      } catch {
        // The body was not JSON; the status is enough.
      }
      const retryAfter = Number(response.headers?.get?.("retry-after"));
      const error = errorForStatus(response.status, message, apiKey);
      if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfterMs = retryAfter * 1000;
      throw error;
    }
    return response;
  }

  return {
    label: undefined,
    async generate({ system, messages, tools = [], maxTokens = 4096, onText = null, signal = null }) {
      const body = { model, messages: [{ role: "system", content: system ?? "" }, ...messages], max_tokens: maxTokens };
      if (tools.length) body.tools = tools;
      if (onText) {
        body.stream = true;
        body.stream_options = { include_usage: true };
      }
      let response;
      for (let attempt = 0; ; attempt += 1) {
        try {
          response = await once(body, signal);
          break;
        } catch (error) {
          if (!(error instanceof ModelError) || !error.retryable || attempt >= RETRIES) throw error;
          await sleep(error.retryAfterMs ?? 1000 * 2 ** attempt);
        }
      }
      if (onText) return readStream(response, onText);
      let json;
      try {
        json = await response.json();
      } catch {
        throw new ModelError("The provider sent something that was not JSON.", { code: "BAD_RESPONSE" });
      }
      const message = json?.choices?.[0]?.message;
      if (!message) throw new ModelError("The provider sent no answer.", { code: "BAD_RESPONSE" });
      return {
        text: typeof message.content === "string" ? message.content : "",
        // Left in the OpenAI shape, argument string and all: the loop reports a malformed one back to the model.
        toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
        usage: json.usage ? { prompt_tokens: json.usage.prompt_tokens ?? 0, completion_tokens: json.usage.completion_tokens ?? 0 } : null,
        // A bring-your-own-key call cannot be priced here, so the cost cap never fires; the step and time caps do.
        costUsd: 0,
      };
    },
  };
}

/** Read an SSE chat completion: text goes to `onText` as it arrives, tool-call fragments are stitched together. */
async function readStream(response, onText) {
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let usage = null;
  const calls = new Map();
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let json;
      try {
        json = JSON.parse(data);
      } catch {
        continue;
      }
      if (json.usage) usage = { prompt_tokens: json.usage.prompt_tokens ?? 0, completion_tokens: json.usage.completion_tokens ?? 0 };
      const delta = json.choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.content === "string" && delta.content) {
        text += delta.content;
        onText(delta.content);
      }
      for (const part of delta.tool_calls ?? []) {
        const index = part.index ?? 0;
        const slot = calls.get(index) ?? { id: "", name: "", arguments: "" };
        if (part.id) slot.id = part.id;
        if (part.function?.name) slot.name += part.function.name;
        if (part.function?.arguments) slot.arguments += part.function.arguments;
        calls.set(index, slot);
      }
    }
  }
  const toolCalls = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => ({ id: call.id || undefined, type: "function", function: { name: call.name, arguments: call.arguments || "{}" } }));
  return { text, toolCalls, usage, costUsd: 0 };
}
```

- [ ] **Step 9: Write the Anthropic adapter**

`packages/engine/src/model/anthropic.js`:

```js
import Anthropic from "@anthropic-ai/sdk";
import { ModelError, errorForStatus, redactKey } from "./errors.js";

function textBlocks(content) {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.filter((part) => part?.type === "text" && part.text).map((part) => ({ type: "text", text: String(part.text) }));
}

/**
 * The loop keeps its conversation in the OpenAI shape. Anthropic wants tool calls as tool_use blocks and
 * the results that follow them together in one user turn, opening with the user.
 */
export function toAnthropicMessages(messages) {
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const message of messages ?? []) {
    if (message?.role === "assistant") {
      const blocks = textBlocks(message.content);
      for (const call of message.tool_calls ?? []) {
        let input = {};
        try {
          input = JSON.parse(call.function?.arguments || "{}");
        } catch {
          // Arguments the model wrote badly earlier in the thread are replayed as empty.
        }
        blocks.push({ type: "tool_use", id: call.id, name: call.function?.name, input });
      }
      push("assistant", blocks);
    } else if (message?.role === "tool") {
      const text = typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
      push("user", [{ type: "tool_result", tool_use_id: message.tool_call_id, content: text || "(empty)" }]);
    } else if (message?.role === "user") {
      push("user", textBlocks(message.content));
    }
  }
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: [{ type: "text", text: "(continued)" }] });
  // Newer models refuse a thread that ends on the assistant's own words.
  if (out.length && out[out.length - 1].role === "assistant") out.push({ role: "user", content: [{ type: "text", text: "(continue)" }] });
  return { messages: out };
}

export function toAnthropicTools(tools) {
  return (tools ?? [])
    .filter((tool) => tool?.function?.name)
    .map((tool) => ({
      name: tool.function.name,
      description: tool.function.description || "",
      input_schema: tool.function.parameters || { type: "object", properties: {} },
    }));
}

function toModelError(error, apiKey) {
  if (error instanceof ModelError) return error;
  const status = Number(error?.status);
  const message = String(error?.error?.error?.message || error?.message || "");
  if (Number.isFinite(status) && status > 0) return errorForStatus(status, message, apiKey);
  return new ModelError(`Could not reach Anthropic: ${redactKey(message, apiKey).slice(0, 200)}`, { code: "NETWORK", retryable: true });
}

/** `client` is injectable for tests; in use it is the SDK with its own retries (2) for 429 and 5xx. */
export function createAnthropicModel({ model, apiKey = "", baseUrl = "", client = null }) {
  const sdk = client ?? new Anthropic({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}) });
  return {
    label: undefined,
    async generate({ system, messages, tools = [], maxTokens = 4096, onText = null, signal = null }) {
      // No temperature: the newer Claude models reject one outright.
      const body = { model, max_tokens: maxTokens, messages: toAnthropicMessages(messages).messages };
      if (system) body.system = system;
      const converted = toAnthropicTools(tools);
      if (converted.length) body.tools = converted;
      let response;
      try {
        if (onText) {
          const stream = sdk.messages.stream(body, signal ? { signal } : undefined);
          stream.on("text", (delta) => onText(delta));
          response = await stream.finalMessage();
        } else {
          response = await sdk.messages.create(body, signal ? { signal } : undefined);
        }
      } catch (error) {
        throw toModelError(error, apiKey);
      }
      const blocks = Array.isArray(response?.content) ? response.content : [];
      const usage = response?.usage;
      return {
        text: blocks.filter((block) => block.type === "text").map((block) => block.text).join("").trim(),
        toolCalls: blocks.filter((block) => block.type === "tool_use").map((block) => ({ id: block.id, name: block.name, args: block.input || {} })),
        usage: usage ? { prompt_tokens: (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0), completion_tokens: usage.output_tokens || 0 } : null,
        costUsd: 0,
      };
    },
  };
}
```

- [ ] **Step 10: Write the model factory**

`packages/engine/src/model/index.js`:

```js
import { createAnthropicModel } from "./anthropic.js";
import { createOpenAiCompatibleModel } from "./openaiCompatible.js";

export { ModelError } from "./errors.js";

/** The one place a config becomes a model. `generate` ignores the harness's `task` field. */
export function createModel(config, deps = {}) {
  let adapter;
  if (config.provider === "anthropic") adapter = createAnthropicModel({ model: config.model, apiKey: config.apiKey, baseUrl: config.baseUrl, ...deps });
  else if (config.provider === "openai-compatible" || config.provider === "ollama")
    adapter = createOpenAiCompatibleModel({ model: config.model, apiKey: config.apiKey, baseUrl: config.baseUrl, ...deps });
  else throw new Error(`Unknown provider "${config.provider}". Use anthropic, openai-compatible or ollama.`);
  return { label: `${config.provider}:${config.model}`, generate: (request) => adapter.generate(request) };
}
```

- [ ] **Step 11: Run the model tests**

Run: `node --test packages/engine/test/model.test.js`
Expected: PASS (10 tests). The stream paths (`onText`) are covered in Task 9, not here.

- [ ] **Step 12: Commit**

```bash
git add packages/engine
git commit -m "feat(engine): bring-your-own-key config and model adapters

Anthropic and any OpenAI-compatible server (OpenRouter, Ollama, LM Studio) behind one generate() call. The key is never put in an error message, retries cover 429 and 5xx, and a bad key, bad model and rate limit each get their own plain message.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: `ask_user` and `submit_plan` inside the loop

**Files:**
- Create: `packages/engine/src/interview.js`
- Modify: `packages/engine/src/loop.js`, `packages/engine/src/permissions.js`
- Test: `packages/engine/test/interview.test.js`, `packages/engine/test/loopInterview.test.js`

**Interfaces:**
- Produces:
  - `ASK_TOOL = "ask_user"`, `PLAN_TOOL = "submit_plan"`, `interviewToolDefinitions` (OpenAI function definitions).
  - `validateQuestions(args) -> { ok: true, questions } | { ok: false, message }`; `questions = [{ question: string, options: [{ label: string, description?: string }] }]` (1 to 4 questions, 2 to 4 options).
  - `validatePlan(args) -> { ok: true, plan } | { ok: false, message }`; `plan = { summary, stack, files: string[], commands: string[], done }`.
  - `pendingQuestion(events) -> { questions } | null` (events are rows from `sessions.events()`).
  - Loop `run({ ..., ask, reviewPlan, onText })`: `ask(questions) -> Promise<Array<{question, answer}> | null>`; `reviewPlan(plan) -> Promise<{ decision: "approve" | "edit" | "cancel", feedback?: string }>`. `ask_user` is offered only when `ask` is given; `submit_plan` only when `reviewPlan` is given. Approving a plan while the run is in `plan` mode switches the run (and the session row) to `acceptEdits`.

- [ ] **Step 1: Write the failing validator tests**

`packages/engine/test/interview.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { ASK_TOOL, PLAN_TOOL, interviewToolDefinitions, pendingQuestion, validatePlan, validateQuestions } from "../src/interview.js";

test("the two tools are defined with the names the loop looks for", () => {
  assert.deepEqual(interviewToolDefinitions.map((tool) => tool.function.name), [ASK_TOOL, PLAN_TOOL]);
});

test("validateQuestions accepts 1 to 4 questions with 2 to 4 options and trims long text", () => {
  const ok = validateQuestions({ questions: [{ question: "Which stack?", options: [{ label: "Vite + React (recommended)", description: "fast" }, { label: "Next.js" }] }] });
  assert.equal(ok.ok, true);
  assert.equal(ok.questions[0].options.length, 2);
  assert.equal(validateQuestions({ questions: [{ question: "x".repeat(900), options: [{ label: "a" }, { label: "b" }] }] }).questions[0].question.length, 280);
});

test("validateQuestions rejects empty, too many, and one-option questions with a reason the model can act on", () => {
  assert.equal(validateQuestions({}).ok, false);
  assert.equal(validateQuestions({ questions: [] }).ok, false);
  const five = Array.from({ length: 5 }, () => ({ question: "q", options: [{ label: "a" }, { label: "b" }] }));
  assert.match(validateQuestions({ questions: five }).message, /at most 4/);
  assert.match(validateQuestions({ questions: [{ question: "q", options: [{ label: "a" }] }] }).message, /2 to 4 options/);
});

test("validatePlan needs a summary, a stack and a done condition, and caps list sizes", () => {
  const plan = validatePlan({ summary: "A habit tracker", stack: "Vite + React", files: ["package.json", "src/App.jsx"], commands: ["npm install", "npm run build"], done: "npm run build passes" });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.plan.files, ["package.json", "src/App.jsx"]);
  assert.equal(validatePlan({ summary: "s" }).ok, false);
  const big = validatePlan({ summary: "s".repeat(900), stack: "x", files: Array.from({ length: 80 }, (_, i) => `f${i}`), commands: [], done: "d" });
  assert.equal(big.plan.summary.length, 280);
  assert.equal(big.plan.files.length, 40);
});

test("pendingQuestion finds an unanswered question and ignores an answered one", () => {
  const q = { kind: "question", seq: 3, args_json: JSON.stringify({ questions: [{ question: "Stack?", options: [{ label: "a" }, { label: "b" }] }] }) };
  assert.equal(pendingQuestion([{ kind: "note", seq: 1 }, q]).questions[0].question, "Stack?");
  assert.equal(pendingQuestion([q, { kind: "answer", seq: 4 }]), null);
  assert.equal(pendingQuestion([]), null);
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test packages/engine/test/interview.test.js`
Expected: FAIL (`Cannot find module '../src/interview.js'`).

- [ ] **Step 3: Write `interview.js`**

```js
export const ASK_TOOL = "ask_user";
export const PLAN_TOOL = "submit_plan";

const MAX_TEXT = 280;
const MAX_FILES = 40;
const MAX_COMMANDS = 10;
const MAX_ITEM = 100;

export const interviewToolDefinitions = [
  {
    type: "function",
    function: {
      name: ASK_TOOL,
      description:
        "Ask him 1 to 4 short multiple-choice questions and wait for the answers. Use it when a real choice changes what you build (stack, look and feel, key features, where data lives). Put your recommended option first and say so in its label. Never ask what you can decide sensibly yourself.",
      parameters: {
        type: "object",
        properties: {
          questions: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: {
              type: "object",
              properties: {
                question: { type: "string" },
                options: {
                  type: "array",
                  minItems: 2,
                  maxItems: 4,
                  items: { type: "object", properties: { label: { type: "string" }, description: { type: "string" } }, required: ["label"], additionalProperties: false },
                },
              },
              required: ["question", "options"],
              additionalProperties: false,
            },
          },
        },
        required: ["questions"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: PLAN_TOOL,
      description:
        "Show him your plan for a new project and wait for his decision. Nothing may be written or installed until he approves. Say what you will build, the stack, the files you will create, the commands you will run, and what 'done' means (a build or test command that passes).",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "One short paragraph." },
          stack: { type: "string" },
          files: { type: "array", items: { type: "string" } },
          commands: { type: "array", items: { type: "string" } },
          done: { type: "string", description: "What must pass for this to count as done." },
        },
        required: ["summary", "stack", "done"],
        additionalProperties: false,
      },
    },
  },
];

const cut = (value, max) => String(value ?? "").trim().slice(0, max);
const list = (value, maxItems) => (Array.isArray(value) ? value.map((item) => cut(item, MAX_ITEM)).filter(Boolean).slice(0, maxItems) : []);

export function validateQuestions(args) {
  const raw = args?.questions;
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, message: "Give 1 to 4 questions." };
  if (raw.length > 4) return { ok: false, message: "Ask at most 4 questions at once." };
  const questions = [];
  for (const entry of raw) {
    const question = cut(entry?.question, MAX_TEXT);
    const options = (Array.isArray(entry?.options) ? entry.options : [])
      .map((option) => ({ label: cut(option?.label, 80), ...(option?.description ? { description: cut(option.description, 160) } : {}) }))
      .filter((option) => option.label);
    if (!question) return { ok: false, message: "Every question needs its text." };
    if (options.length < 2 || options.length > 4) return { ok: false, message: "Every question needs 2 to 4 options." };
    questions.push({ question, options });
  }
  return { ok: true, questions };
}

export function validatePlan(args) {
  const summary = cut(args?.summary, MAX_TEXT);
  const stack = cut(args?.stack, MAX_TEXT);
  const done = cut(args?.done, MAX_TEXT);
  if (!summary || !stack || !done) return { ok: false, message: "A plan needs a summary, a stack and what done means." };
  return { ok: true, plan: { summary, stack, files: list(args?.files, MAX_FILES), commands: list(args?.commands, MAX_COMMANDS), done } };
}

/** The last question that no answer has followed, from session event rows; used to re-ask after a resume. */
export function pendingQuestion(events) {
  for (let index = (events ?? []).length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.kind === "answer") return null;
    if (event.kind === "question") {
      try {
        const parsed = JSON.parse(event.args_json ?? "{}");
        return Array.isArray(parsed.questions) ? { questions: parsed.questions } : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}
```

- [ ] **Step 4: Run the validator tests**

Run: `node --test packages/engine/test/interview.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Write the failing loop tests**

`packages/engine/test/loopInterview.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createCodeSessions } from "../src/session.js";
import { createCodingTools } from "../src/tools.js";
import { createCodeLoop } from "../src/loop.js";

const call = (id, name, args) => ({ id, name, args });
const questions = { questions: [{ question: "Which stack?", options: [{ label: "Vite + React (recommended)" }, { label: "Next.js" }] }] };
const plan = { summary: "A tracker", stack: "Vite + React", files: ["index.html"], commands: ["npm run build"], done: "npm run build passes" };

function setup({ replies, mode = "plan" }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-interview-"));
  const db = openStore(path.join(dir, "s.db"));
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: dir, mode }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const sent = [];
  const provider = {
    async generate(request) {
      sent.push(request);
      const next = replies.shift();
      if (!next) throw new Error("the loop asked for more turns than the test scripted");
      return next;
    },
  };
  const shell = { async execute() { return { ok: true, exitCode: 0, stdout: "", stderr: "" }; }, async approve() { return { ok: true, exitCode: 0 }; } };
  const loop = createCodeLoop({ provider, tools, sessions, shell, db });
  return { dir, db, sessions, session, loop, sent, cleanup: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("ask_user pauses for the answer, records both sides and feeds the answer back", async () => {
  const t = setup({ replies: [{ text: "", toolCalls: [call("a", "ask_user", questions)] }, { text: "ok", toolCalls: [] }] });
  try {
    const seen = [];
    const result = await t.loop.run({
      session: t.session, goal: "habit tracker", system: "s", mode: "plan", root: t.dir,
      ask: async (qs) => { seen.push(qs); return [{ question: qs[0].question, answer: "Vite + React (recommended)" }]; },
    });
    assert.equal(seen.length, 1);
    assert.equal(result.status, "done");
    const kinds = t.sessions.events(t.session.id).map((event) => event.kind);
    assert.ok(kinds.indexOf("question") < kinds.indexOf("answer"));
    const fed = JSON.parse(t.sent[1].messages.at(-1).content);
    assert.equal(fed.answers[0].answer, "Vite + React (recommended)");
  } finally {
    t.cleanup();
  }
});

test("ask_user is not offered, and refused if invented, when nobody can answer", async () => {
  const t = setup({ replies: [{ text: "", toolCalls: [call("a", "ask_user", questions)] }, { text: "I chose defaults", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "plan", root: t.dir });
    assert.ok(!t.sent[0].tools.some((tool) => tool.function.name === "ask_user"));
    assert.match(t.sent[1].messages.at(-1).content, /NO_ONE_TO_ASK/);
  } finally {
    t.cleanup();
  }
});

test("a null answer (he walked away) is reported to the model as no answer, not a crash", async () => {
  const t = setup({ replies: [{ text: "", toolCalls: [call("a", "ask_user", questions)] }, { text: "ok", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "plan", root: t.dir, ask: async () => null });
    assert.match(t.sent[1].messages.at(-1).content, /NO_ANSWER/);
  } finally {
    t.cleanup();
  }
});

test("writes are denied until the plan is approved, then allowed", async () => {
  const t = setup({
    replies: [
      { text: "", toolCalls: [call("w1", "write_file", { path: "early.txt", content: "no" })] },
      { text: "", toolCalls: [call("p", "submit_plan", plan)] },
      { text: "", toolCalls: [call("w2", "write_file", { path: "index.html", content: "<h1>hi</h1>" })] },
      { text: "built", toolCalls: [] },
    ],
  });
  try {
    const reviews = [];
    await t.loop.run({
      session: t.session, goal: "build", system: "s", mode: "plan", root: t.dir,
      reviewPlan: async (p) => { reviews.push(p); return { decision: "approve" }; },
    });
    assert.equal(existsSync(path.join(t.dir, "early.txt")), false);
    assert.equal(existsSync(path.join(t.dir, "index.html")), true);
    assert.equal(reviews[0].stack, "Vite + React");
    assert.equal(t.sessions.get(t.session.id).mode, "acceptEdits");
    const events = t.sessions.events(t.session.id);
    const planAt = events.findIndex((e) => e.kind === "plan_review" && e.verdict === "approve");
    const writeAt = events.findIndex((e) => e.kind === "tool_call" && e.tool === "write_file" && e.verdict === "run");
    assert.ok(planAt >= 0 && writeAt > planAt);
    assert.equal(events.find((e) => e.kind === "tool_call" && e.tool === "write_file").verdict, "deny");
  } finally {
    t.cleanup();
  }
});

test("'edit' sends the feedback back and keeps writes blocked; 'cancel' ends the turn", async () => {
  const t = setup({
    replies: [
      { text: "", toolCalls: [call("p1", "submit_plan", plan)] },
      { text: "", toolCalls: [call("p2", "submit_plan", { ...plan, stack: "Next.js" })] },
    ],
  });
  try {
    const decisions = [{ decision: "edit", feedback: "use Next.js" }, { decision: "cancel" }];
    const result = await t.loop.run({ session: t.session, goal: "build", system: "s", mode: "plan", root: t.dir, reviewPlan: async () => decisions.shift() });
    assert.match(t.sent[1].messages.at(-1).content, /PLAN_REVISE/);
    assert.match(t.sent[1].messages.at(-1).content, /use Next\.js/);
    assert.equal(result.status, "cancelled");
    assert.equal(t.sessions.get(t.session.id).mode, "plan");
  } finally {
    t.cleanup();
  }
});

test("a malformed plan is bounced to the model with the reason", async () => {
  const t = setup({ replies: [{ text: "", toolCalls: [call("p", "submit_plan", { summary: "only a summary" })] }, { text: "ok", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "plan", root: t.dir, reviewPlan: async () => ({ decision: "approve" }) });
    assert.match(t.sent[1].messages.at(-1).content, /BAD_PLAN/);
  } finally {
    t.cleanup();
  }
});
```

- [ ] **Step 6: Run to see them fail**

Run: `node --test packages/engine/test/loopInterview.test.js`
Expected: FAIL (the loop does not know `ask_user` yet: first test fails on `seen.length`).

- [ ] **Step 7: Teach `permissions.js` the two tools**

In `packages/engine/src/permissions.js`, add below the `NOTE_TOOL` line:

```js
// Asking him a question and showing him a plan change nothing, so they never need a separate approval.
export const INTERVIEW_TOOLS = new Set(["ask_user", "submit_plan"]);
```

and change the first line of `byMode`:

```js
  if (READ_TOOLS.has(tool) || tool === TODO_TOOL || tool === NOTE_TOOL) return "run";
```

to:

```js
  if (READ_TOOLS.has(tool) || tool === TODO_TOOL || tool === NOTE_TOOL || INTERVIEW_TOOLS.has(tool)) return "run";
```

- [ ] **Step 8: Wire the loop**

In `packages/engine/src/loop.js`:

1. Add the import: `import { ASK_TOOL, PLAN_TOOL, interviewToolDefinitions, validatePlan, validateQuestions } from "./interview.js";`
2. Change the signature of `executeOne`:

```js
  async function executeOne({ session, mode, rules, approve, call, root, allowed }) {
```

to:

```js
  async function executeOne({ session, state, rules, approve, ask, reviewPlan, call, root, allowed }) {
```

3. Immediately after the `NOT_ALLOWED` check block (the `if (allowed && !allowed.has(name)) { ... }` block) insert:

```js
    if (name === ASK_TOOL) return handleAsk({ session, args, ask });
    if (name === PLAN_TOOL) return handlePlan({ session, args, reviewPlan, state });
```

4. In the `decide({ mode, ...` call replace `mode,` with `mode: state.mode,`.
5. Add these two functions inside `createCodeLoop`, just before `async function executeOne`:

```js
  async function handleAsk({ session, args, ask }) {
    const checked = validateQuestions(args);
    if (!checked.ok) return { ok: false, code: "BAD_QUESTIONS", message: checked.message };
    if (!ask) return { ok: false, code: "NO_ONE_TO_ASK", message: "Nobody can answer questions in this session. Choose sensible defaults and say what you chose." };
    sessions.append(session.id, { kind: "question", tool: ASK_TOOL, args: { questions: checked.questions } });
    const answers = await ask(checked.questions);
    if (!Array.isArray(answers)) return { ok: false, code: "NO_ANSWER", message: "He did not answer. Stop and wait for him." };
    sessions.append(session.id, { kind: "answer", tool: ASK_TOOL, args: { answers } });
    return { ok: true, answers };
  }

  async function handlePlan({ session, args, reviewPlan, state }) {
    const checked = validatePlan(args);
    if (!checked.ok) return { ok: false, code: "BAD_PLAN", message: checked.message };
    if (!reviewPlan) return { ok: false, code: "NO_ONE_TO_ASK", message: "Nobody can review a plan in this session. Say what you will do and go ahead only if your mode allows it." };
    sessions.append(session.id, { kind: "plan", tool: PLAN_TOOL, args: checked.plan });
    const review = (await reviewPlan(checked.plan)) ?? { decision: "cancel" };
    sessions.append(session.id, { kind: "plan_review", tool: PLAN_TOOL, verdict: review.decision });
    if (review.decision === "approve") {
      if (state.mode === "plan") {
        state.mode = "acceptEdits";
        sessions.touch(session.id, { mode: state.mode });
      }
      return { ok: true, approved: true, message: "He approved the plan. Build it now: write the files, run the build or test command, and report what it printed." };
    }
    if (review.decision === "edit")
      return { ok: false, code: "PLAN_REVISE", message: `He wants changes before approving: ${String(review.feedback || "revise it").slice(0, 600)}. Submit a revised plan.` };
    state.cancelled = true;
    return { ok: false, code: "PLAN_CANCELLED", message: "He cancelled. Stop now and say so in one line." };
  }
```

6. In `run({ ... })` add parameters `ask = null, reviewPlan = null, onText = null,` (next to `approve`), and inside `run`, after `session.verifiedAt = 0;` add `const state = { mode, cancelled: false };`.
7. Change the `offered` list:

```js
      const offered = [...tools.definitions, ...(runCommandDefinition ? [runCommandDefinition] : []), ...(mcp?.definitions() ?? [])];
```

to:

```js
      const interview = interviewToolDefinitions.filter((tool) => (tool.function.name === ASK_TOOL ? Boolean(ask) : Boolean(reviewPlan)));
      const offered = [...tools.definitions, ...(runCommandDefinition ? [runCommandDefinition] : []), ...(mcp?.definitions() ?? []), ...interview];
```

8. Change the cancellation check `if (isCancelled()) return finish(...)` to `if (isCancelled() || state.cancelled) return finish("cancelled", "I stopped when he asked me to.");`.
9. Replace all three `executeOne({ session, mode, rules, approve, call, root, allowed })` calls with `executeOne({ session, state, rules, approve, ask, reviewPlan, call, root, allowed })` (two are in the main loop and nudge retry; use `replace_all`).
10. Add `onText` to both `provider.generate({ task: "code", system, messages: conversation, tools: definitions, maxTokens })` calls that pass `tools: definitions`, making them `... maxTokens, onText })` (the `summarise` call stays as it is).

- [ ] **Step 9: Run the loop tests and the server's tests**

Run: `node --test packages/engine/test/`
Expected: PASS.

Run: `node --test tests/code*.test.js tests/shell*.test.js tests/apiCode.test.js 2>&1 | tail -12`
Expected: the same pass count as Task 1 Step 1 (the new parameters are all optional).

- [ ] **Step 10: Commit**

```bash
git add packages/engine
git commit -m "feat(engine): ask_user and a plan gate that keeps writes blocked until approved

ask_user pauses the turn for 1 to 4 multiple-choice answers; submit_plan shows the plan and waits. A new project runs in plan mode, so every write is denied until he approves, then the run switches to acceptEdits. A cancelled plan ends the turn, an edit sends his feedback back.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Deciding when to interview

**Files:**
- Create: `packages/engine/src/intake.js`
- Test: `packages/engine/test/intake.test.js`

**Interfaces:**
- Produces: `inspectFolder(root, readDir?) -> { empty, hasProject, entries }`; `classifyRequest({ message, folder }) -> "build" | "edit" | "unsure"`; `classifyWithModel({ model, message }) -> "build" | "edit"`; `BUILD_GUIDE`, `YOLO_GUIDE` (strings appended to the system prompt); `wantsDefaults(message) -> boolean` (the "just build it" phrases).

- [ ] **Step 1: Write the failing tests**

`packages/engine/test/intake.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { BUILD_GUIDE, YOLO_GUIDE, classifyRequest, classifyWithModel, inspectFolder, wantsDefaults } from "../src/intake.js";

const folder = (...entries) => inspectFolder("/x", () => entries);

test("an empty folder ignores .git, a README and a licence", () => {
  assert.equal(folder().empty, true);
  assert.equal(folder(".git", "README.md", "LICENSE", ".gitignore").empty, true);
  assert.equal(folder("package.json").hasProject, true);
  assert.equal(folder("notes.txt").hasProject, false);
  assert.equal(inspectFolder("/missing", () => { throw new Error("ENOENT"); }).empty, true);
});

test("a build request in an empty folder is a build", () => {
  for (const message of ["build me a habit tracker", "Make a landing page for my bakery", "i want a bookstore website", "create a discord bot that posts memes", "I'd like to build a todo app"])
    assert.equal(classifyRequest({ message, folder: folder() }), "build", message);
});

test("anything in an existing project is an edit, even if it sounds like a build", () => {
  assert.equal(classifyRequest({ message: "build me a settings page", folder: folder("package.json", "src") }), "edit");
  assert.equal(classifyRequest({ message: "fix the failing add test", folder: folder("package.json") }), "edit");
});

test("a folder with only notes still counts as new for a build request, but a question there is an edit", () => {
  assert.equal(classifyRequest({ message: "make a landing page", folder: folder("notes.txt") }), "build");
  assert.equal(classifyRequest({ message: "summarise notes.txt", folder: folder("notes.txt") }), "edit");
});

test("an empty folder with a message that is not clearly a build is unsure", () => {
  assert.equal(classifyRequest({ message: "hello", folder: folder() }), "unsure");
});

test("classifyWithModel asks once, answers build or edit, and falls back to edit on any failure", async () => {
  const says = (text) => ({ generate: async () => ({ text }) });
  assert.equal(await classifyWithModel({ model: says("build"), message: "x" }), "build");
  assert.equal(await classifyWithModel({ model: says("Build."), message: "x" }), "build");
  assert.equal(await classifyWithModel({ model: says("edit"), message: "x" }), "edit");
  assert.equal(await classifyWithModel({ model: { generate: async () => { throw new Error("down"); } }, message: "x" }), "edit");
});

test("the 'just build it' phrases are recognised", () => {
  for (const message of ["just build it", "Just build it please", "no questions, build a todo app", "use defaults"]) assert.equal(wantsDefaults(message), true, message);
  assert.equal(wantsDefaults("build me a todo app"), false);
});

test("the guides tell the model the order of work and never promise a result", () => {
  assert.match(BUILD_GUIDE, /ask_user/);
  assert.match(BUILD_GUIDE, /submit_plan/);
  assert.match(BUILD_GUIDE, /unverified/);
  assert.match(YOLO_GUIDE, /defaults/);
  assert.ok(!/guarantee/i.test(BUILD_GUIDE + YOLO_GUIDE));
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test packages/engine/test/intake.test.js`
Expected: FAIL (`Cannot find module '../src/intake.js'`).

- [ ] **Step 3: Write `intake.js`**

```js
import { readdirSync } from "node:fs";

const IGNORED = new Set([".git", ".gitignore", ".gitattributes", "README.md", "LICENSE", ".DS_Store"]);
const MARKERS = new Set([
  "package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts",
  "Gemfile", "composer.json", "index.html", "Makefile", "src", "app",
]);
const THINGS =
  "app|application|site|website|web ?app|webapp|game|tool|bot|api|dashboard|tracker|page|landing page|portfolio|clone|cli|script|extension|plugin|service|server|store|shop|blog|platform|calculator|chat ?app|todo|planner|manager|generator";
const BUILD_LIKE = new RegExp(
  `\\b(build|make|create|design|develop|generate|scaffold|code|write|spin up)\\b[^.?!]{0,60}\\b(${THINGS})\\b|^\\s*(i want|i need|i['’]d like)\\s+(a|an|to build|to make)\\b`,
  "i",
);
const DEFAULTS = /\b(just build it|no questions|use (the )?defaults|don'?t ask)\b/i;

export function inspectFolder(root, readDir = readdirSync) {
  let entries = [];
  try {
    entries = readDir(root);
  } catch {
    entries = [];
  }
  const meaningful = entries.filter((name) => !IGNORED.has(name));
  return { empty: meaningful.length === 0, hasProject: meaningful.some((name) => MARKERS.has(name)), entries: meaningful };
}

/** Rules first. "unsure" means a cheap model call should decide. */
export function classifyRequest({ message, folder }) {
  if (folder.hasProject) return "edit";
  if (BUILD_LIKE.test(String(message ?? ""))) return "build";
  return folder.empty ? "unsure" : "edit";
}

export async function classifyWithModel({ model, message }) {
  try {
    const reply = await model.generate({
      system:
        "You classify one message for a coding assistant working in an empty folder. Answer with exactly one word: build (they want a new app, site, tool or script made) or edit (anything else: a question, a chat, a small task).",
      messages: [{ role: "user", content: String(message ?? "") }],
      tools: [],
      maxTokens: 5,
    });
    return /^\s*build/i.test(String(reply?.text ?? "")) ? "build" : "edit";
  } catch {
    return "edit";
  }
}

export const wantsDefaults = (message) => DEFAULTS.test(String(message ?? ""));

export const BUILD_GUIDE = [
  "How to start: this is a new project in an empty folder.",
  "1. Do not write or install anything yet. Call ask_user with 2 to 5 short multiple-choice questions in one or two calls (stack, look and feel, the key features, where the data is stored). Put your recommended option first.",
  "2. Then call submit_plan with a summary, the stack, the files you will create, the commands you will run, and what done means. Wait for his decision.",
  "3. Once he approves, build it. Then run the project's build or test command and report what it printed.",
  "4. If that check fails, fix it. If you cannot, say plainly that the result is unverified. Never say it works unless a check passed after your last change.",
].join("\n");

export const YOLO_GUIDE = [
  "How to start: he asked you to build without questions.",
  "Choose sensible defaults (Vite + React for a web app unless the request says otherwise), say in your first message what you chose, then build it.",
  "Run the project's build or test command when you are done and report what it printed. If you cannot make it pass, say plainly that the result is unverified.",
].join("\n");
```

- [ ] **Step 4: Run the tests**

Run: `node --test packages/engine/test/intake.test.js`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/engine
git commit -m "feat(engine): decide whether a request needs the interview

Rules first (empty folder, build-sounding request), one cheap model call only when unsure, and phrases like 'just build it' skip the questions. The build guide spells out ask, plan, approve, build, check, and forbids claiming success without a passing check.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The session driver and the end-to-end flow

**Files:**
- Create: `packages/engine/src/driver.js`, `packages/engine/src/index.js`
- Test: `packages/engine/test/driver.test.js`, `packages/engine/test/e2e.test.js`

**Interfaces:**
- Consumes: Task 1 `createCodeSessions`, `createCodingTools`, `createCodeLoop`, `createCodeCheckpoints`, `createCodeMemory`, `createHeavyQueue`, `createShellTools`, `buildCodingPrompt`, `gatherPromptInput`, `readRules`; Task 2 `openStore`; Task 4 `pendingQuestion`; Task 5 intake exports.
- Produces: `createDriver({ root, store, model, front, config, auditFn, resumeId, shell }) -> driver` where
  - `front = { approve({tool,args}) -> true|false|"always", ask(questions) -> answers|null, reviewPlan(plan) -> { decision, feedback? }, onText?(delta), onEvent?(event) }`
  - `driver = { session, sessions, send(message, { yolo? }) -> Promise<{ status, text, verifyState, flow, ... }>, stop(), mode (getter), setMode(mode), pending() -> { questions } | null, undo() -> result, diffStat() -> string, recent(limit) -> rows, close() }`
  - the session's `repo` key is the absolute folder path.
- `index.js` re-exports everything the front ends need (list in Step 4).

- [ ] **Step 1: Write the failing driver tests**

`packages/engine/test/driver.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createDriver } from "../src/driver.js";

const call = (id, name, args) => ({ id, name, args });

function folder({ git = false, files = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-driver-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  if (git) {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", "add", "-A"], { cwd: dir });
    execFileSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-q", "-m", "init", "--allow-empty"], { cwd: dir });
  }
  const db = openStore(path.join(dir, ".store.db"));
  return { dir, db, cleanup: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

function scripted(replies) {
  const sent = [];
  return { sent, generate: async (request) => { sent.push(request); const next = replies.shift(); if (!next) throw new Error("model asked for more than was scripted"); return next; } };
}

const quiet = { approve: async () => true, ask: async () => [], reviewPlan: async () => ({ decision: "approve" }) };

test("an edit request in an existing project runs in the session's mode with no interview guide", async () => {
  const t = folder({ files: { "package.json": "{}" } });
  try {
    const model = scripted([{ text: "looked", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    const result = await driver.send("what does this do?");
    assert.equal(result.flow, "edit");
    assert.equal(driver.mode, "manual");
    assert.ok(!model.sent[0].system.includes("How to start"));
    assert.ok(!model.sent[0].tools.some((tool) => tool.function.name === "submit_plan"));
    assert.ok(model.sent[0].tools.some((tool) => tool.function.name === "ask_user"));
  } finally {
    t.cleanup();
  }
});

test("a build request in an empty folder starts in plan mode with the build guide and both interview tools", async () => {
  const t = folder();
  try {
    const model = scripted([{ text: "what stack?", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    const result = await driver.send("build me a habit tracker");
    assert.equal(result.flow, "build");
    assert.match(model.sent[0].system, /How to start: this is a new project/);
    assert.deepEqual(model.sent[0].tools.map((tool) => tool.function.name).filter((name) => ["ask_user", "submit_plan"].includes(name)).sort(), ["ask_user", "submit_plan"]);
  } finally {
    t.cleanup();
  }
});

test("'just build it' skips the interview: acceptEdits, the defaults guide, no submit_plan", async () => {
  const t = folder();
  try {
    const model = scripted([{ text: "ok", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    await driver.send("just build a todo app");
    assert.equal(driver.mode, "acceptEdits");
    assert.match(model.sent[0].system, /without questions/);
    assert.ok(!model.sent[0].tools.some((tool) => tool.function.name === "submit_plan"));
  } finally {
    t.cleanup();
  }
});

test("an unsure message asks the model once and treats a build answer as a build", async () => {
  const t = folder();
  try {
    const model = scripted([{ text: "build" }, { text: "ok", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    const result = await driver.send("hello there");
    assert.equal(result.flow, "build");
    assert.equal(model.sent.length, 2);
  } finally {
    t.cleanup();
  }
});

test("'Always' on an approval remembers it for the rest of the session", async () => {
  const t = folder({ files: { "package.json": "{}", "a.txt": "x" } });
  try {
    const asked = [];
    const front = { ...quiet, approve: async (request) => { asked.push(request.tool); return "always"; } };
    const model = scripted([
      { text: "", toolCalls: [call("1", "write_file", { path: "one.txt", content: "1" })] },
      { text: "", toolCalls: [call("2", "write_file", { path: "two.txt", content: "2" })] },
      { text: "done", toolCalls: [] },
    ]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front, config: {} });
    await driver.send("write two files");
    assert.deepEqual(asked, ["write_file"]);
    assert.equal(readFileSync(path.join(t.dir, "two.txt"), "utf8"), "2");
  } finally {
    t.cleanup();
  }
});

test("a provider failure ends the turn honestly instead of throwing", async () => {
  const t = folder({ files: { "package.json": "{}" } });
  try {
    const model = { generate: async () => { throw Object.assign(new Error("The provider rejected the API key."), { code: "BAD_KEY" }); } };
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    const result = await driver.send("do something");
    assert.equal(result.status, "failed");
    assert.match(result.text, /rejected the API key/);
  } finally {
    t.cleanup();
  }
});

test("stop() cancels the running turn", async () => {
  const t = folder({ files: { "package.json": "{}" } });
  try {
    let driver;
    const model = { generate: async () => { driver.stop(); return { text: "", toolCalls: [{ id: "1", name: "glob", args: { pattern: "*" } }] }; } };
    driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    assert.equal((await driver.send("go")).status, "cancelled");
  } finally {
    t.cleanup();
  }
});

test("an unanswered question is reported by pending() after a resume", async () => {
  const t = folder({ files: { "package.json": "{}" } });
  try {
    const first = createDriver({ root: t.dir, store: t.db, model: scripted([{ text: "", toolCalls: [call("q", "ask_user", { questions: [{ question: "Which?", options: [{ label: "a" }, { label: "b" }] }] })] }]), front: { ...quiet, ask: async () => { throw new Error("terminal closed"); } }, config: {} });
    await first.send("go").catch(() => {});
    const resumed = createDriver({ root: t.dir, store: t.db, model: scripted([]), front: quiet, config: {}, resumeId: first.session.id });
    assert.equal(resumed.pending().questions[0].question, "Which?");
  } finally {
    t.cleanup();
  }
});

test("undo() puts the turn's files back using the checkpoint", async () => {
  const t = folder({ git: true, files: { "package.json": "{}", "keep.txt": "original" } });
  try {
    const model = scripted([{ text: "", toolCalls: [call("1", "write_file", { path: "keep.txt", content: "changed" })] }, { text: "done", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    driver.setMode("acceptEdits");
    await driver.send("change keep.txt");
    assert.equal(readFileSync(path.join(t.dir, "keep.txt"), "utf8"), "changed");
    assert.equal(driver.undo().ok, true);
    assert.equal(readFileSync(path.join(t.dir, "keep.txt"), "utf8"), "original");
  } finally {
    t.cleanup();
  }
});
```

- [ ] **Step 2: Write the failing end-to-end test**

`packages/engine/test/e2e.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createDriver } from "../src/driver.js";

const call = (id, name, args) => ({ id, name, args });

test("idea -> questions -> plan -> approve -> files -> passing check -> verified, with no network", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-e2e-"));
  const db = openStore(path.join(dir, ".store.db"));
  try {
    const replies = [
      // A misbehaving first move: writing before asking. The plan gate must refuse it.
      { text: "", toolCalls: [call("w0", "write_file", { path: "early.js", content: "// too soon" })] },
      { text: "", toolCalls: [call("q", "ask_user", { questions: [
        { question: "Which stack?", options: [{ label: "Plain Node (recommended)" }, { label: "Vite + React" }] },
        { question: "Where should data live?", options: [{ label: "A JSON file" }, { label: "In memory" }] },
      ] })] },
      { text: "", toolCalls: [call("p", "submit_plan", { summary: "A tiny habit counter", stack: "Plain Node", files: ["habits.js", "habits.test.js"], commands: ["node --test"], done: "node --test passes" })] },
      { text: "", toolCalls: [
        call("w1", "write_file", { path: "habits.js", content: "export const count = (list) => list.length;\n" }),
        call("w2", "write_file", { path: "habits.test.js", content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { count } from './habits.js';\ntest('counts', () => assert.equal(count([1, 2]), 2));\n" }),
        call("w3", "write_file", { path: "package.json", content: "{\"type\":\"module\"}\n" }),
      ] },
      { text: "", toolCalls: [call("t", "run_command", { command: "node --test" })] },
      { text: "Built a habit counter; node --test passes.", toolCalls: [] },
    ];
    const model = { generate: async () => replies.shift() };
    const log = [];
    const front = {
      approve: async (request) => { log.push(`approve:${request.tool}`); return true; },
      ask: async (questions) => { log.push("ask"); return questions.map((q) => ({ question: q.question, answer: q.options[0].label })); },
      reviewPlan: async () => { log.push("plan"); return { decision: "approve" }; },
    };
    const driver = createDriver({ root: dir, store: db, model, front, config: {} });
    const result = await driver.send("build me a habit tracker");

    assert.equal(result.flow, "build");
    assert.equal(result.status, "done");
    assert.equal(result.verifyState, "verified");
    assert.equal(existsSync(path.join(dir, "early.js")), false, "a write before approval must be refused");
    assert.equal(existsSync(path.join(dir, "habits.js")), true);
    assert.deepEqual(log.filter((entry) => entry === "ask" || entry === "plan"), ["ask", "plan"]);

    const kinds = driver.sessions.events(driver.session.id).map((event) => event.kind);
    assert.ok(kinds.indexOf("question") < kinds.indexOf("plan"));
    assert.ok(kinds.indexOf("plan") < kinds.indexOf("plan_review"));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the same build with a failing check is reported unverified, never done-and-fine", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-e2e-"));
  const db = openStore(path.join(dir, ".store.db"));
  try {
    const replies = [
      { text: "", toolCalls: [call("p", "submit_plan", { summary: "s", stack: "Plain Node", files: ["a.js"], commands: [], done: "d" })] },
      { text: "", toolCalls: [call("w", "write_file", { path: "a.js", content: "export const a = 1;\n" })] },
      { text: "Done.", toolCalls: [] },
      { text: "I could not run a check.", toolCalls: [] },
    ];
    const model = { generate: async () => replies.shift() };
    const front = { approve: async () => true, ask: async () => [], reviewPlan: async () => ({ decision: "approve" }) };
    const driver = createDriver({ root: dir, store: db, model, front, config: {} });
    const result = await driver.send("build me a small tool");
    assert.equal(result.verifyState, "unverified");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 3: Run to see them fail**

Run: `node --test packages/engine/test/driver.test.js packages/engine/test/e2e.test.js`
Expected: FAIL (`Cannot find module '../src/driver.js'`).

- [ ] **Step 4: Write the driver**

`packages/engine/src/driver.js`:

```js
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createCodeSessions } from "./session.js";
import { createCodingTools } from "./tools.js";
import { createCodeLoop } from "./loop.js";
import { createCodeCheckpoints } from "./checkpoints.js";
import { createHeavyQueue } from "./queue.js";
import { createCodeMemory } from "./memory.js";
import { buildCodingPrompt } from "./context.js";
import { gatherPromptInput } from "./gather.js";
import { GENERAL_SECRET_PATH } from "./paths.js";
import { readRules } from "./permissions.js";
import { createShellTools } from "./shell.js";
import { pendingQuestion } from "./interview.js";
import { BUILD_GUIDE, YOLO_GUIDE, classifyRequest, classifyWithModel, inspectFolder, wantsDefaults } from "./intake.js";

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8").trim();
  } catch {
    return "";
  }
}

const approvalKey = ({ tool, args }) => (tool === "run_command" ? `run_command:${args?.command ?? ""}` : tool);

/**
 * One session in one folder. The front end (terminal or browser) supplies `front`; everything else,
 * including the order of ask, plan, approve, build, check, lives here and in the loop.
 */
export function createDriver({ root, store, model, front, config = {}, auditFn = () => {}, resumeId = null, shell = null }) {
  const repo = path.resolve(root);
  const sessions = createCodeSessions({ db: store, auditFn, onEvent: (event) => front.onEvent?.(event) });
  const resumed = resumeId ? sessions.get(resumeId) : null;
  const session = resumed ?? sessions.active(repo) ?? sessions.open({ repo, mode: "manual", model: model.label ?? null }).session;
  const memory = createCodeMemory({ db: store });
  const tools = createCodingTools({ root: repo, session, sessionStore: sessions, sessionId: session.id, memory, secretPattern: GENERAL_SECRET_PATH });
  const shellTools = shell ?? createShellTools({ env: { ...process.env, SPECTRA_WORKSPACE: repo } });
  const checkpoints = createCodeCheckpoints({ db: store });
  const loop = createCodeLoop({ provider: model, tools, sessions, shell: shellTools, db: store, auditFn, checkpoints, queue: createHeavyQueue() });
  const rules = readRules(existsSync(path.join(repo, ".spectra", "code.json")) ? readFileSync(path.join(repo, ".spectra", "code.json"), "utf8") : "");
  const always = new Set();
  let currentMode = session.mode;
  let cancelled = false;
  let running = false;

  const approve = async (request) => {
    const key = approvalKey(request);
    if (always.has(key)) return true;
    const answer = await front.approve(request);
    if (answer === "always") {
      always.add(key);
      return true;
    }
    return answer === true;
  };

  async function send(message, { yolo = false } = {}) {
    if (running) return { status: "busy", text: "A turn is already running.", flow: "edit", verifyState: "none" };
    running = true;
    cancelled = false;
    try {
      const folder = inspectFolder(repo);
      let flow = classifyRequest({ message, folder });
      if (flow === "unsure") flow = await classifyWithModel({ model, message });
      const skipQuestions = flow === "build" && (yolo || wantsDefaults(message));
      let guide = "";
      if (flow === "build") {
        guide = skipQuestions ? YOLO_GUIDE : BUILD_GUIDE;
        currentMode = skipQuestions ? "acceptEdits" : "plan";
        sessions.touch(session.id, { mode: currentMode });
      }
      const gated = flow === "build" && !skipQuestions;
      const input = gatherPromptInput({
        root: repo, repo: path.basename(repo), branch: git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]), mode: currentMode, goal: message,
        memory, todos: sessions.todos(session.id), events: sessions.events(session.id).slice(-12),
      });
      const system = [buildCodingPrompt(input), guide].filter(Boolean).join("\n\n");
      let result;
      try {
        result = await loop.run({
          session, goal: message, system, mode: currentMode, rules, root: repo, approve,
          ask: front.ask ? (questions) => front.ask(questions) : null,
          reviewPlan: front.reviewPlan && (gated || currentMode === "plan") ? (plan) => front.reviewPlan(plan) : null,
          onText: front.onText ?? null,
          isCancelled: () => cancelled,
          maxTokens: config.maxTokens ?? 8192,
          maxIterations: config.maxIterations ?? 120,
          wallClockMs: config.wallClockMs ?? 30 * 60_000,
        });
      } catch (error) {
        return { status: "failed", text: String(error?.message ?? error), reason: error?.code ?? "FAILED", verifyState: "none", flow };
      }
      // The loop may have switched the mode when a plan was approved.
      currentMode = sessions.get(session.id)?.mode ?? currentMode;
      return { ...result, flow };
    } finally {
      running = false;
    }
  }

  return {
    session,
    sessions,
    send,
    stop() {
      cancelled = true;
    },
    get mode() {
      return currentMode;
    },
    setMode(mode) {
      currentMode = mode;
      sessions.touch(session.id, { mode });
    },
    pending: () => pendingQuestion(sessions.events(session.id, 1000)),
    undo() {
      const last = checkpoints.list(session.id, 1)[0];
      if (!last) return { ok: false, code: "NO_CHECKPOINT", message: "There is nothing to undo yet." };
      return checkpoints.restore({ root: repo, sessionId: session.id, sha: last.commit_sha });
    },
    diffStat: () => git(repo, ["--no-pager", "diff", "--stat"]),
    recent: (limit = 5) => store.prepare("SELECT id, mode, goal, status, verify_state, updated_at FROM code_sessions WHERE repo = ? ORDER BY id DESC LIMIT ?").all(repo, limit),
    close() {
      sessions.close(session.id, { status: "done", verifyState: sessions.get(session.id)?.verifyState ?? "none" });
    },
  };
}
```

Note for the implementer: `undo()` relies on the loop's checkpoint, which needs a git repository with at least one commit; in an empty non-git folder `checkpoints.create` returns `NO_COMMITS` and the turn still runs. `undo()` then reports `NO_CHECKPOINT`. The CLI's `/undo` message says to run `git init` and make a first commit to enable it (Task 7).

- [ ] **Step 5: Write the public index**

`packages/engine/src/index.js`:

```js
export { createDriver } from "./driver.js";
export { openStore, defaultHome } from "./store.js";
export { createFileAudit } from "./audit.js";
export { PROVIDERS, loadConfig, saveConfig, isConfigured, describeConfig } from "./config.js";
export { createModel, ModelError } from "./model/index.js";
export { MODES, isMode } from "./permissions.js";
export { resolveInside, GENERAL_SECRET_PATH } from "./paths.js";
export { inspectFolder } from "./intake.js";
```

- [ ] **Step 6: Run the tests**

Run: `node --test packages/engine/test/`
Expected: PASS. Likely snags and what they mean:
- The `run_command` in the e2e test comes back `NEEDS_APPROVAL` or `DENIED`: check `classify("node --test")` in `packages/engine/src/shell.js`. The e2e front end approves every ask, and the loop auto-runs `shell.approve`, so an `ask` verdict still passes; a `never` verdict means choose another harmless check command that `isVerificationCommand` accepts (`node --test` is on its list).
- The `undo` test fails with `NO_COMMITS`: the helper's `git commit --allow-empty` handles an empty repo; make sure `git` is on `PATH`.
- Windows: `run_command` runs through the shell tool's own bash invocation; if it cannot find bash, the e2e test is the place that shows it. Report that to the owner instead of working around it.

- [ ] **Step 7: Commit**

```bash
git add packages/engine
git commit -m "feat(engine): one session driver for every front end

Classifies the request, runs a new project in plan mode with the interview guide (or acceptEdits for 'just build it'), remembers 'always' approvals for the session, turns a provider failure into an honest failed result, and offers stop, undo and resume. An end-to-end test with a scripted model proves a write before approval is refused and that an unchecked build is reported unverified.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: The terminal front end (`spectra-code`)

**Files:**
- Create: `apps/cli/terminal.js`, `apps/cli/setup.js`, `apps/cli/main.js`, `bin/spectra-code-server.js` (moved), `bin/spectra-code.js` (new dispatcher)
- Modify: `docs/CODE_HARNESS.md` (the "Starting" section)
- Test: `apps/cli/test/terminal.test.js`, `apps/cli/test/main.test.js`

**Interfaces:**
- Consumes: Task 6 `createDriver`, Task 2 `openStore`/`defaultHome`/`createFileAudit`, Task 3 `loadConfig`/`saveConfig`/`isConfigured`/`createModel`.
- Produces:
  - `formatEvent(event) -> string | null` (compact one-line view of a session event; `null` hides it).
  - `formatPlan(plan) -> string`, `formatQuestion(question, index, total) -> string`, `parseChoice(input, options) -> string` (a number picks that option's label; anything else is the typed answer).
  - `createTerminal({ input, output }) -> { prompt(text, { signal }) -> Promise<string|null>, front(driverRef), close() }`.
  - `runSetup({ terminal, home, existing }) -> config` (first-run wizard).
  - `main(argv, { input, output, env, createModelImpl, home }) -> Promise<number>` (exit code).

- [ ] **Step 1: Write the failing formatting tests**

`apps/cli/test/terminal.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { formatEvent, formatPlan, formatQuestion, parseChoice } from "../terminal.js";

test("a tool call that ran is a compact line with its target; a hidden kind is null", () => {
  assert.equal(formatEvent({ kind: "tool_call", tool: "edit_file", verdict: "run", args: { path: "src/App.tsx" } }), "· edit_file src/App.tsx");
  assert.equal(formatEvent({ kind: "tool_call", tool: "run_command", verdict: "run", args: { command: "npm run build" } }), "· run_command npm run build");
  assert.equal(formatEvent({ kind: "tool_call", tool: "write_file", verdict: "deny", args: { path: "x" } }), "· write_file x  (blocked)");
  assert.equal(formatEvent({ kind: "tool_result", tool: "edit_file", resultCode: "OK", diffStat: JSON.stringify({ added: 12, removed: 3 }) }), "  +12 −3");
  assert.equal(formatEvent({ kind: "tool_result", tool: "run_command", resultCode: "OK" }), null);
  assert.equal(formatEvent({ kind: "tool_result", tool: "edit_file", resultCode: "STALE_READ" }), "  failed: STALE_READ");
  assert.equal(formatEvent({ kind: "checkpoint" }), null);
  assert.equal(formatEvent({ kind: "plan_review", verdict: "approve" }), "· plan approved");
});

test("a question prints numbered options, and a number or typed text becomes the answer", () => {
  const q = { question: "Which stack?", options: [{ label: "Vite + React (recommended)", description: "fast" }, { label: "Next.js" }] };
  const text = formatQuestion(q, 0, 2);
  assert.match(text, /\(1\/2\) Which stack\?/);
  assert.match(text, /1\) Vite \+ React \(recommended\) — fast/);
  assert.match(text, /2\) Next\.js/);
  assert.equal(parseChoice("2", q.options), "Next.js");
  assert.equal(parseChoice(" 1 ", q.options), "Vite + React (recommended)");
  assert.equal(parseChoice("9", q.options), "9");
  assert.equal(parseChoice("svelte please", q.options), "svelte please");
});

test("a plan prints the stack, files, commands and what done means", () => {
  const text = formatPlan({ summary: "A tracker", stack: "Vite + React", files: ["a.js", "b.js"], commands: ["npm run build"], done: "build passes" });
  for (const part of ["A tracker", "Vite + React", "a.js", "b.js", "npm run build", "build passes"]) assert.match(text, new RegExp(part.replace(/[+]/g, "\\+")));
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test apps/cli/test/terminal.test.js`
Expected: FAIL (`Cannot find module '../terminal.js'`).

- [ ] **Step 3: Write `terminal.js`**

```js
import { createInterface } from "node:readline";

const HIDDEN = new Set(["checkpoint", "queued", "note", "question", "answer", "plan", "approval", "rollback"]);

/** One compact line per event, or null when it is noise. Arguments arrive already redacted by the session log. */
export function formatEvent(event) {
  if (HIDDEN.has(event.kind)) return null;
  if (event.kind === "plan_review") return event.verdict === "approve" ? "· plan approved" : event.verdict === "edit" ? "· plan sent back" : "· plan cancelled";
  if (event.kind === "tool_call") {
    const target = event.args?.path ?? event.args?.command ?? event.args?.pattern ?? "";
    const line = `· ${event.tool}${target ? ` ${target}` : ""}`;
    return event.verdict === "deny" ? `${line}  (blocked)` : line;
  }
  if (event.kind === "tool_result") {
    if (event.resultCode && event.resultCode !== "OK") return `  failed: ${event.resultCode}`;
    if (event.diffStat) {
      try {
        const stats = JSON.parse(event.diffStat);
        if (Number.isFinite(stats.added) || Number.isFinite(stats.removed)) return `  +${stats.added ?? 0} −${stats.removed ?? 0}`;
      } catch {
        // An unreadable stat is simply not shown.
      }
    }
    return null;
  }
  return null;
}

export function formatQuestion(question, index, total) {
  const lines = [`\n(${index + 1}/${total}) ${question.question}`];
  question.options.forEach((option, i) => lines.push(`  ${i + 1}) ${option.label}${option.description ? ` — ${option.description}` : ""}`));
  lines.push("Type a number, or your own answer.");
  return lines.join("\n");
}

export function parseChoice(input, options) {
  const text = String(input ?? "").trim();
  const number = Number(text);
  if (/^\d+$/.test(text) && number >= 1 && number <= options.length) return options[number - 1].label;
  return text;
}

export function formatPlan(plan) {
  return [
    "\nPlan",
    `  ${plan.summary}`,
    `  Stack: ${plan.stack}`,
    plan.files.length ? `  Files: ${plan.files.join(", ")}` : "",
    plan.commands.length ? `  Commands: ${plan.commands.join("; ")}` : "",
    `  Done means: ${plan.done}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** A readline wrapper whose prompts can be aborted, so Ctrl-C never leaves a question hanging. */
export function createTerminal({ input = process.stdin, output = process.stdout } = {}) {
  const rl = createInterface({ input, output, terminal: Boolean(input.isTTY) });
  let aborter = null;
  const write = (text) => output.write(`${text}\n`);

  const prompt = (text) =>
    new Promise((resolve) => {
      aborter = () => resolve(null);
      rl.question(text, (answer) => {
        aborter = null;
        resolve(answer);
      });
    });

  /** The front end the driver talks to. `onText` streams the model's words as they arrive. */
  const front = () => ({
    approve: async ({ tool, args }) => {
      const detail = args?.path ?? args?.command ?? "";
      const answer = await prompt(`\nAllow ${tool}${detail ? ` ${detail}` : ""}? [y/N/a=always this session] `);
      if (/^a(lways)?$/i.test(String(answer ?? "").trim())) return "always";
      return /^y(es)?$/i.test(String(answer ?? "").trim());
    },
    ask: async (questions) => {
      const answers = [];
      for (let i = 0; i < questions.length; i += 1) {
        write(formatQuestion(questions[i], i, questions.length));
        const raw = await prompt("> ");
        if (raw === null) return null;
        answers.push({ question: questions[i].question, answer: parseChoice(raw, questions[i].options) });
      }
      return answers;
    },
    reviewPlan: async (plan) => {
      write(formatPlan(plan));
      for (;;) {
        const raw = await prompt("\n[a]pprove, [e]dit, [c]ancel? ");
        const choice = String(raw ?? "c").trim().toLowerCase();
        if (raw === null || choice.startsWith("c")) return { decision: "cancel" };
        if (choice.startsWith("a")) return { decision: "approve" };
        if (choice.startsWith("e")) {
          const feedback = await prompt("What should change? ");
          return feedback === null ? { decision: "cancel" } : { decision: "edit", feedback: String(feedback).trim() };
        }
      }
    },
    onText: (delta) => output.write(delta),
    onEvent: (event) => {
      const line = formatEvent({ ...event, args: event.args });
      if (line) write(line);
    },
  });

  return {
    prompt,
    write,
    front,
    abortPrompt: () => aborter?.(),
    onInterrupt: (handler) => rl.on("SIGINT", handler),
    close: () => rl.close(),
  };
}
```

- [ ] **Step 4: Run the formatting tests**

Run: `node --test apps/cli/test/terminal.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Write the failing main tests**

`apps/cli/test/main.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { main } from "../main.js";

const run = async ({ argv, lines = [], model, env = {} }) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "cli-home-"));
  const dir = mkdtempSync(path.join(os.tmpdir(), "cli-work-"));
  const input = new PassThrough();
  const output = new PassThrough();
  let text = "";
  output.on("data", (chunk) => { text += chunk.toString(); });
  const done = main([...argv, dir], {
    input, output, home, cwd: dir, env: { SPECTRA_CODE_PROVIDER: "ollama", SPECTRA_CODE_MODEL: "m", ...env },
    createModelImpl: () => model ?? { label: "ollama:m", generate: async () => ({ text: "hello from the model", toolCalls: [] }) },
  });
  for (const line of lines) input.write(`${line}\n`);
  input.end();
  const code = await done;
  rmSync(home, { recursive: true, force: true });
  rmSync(dir, { recursive: true, force: true });
  return { code, text };
};

test("--print runs one task and prints what the model said", async () => {
  const { code, text } = await run({ argv: ["--print", "say hi"] });
  assert.equal(code, 0);
  assert.match(text, /hello from the model/);
});

test("/help lists the slash commands and /quit exits cleanly", async () => {
  const { code, text } = await run({ argv: [], lines: ["/help", "/quit"] });
  assert.equal(code, 0);
  for (const command of ["/mode", "/plan", "/undo", "/diff", "/model", "/resume", "/help", "/quit"]) assert.ok(text.includes(command), command);
});

test("/mode with a name switches mode, and an unknown one is refused", async () => {
  const { text } = await run({ argv: [], lines: ["/mode acceptEdits", "/mode nonsense", "/quit"] });
  assert.match(text, /mode acceptEdits/);
  assert.match(text, /unknown mode/i);
});

test("a missing key stops with a pointer to setup instead of a stack trace", async () => {
  const { code, text } = await run({ argv: ["--print", "x"], env: { SPECTRA_CODE_PROVIDER: "anthropic", SPECTRA_CODE_MODEL: "", SPECTRA_CODE_API_KEY: "" }, model: null });
  assert.notEqual(code, 0);
  assert.match(text, /not set up|setup/i);
});

test("a failed turn exits non-zero in --print mode and says why", async () => {
  const model = { label: "ollama:m", generate: async () => { throw Object.assign(new Error("The provider rejected the API key."), { code: "BAD_KEY" }); } };
  const { code, text } = await run({ argv: ["--print", "x"], model });
  assert.equal(code, 1);
  assert.match(text, /rejected the API key/);
});
```

- [ ] **Step 6: Run to see it fail**

Run: `node --test apps/cli/test/main.test.js`
Expected: FAIL (`Cannot find module '../main.js'`).

- [ ] **Step 7: Write the setup wizard**

`apps/cli/setup.js`:

```js
import { PROVIDERS, saveConfig } from "../../packages/engine/src/index.js";

const DEFAULT_MODELS = { anthropic: "claude-sonnet-5-5", "openai-compatible": "", ollama: "qwen2.5-coder" };

/** Ask for a provider, a model and (when needed) a key and a URL; save them; return the config. */
export async function runSetup({ terminal, home, existing = {} }) {
  terminal.write("\nLet's set up your model. Your key is stored on this computer only, in ~/.spectra-code/config.json.");
  terminal.write(`Providers: ${PROVIDERS.map((name, i) => `${i + 1}) ${name}`).join("  ")}`);
  const pick = String((await terminal.prompt(`Provider [${existing.provider || "anthropic"}]: `)) ?? "").trim();
  const provider = PROVIDERS[Number(pick) - 1] ?? (PROVIDERS.includes(pick) ? pick : existing.provider || "anthropic");
  const modelAnswer = String((await terminal.prompt(`Model [${existing.model || DEFAULT_MODELS[provider] || "name"}]: `)) ?? "").trim();
  const model = modelAnswer || existing.model || DEFAULT_MODELS[provider];
  let baseUrl = existing.baseUrl || "";
  if (provider === "openai-compatible") baseUrl = String((await terminal.prompt(`Base URL (for example https://openrouter.ai/api/v1) [${baseUrl}]: `)) ?? "").trim() || baseUrl;
  let apiKey = existing.apiKey || "";
  if (provider !== "ollama") apiKey = String((await terminal.prompt("API key (input is visible; paste and press Enter): ")) ?? "").trim() || apiKey;
  const config = { provider, model, apiKey, baseUrl };
  saveConfig({ home, config });
  terminal.write("Saved. Change it any time with /setup.");
  return config;
}
```

- [ ] **Step 8: Write `main.js`**

```js
import path from "node:path";
import {
  MODES, createDriver, createFileAudit, createModel, defaultHome, isConfigured, loadConfig, openStore,
} from "../../packages/engine/src/index.js";
import { createTerminal } from "./terminal.js";
import { runSetup } from "./setup.js";

const HELP = [
  "/help            this list",
  "/mode [name]     show or set the mode (manual, acceptEdits, plan, auto)",
  "/plan            switch to plan mode: it will propose before it changes anything",
  "/undo            put the files back as they were before the last turn (needs a git repo with a commit)",
  "/diff            show what changed in git",
  "/model           show the model; /model <name> to change it for this session",
  "/resume          list recent sessions for this folder",
  "/setup           change provider, model or key",
  "/quit            leave",
].join("\n");

const SAFE_MODES = ["manual", "acceptEdits", "plan", "auto"];

function parseArgs(argv) {
  const args = [...argv];
  const take = (name) => {
    const index = args.indexOf(name);
    if (index < 0) return null;
    const value = args[index + 1];
    const has = value !== undefined && !value.startsWith("--");
    args.splice(index, has ? 2 : 1);
    return has ? value : true;
  };
  const options = { mode: take("--mode"), model: take("--model"), resume: take("--resume"), print: take("--print"), ui: take("--ui"), yolo: take("--yolo") };
  return { options, target: args.find((arg) => !arg.startsWith("--")) ?? null };
}

export async function main(argv, { input = process.stdin, output = process.stdout, env = process.env, home = defaultHome(env), cwd = process.cwd(), createModelImpl = createModel } = {}) {
  const { options, target } = parseArgs(argv);
  const root = path.resolve(target ?? cwd);
  const terminal = createTerminal({ input, output });
  const say = (text) => terminal.write(text);

  let config = loadConfig({ home, env });
  if (options.model && options.model !== true) config = { ...config, model: options.model };
  if (!isConfigured(config)) {
    if (typeof options.print === "string" || !input.isTTY) {
      say("spectra-code is not set up yet. Run it in a terminal to choose a provider, or set SPECTRA_CODE_PROVIDER, SPECTRA_CODE_MODEL and SPECTRA_CODE_API_KEY.");
      terminal.close();
      return 1;
    }
    config = await runSetup({ terminal, home, existing: config });
  }

  const store = openStore(path.join(home, "sessions.db"));
  const audit = createFileAudit(path.join(home, "audit.log"));
  let model = createModelImpl(config);
  const front = terminal.front();
  const driver = createDriver({ root, store, model: { label: model.label, generate: (request) => model.generate(request) }, front, config, auditFn: audit, resumeId: options.resume && options.resume !== true ? Number(options.resume) : null });
  if (options.mode && SAFE_MODES.includes(options.mode)) driver.setMode(options.mode);

  if (options.ui) {
    terminal.close();
    store.close();
    const { runWeb } = await import("../web/run.js");
    return runWeb({ root, home, config, createModelImpl, output });
  }

  const finish = (code) => {
    driver.close();
    store.close();
    terminal.close();
    return code;
  };

  let running = false;
  let lastInterrupt = 0;
  terminal.onInterrupt(() => {
    if (running) {
      driver.stop();
      terminal.abortPrompt();
      say("\nstopping after the current step…");
      return;
    }
    if (Date.now() - lastInterrupt < 2000) {
      finish(130);
      process.exit(130);
    }
    lastInterrupt = Date.now();
    say("\n(press Ctrl-C again to exit)");
  });

  const turn = async (message) => {
    running = true;
    try {
      const result = await driver.send(message, { yolo: Boolean(options.yolo) });
      if (!front.onText) say(result.text);
      else if (result.text) output.write("\n");
      const marker = result.verifyState === "unverified" ? " (unverified: no passing check after the last change)" : result.verifyState === "verified" ? " (verified)" : "";
      const stat = driver.diffStat();
      if (stat) say(`\n${stat}`);
      say(`${model.label} · ${driver.mode} · ${result.status}${marker}`);
      return result;
    } finally {
      running = false;
    }
  };

  if (typeof options.print === "string") {
    const result = await turn(options.print);
    return finish(result.status === "failed" ? 1 : 0);
  }

  say(`spectra code — ${path.basename(root)} — ${model.label} — mode ${driver.mode}. Type an idea, or /help.`);
  const waiting = driver.pending();
  if (waiting) {
    say("\nThere is a question from your last session that was never answered:");
    const answers = await front.ask(waiting.questions);
    if (answers) await turn(`Here are my answers to your earlier questions: ${JSON.stringify(answers)}. Continue from there.`);
  }

  for (;;) {
    const line = await terminal.prompt(`\n${path.basename(root)} ${driver.mode}> `);
    if (line === null) return finish(0);
    const text = line.trim();
    if (!text) continue;
    if (text === "/quit" || text === "/exit") return finish(0);
    if (text === "/help") { say(HELP); continue; }
    if (text === "/plan") { driver.setMode("plan"); say("mode plan"); continue; }
    if (text === "/mode" || text.startsWith("/mode ")) {
      const wanted = text.slice(5).trim();
      if (!wanted) { say(`mode ${driver.mode} (options: ${SAFE_MODES.join(", ")})`); continue; }
      if (!SAFE_MODES.includes(wanted) || !MODES.includes(wanted)) { say(`unknown mode "${wanted}". Options: ${SAFE_MODES.join(", ")}`); continue; }
      driver.setMode(wanted);
      say(`mode ${wanted}`);
      continue;
    }
    if (text === "/diff") { say(driver.diffStat() || "no changes (git diff is empty or this is not a git repository)"); continue; }
    if (text === "/undo") {
      const undone = driver.undo();
      say(undone.ok ? `put ${undone.files} files back${undone.removed?.length ? `, removed ${undone.removed.length} new ones` : ""}` : `${undone.message || "could not undo"} (undo needs a git repository with at least one commit)`);
      continue;
    }
    if (text === "/resume") {
      const rows = driver.recent(5);
      say(rows.length ? rows.map((row) => `#${row.id} ${row.status} ${row.goal ?? ""}`).join("\n") + "\nStart one again with: spectra-code --resume <id>" : "no earlier sessions here");
      continue;
    }
    if (text === "/model" || text.startsWith("/model ")) {
      const name = text.slice(6).trim();
      if (name) {
        config = { ...config, model: name };
        model = createModelImpl(config);
        say(`model ${model.label} (this session only; /setup saves a default)`);
      } else say(`model ${model.label}`);
      continue;
    }
    if (text === "/setup") { config = await runSetup({ terminal, home, existing: config }); model = createModelImpl(config); say(`model ${model.label}`); continue; }
    if (text.startsWith("/")) { say("unknown command. /help lists them."); continue; }
    await turn(text);
  }
}
```

Two things the implementer must keep true: (a) the driver is built with a small wrapper object around `model` so that `/model` and `/setup` take effect on the next turn: change the `model:` argument to `{ get label() { return model.label; }, generate: (request) => model.generate(request) }` so the label is read live; (b) `front.onText` is always defined for the terminal, so the `if (!front.onText) say(result.text)` branch only matters if streaming is turned off in Task 9; until Task 9 lands no text is streamed, so in this task replace those two lines with `say(result.text);` and restore the streaming branch in Task 9 Step 5.

- [ ] **Step 9: Move the old script and write the dispatcher**

```bash
git mv bin/spectra-code.js bin/spectra-code-server.js
```

`bin/spectra-code.js`:

```js
#!/usr/bin/env node
// With --server, --legacy or SPECTRA_CODE_SERVER the old Spectra-server-bound script runs; everything else
// is the standalone tool, which needs no server and keeps its own sessions in ~/.spectra-code.
const argv = process.argv.slice(2);
const wantsServerScript = argv.includes("--server") || argv.includes("--legacy") || Boolean(process.env.SPECTRA_CODE_SERVER);

if (wantsServerScript) {
  await import("./spectra-code-server.js");
} else {
  const { main } = await import("../apps/cli/main.js");
  process.exitCode = await main(argv);
}
```

In `docs/CODE_HARNESS.md`, in the "Starting" section, add one line above the code block: `The commands below drive the server-bound harness; add `--legacy` (or `--server <url> --token <t>`) to run them. Plain `spectra-code` is the standalone tool, see `docs/SPECTRA_CODE.md`.` and change each `node bin/spectra-code.js` in that block to `node bin/spectra-code.js --legacy`.

- [ ] **Step 10: Run the tests**

Run: `node --test apps/cli/test/ packages/engine/test/`
Expected: PASS. If `main.test.js` hangs, the usual cause is a prompt waiting on a closed `PassThrough`; `prompt` resolves `null` on `rl` close — make sure `terminal.close()` runs on every return path, and that the `rl.on("close")` case resolves the pending prompt (add `rl.on("close", () => aborter?.())` in `createTerminal` if needed).

Run: `node --test tests/code*.test.js tests/shell*.test.js tests/apiCode.test.js 2>&1 | tail -12`
Expected: same pass count as Task 1 Step 1.

- [ ] **Step 11: Smoke it by hand**

Run in an empty temp folder with `SPECTRA_CODE_PROVIDER=ollama SPECTRA_CODE_MODEL=anything node "<repo>/bin/spectra-code.js"` and type `/help` then `/quit`.
Expected: the header line, the help list, a clean exit. (No model call is made.)

- [ ] **Step 12: Commit**

```bash
git add apps bin docs/CODE_HARNESS.md
git commit -m "feat(cli): a Claude Code-style terminal for the standalone engine

Type an idea in any folder: numbered questions, a plan card with approve/edit/cancel, inline allow/deny/always approvals, compact tool lines, slash commands (/mode /plan /undo /diff /model /resume /setup), Ctrl-C to stop a turn and twice to exit, and a first-run setup wizard. bin/spectra-code.js now dispatches: the old server-bound script is bin/spectra-code-server.js, reached with --server or --legacy.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 8: The local web UI

**Files:**
- Create: `apps/web/server.js`, `apps/web/run.js`, `apps/web/public/index.html`, `apps/web/public/app.js`, `apps/web/public/style.css`
- Test: `apps/web/test/server.test.js`

**Interfaces:**
- Consumes: Task 6 `createDriver`, Task 1 `resolveInside`/`GENERAL_SECRET_PATH`.
- Produces: `startWebServer({ root, driverFactory, port = 0, token = randomToken(), publicDir }) -> Promise<{ url, port, token, close() }>` where `driverFactory(front) -> driver` (the server builds the `front` and hands it over, so tests can pass a fake). `runWeb({ root, home, config, createModelImpl, output }) -> Promise<number>` starts it, prints the URL and waits for Ctrl-C.
- HTTP API (JSON; every `/api/*` call needs the token in header `x-spectra-token`; the page gets it from `?token=` in its URL):
  - `GET /api/state` -> `{ root, mode, label, running, history: [event...], prompt: { type, id, ... } | null }`
  - `GET /api/events` -> SSE stream of `{ type, ... }` objects (`event`, `text`, `prompt`, `prompt_closed`, `turn_start`, `turn_done`, `mode`)
  - `POST /api/message` `{ text, yolo? }` -> 202
  - `POST /api/prompt/:id` `{ answers? | decision?, feedback?, allow? }` -> 200 (`question`: `answers`; `plan`: `decision` + optional `feedback`; `approval`: `allow` = `"yes"|"no"|"always"`)
  - `POST /api/stop`, `POST /api/mode` `{ mode }`
  - `GET /api/files` -> `{ files: [path...] }` (git-aware, capped), `GET /api/file?path=` -> `{ path, text, truncated }`, `GET /api/diff` -> `{ stat, diff }`
  - Static: `/`, `/app.js`, `/style.css` (no token needed; they hold no data).

- [ ] **Step 1: Write the failing server tests**

`apps/web/test/server.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startWebServer } from "../server.js";

function fakeDriver(front, calls) {
  return {
    mode: "manual",
    session: { id: 1 },
    sessions: { events: () => [] },
    pending: () => null,
    send: async (text, options) => {
      calls.push({ text, options });
      front.onEvent?.({ sessionId: 1, seq: 1, kind: "tool_call", tool: "write_file", verdict: "run", args: { path: "a.js" } });
      front.onText?.("hello");
      return { status: "done", text: "hello", verifyState: "none", flow: "edit" };
    },
    stop() { calls.push("stop"); },
    setMode(mode) { this.mode = mode; calls.push(`mode:${mode}`); },
    diffStat: () => " a.js | 1 +",
    close() {},
  };
}

async function boot() {
  const root = mkdtempSync(path.join(os.tmpdir(), "web-root-"));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src", "a.js"), "export const a = 1;\n");
  writeFileSync(path.join(root, ".env"), "SECRET=1\n");
  const calls = [];
  let front;
  const server = await startWebServer({ root, driverFactory: (f) => { front = f; return fakeDriver(f, calls); } });
  const call = (pathname, { method = "GET", body, headers = {} } = {}) =>
    fetch(`${server.url}${pathname}`, { method, headers: { "x-spectra-token": server.token, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { root, calls, server, call, front: () => front, cleanup: async () => { await server.close(); rmSync(root, { recursive: true, force: true }); } };
}

test("the page loads without a token but the API refuses without one", async () => {
  const t = await boot();
  try {
    assert.equal((await fetch(`${t.server.url}/`)).status, 200);
    assert.equal((await fetch(`${t.server.url}/api/state`)).status, 403);
    assert.equal((await fetch(`${t.server.url}/api/state`, { headers: { "x-spectra-token": "wrong" } })).status, 403);
    assert.equal((await t.call("/api/state")).status, 200);
  } finally {
    await t.cleanup();
  }
});

test("a request with a foreign Host or Origin is refused, so another web page cannot drive it", async () => {
  const t = await boot();
  try {
    assert.equal((await t.call("/api/state", { headers: { host: "evil.example" } })).status, 403);
    assert.equal((await t.call("/api/message", { method: "POST", body: { text: "x" }, headers: { origin: "http://evil.example" } })).status, 403);
    assert.equal(t.calls.length, 0);
  } finally {
    await t.cleanup();
  }
});

test("POST /api/message runs a turn and reports it done", async () => {
  const t = await boot();
  try {
    assert.equal((await t.call("/api/message", { method: "POST", body: { text: "build a thing", yolo: true } })).status, 202);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(t.calls[0], { text: "build a thing", options: { yolo: true } });
    assert.equal((await t.call("/api/message", { method: "POST", body: { text: "" } })).status, 400);
  } finally {
    await t.cleanup();
  }
});

test("a question becomes a prompt the browser answers, and the answer reaches the driver", async () => {
  const t = await boot();
  try {
    const asking = t.front().ask([{ question: "Stack?", options: [{ label: "a" }, { label: "b" }] }]);
    const state = await (await t.call("/api/state")).json();
    assert.equal(state.prompt.type, "question");
    const answered = await t.call(`/api/prompt/${state.prompt.id}`, { method: "POST", body: { answers: [{ question: "Stack?", answer: "a" }] } });
    assert.equal(answered.status, 200);
    assert.deepEqual(await asking, [{ question: "Stack?", answer: "a" }]);
    assert.equal((await (await t.call("/api/state")).json()).prompt, null);
    assert.equal((await t.call(`/api/prompt/${state.prompt.id}`, { method: "POST", body: { answers: [] } })).status, 404);
  } finally {
    await t.cleanup();
  }
});

test("plan and approval prompts map the browser's choice to the driver's values", async () => {
  const t = await boot();
  try {
    const plan = t.front().reviewPlan({ summary: "s", stack: "x", files: [], commands: [], done: "d" });
    let state = await (await t.call("/api/state")).json();
    await t.call(`/api/prompt/${state.prompt.id}`, { method: "POST", body: { decision: "edit", feedback: "use Next" } });
    assert.deepEqual(await plan, { decision: "edit", feedback: "use Next" });

    const approval = t.front().approve({ tool: "run_command", args: { command: "npm install" } });
    state = await (await t.call("/api/state")).json();
    assert.equal(state.prompt.type, "approval");
    await t.call(`/api/prompt/${state.prompt.id}`, { method: "POST", body: { allow: "always" } });
    assert.equal(await approval, "always");
  } finally {
    await t.cleanup();
  }
});

test("file reads stay inside the folder, refuse secrets, and the listing hides them", async () => {
  const t = await boot();
  try {
    const ok = await (await t.call("/api/file?path=src/a.js")).json();
    assert.match(ok.text, /export const a/);
    assert.equal((await t.call("/api/file?path=../outside.txt")).status, 400);
    assert.equal((await t.call("/api/file?path=.env")).status, 400);
    const files = (await (await t.call("/api/files")).json()).files;
    assert.ok(files.includes("src/a.js"));
    assert.ok(!files.includes(".env"));
  } finally {
    await t.cleanup();
  }
});

test("stop and mode are forwarded, and an unknown mode is refused", async () => {
  const t = await boot();
  try {
    await t.call("/api/stop", { method: "POST", body: {} });
    await t.call("/api/mode", { method: "POST", body: { mode: "plan" } });
    assert.equal((await t.call("/api/mode", { method: "POST", body: { mode: "bypassPermissions" } })).status, 400);
    assert.deepEqual(t.calls, ["stop", "mode:plan"]);
  } finally {
    await t.cleanup();
  }
});

test("the SSE stream delivers events and text to a listening browser", async () => {
  const t = await boot();
  try {
    const response = await t.call("/api/events");
    assert.equal(response.headers.get("content-type"), "text/event-stream");
    const reader = response.body.getReader();
    await t.call("/api/message", { method: "POST", body: { text: "go" } });
    let seen = "";
    const decoder = new TextDecoder();
    while (!seen.includes("turn_done")) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value);
    }
    assert.match(seen, /"type":"event"/);
    assert.match(seen, /"type":"text"/);
    assert.match(seen, /"type":"turn_done"/);
    await reader.cancel();
  } finally {
    await t.cleanup();
  }
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test apps/web/test/server.test.js`
Expected: FAIL (`Cannot find module '../server.js'`).

- [ ] **Step 3: Write the server**

`apps/web/server.js`:

```js
import { execFileSync } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GENERAL_SECRET_PATH, resolveInside } from "../../packages/engine/src/paths.js";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const MAX_BODY = 64 * 1024;
const MAX_FILE = 200 * 1024;
const WEB_MODES = ["manual", "acceptEdits", "plan", "auto"];

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

function listFiles(root) {
  try {
    const out = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 * 1024 * 1024 });
    return out.toString("utf8").split("\0").filter(Boolean);
  } catch {
    const skip = new Set([".git", "node_modules", "dist", "build"]);
    const found = [];
    const walk = (dir, prefix) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (found.length >= 2000 || skip.has(entry.name)) continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
        else found.push(rel);
      }
    };
    try {
      walk(root, "");
    } catch {
      // An unreadable folder gives a shorter list, not an error.
    }
    return found;
  }
}

export async function startWebServer({ root, driverFactory, port = 0, token = randomBytes(24).toString("hex"), publicDir = PUBLIC }) {
  const listeners = new Set();
  const prompts = new Map();
  let nextPrompt = 1;
  let running = false;
  const history = [];

  const broadcast = (message) => {
    const line = `data: ${JSON.stringify(message)}\n\n`;
    for (const res of listeners) res.write(line);
  };

  const openPrompt = (type, payload) =>
    new Promise((resolve) => {
      const id = nextPrompt++;
      prompts.set(id, { id, type, payload, resolve });
      broadcast({ type: "prompt", prompt: { id, type, ...payload } });
    });

  const closePrompt = (id) => {
    prompts.delete(id);
    broadcast({ type: "prompt_closed", id });
  };

  const front = {
    approve: ({ tool, args }) => openPrompt("approval", { tool, args }),
    ask: (questions) => openPrompt("question", { questions }),
    reviewPlan: (plan) => openPrompt("plan", { plan }),
    onText: (delta) => broadcast({ type: "text", delta }),
    onEvent: (event) => {
      history.push(event);
      if (history.length > 500) history.shift();
      broadcast({ type: "event", event });
    },
  };
  const driver = driverFactory(front);
  const currentPrompt = () => {
    const first = prompts.values().next().value;
    return first ? { id: first.id, type: first.type, ...first.payload } : null;
  };

  const send = (res, status, body, type = "application/json") => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) {
          reject(new Error("too large"));
          req.destroy();
        } else chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
        } catch {
          reject(new Error("bad json"));
        }
      });
    });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const listening = server.address().port;
    const hostOk = [`127.0.0.1:${listening}`, `localhost:${listening}`].includes(String(req.headers.host));
    if (!hostOk) return send(res, 403, { error: "bad host" });

    if (!url.pathname.startsWith("/api/")) {
      const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (!/^[\w.-]+$/.test(name) || !TYPES[path.extname(name)]) return send(res, 404, "not found", "text/plain");
      try {
        return send(res, 200, readFileSync(path.join(publicDir, name), "utf8"), TYPES[path.extname(name)]);
      } catch {
        return send(res, 404, "not found", "text/plain");
      }
    }

    if (!safeEqual(req.headers["x-spectra-token"] ?? "", token)) return send(res, 403, { error: "bad token" });
    const origin = req.headers.origin;
    if (origin && ![`http://127.0.0.1:${listening}`, `http://localhost:${listening}`].includes(origin)) return send(res, 403, { error: "bad origin" });

    try {
      if (req.method === "GET" && url.pathname === "/api/state")
        return send(res, 200, { root, mode: driver.mode, label: driver.label ?? "", running, history: history.slice(-200), prompt: currentPrompt() });

      if (req.method === "GET" && url.pathname === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(": connected\n\n");
        listeners.add(res);
        req.on("close", () => listeners.delete(res));
        return undefined;
      }

      if (req.method === "GET" && url.pathname === "/api/files") return send(res, 200, { files: listFiles(root).filter((file) => !GENERAL_SECRET_PATH.test(file)).slice(0, 2000) });

      if (req.method === "GET" && url.pathname === "/api/file") {
        const at = resolveInside(root, url.searchParams.get("path"), { secretPattern: GENERAL_SECRET_PATH });
        if (!at.ok) return send(res, 400, { error: at.message });
        const stat = statSync(at.path);
        if (!stat.isFile()) return send(res, 400, { error: "not a file" });
        const text = readFileSync(at.path, "utf8");
        return send(res, 200, { path: at.relative, text: text.slice(0, MAX_FILE), truncated: text.length > MAX_FILE });
      }

      if (req.method === "GET" && url.pathname === "/api/diff") {
        let diff = "";
        try {
          diff = execFileSync("git", ["--no-pager", "diff"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 * 1024 * 1024 }).toString("utf8");
        } catch {
          // Not a git repository: an empty diff is the honest answer.
        }
        return send(res, 200, { stat: driver.diffStat(), diff: diff.slice(0, MAX_FILE) });
      }

      if (req.method === "POST") {
        const body = await readBody(req);
        if (url.pathname === "/api/message") {
          const text = String(body.text ?? "").trim();
          if (!text) return send(res, 400, { error: "text is required" });
          if (running) return send(res, 409, { error: "a turn is already running" });
          running = true;
          broadcast({ type: "turn_start" });
          driver
            .send(text, { yolo: Boolean(body.yolo) })
            .then((result) => broadcast({ type: "turn_done", result: { status: result.status, text: result.text, verifyState: result.verifyState, flow: result.flow } }))
            .catch((error) => broadcast({ type: "turn_done", result: { status: "failed", text: String(error?.message ?? error), verifyState: "none" } }))
            .finally(() => {
              running = false;
              broadcast({ type: "mode", mode: driver.mode });
            });
          return send(res, 202, { ok: true });
        }
        if (url.pathname === "/api/stop") {
          driver.stop();
          for (const prompt of [...prompts.values()]) {
            prompt.resolve(prompt.type === "approval" ? false : prompt.type === "plan" ? { decision: "cancel" } : null);
            closePrompt(prompt.id);
          }
          return send(res, 200, { ok: true });
        }
        if (url.pathname === "/api/mode") {
          if (!WEB_MODES.includes(body.mode)) return send(res, 400, { error: `mode must be one of ${WEB_MODES.join(", ")}` });
          driver.setMode(body.mode);
          broadcast({ type: "mode", mode: body.mode });
          return send(res, 200, { ok: true });
        }
        const match = /^\/api\/prompt\/(\d+)$/.exec(url.pathname);
        if (match) {
          const prompt = prompts.get(Number(match[1]));
          if (!prompt) return send(res, 404, { error: "that question is no longer open" });
          if (prompt.type === "question") prompt.resolve(Array.isArray(body.answers) ? body.answers : null);
          else if (prompt.type === "plan") prompt.resolve({ decision: ["approve", "edit", "cancel"].includes(body.decision) ? body.decision : "cancel", feedback: body.feedback });
          else prompt.resolve(body.allow === "always" ? "always" : body.allow === "yes");
          closePrompt(prompt.id);
          return send(res, 200, { ok: true });
        }
      }
      return send(res, 404, { error: "not found" });
    } catch (error) {
      return send(res, 400, { error: String(error?.message ?? error) });
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const actual = server.address().port;
  return {
    port: actual,
    token,
    url: `http://127.0.0.1:${actual}`,
    async close() {
      for (const res of listeners) res.end();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
```

`driver.label` is read by `/api/state`; add `get label() { return model.label ?? ""; }` to the object `createDriver` returns (Task 6 file, one line).

- [ ] **Step 4: Run the server tests**

Run: `node --test apps/web/test/server.test.js`
Expected: PASS (8 tests). If the SSE test hangs, check that `broadcast` writes to `listeners` entries that were registered before `turn_done`, and that `res.write` is not buffered (Node flushes SSE writes immediately when the content type is `text/event-stream`).

- [ ] **Step 5: Write the runner**

`apps/web/run.js`:

```js
import path from "node:path";
import { createDriver, createFileAudit, openStore } from "../../packages/engine/src/index.js";
import { startWebServer } from "./server.js";

/** Start the local web UI for one folder and wait until Ctrl-C. */
export async function runWeb({ root, home, config, createModelImpl, output = process.stdout }) {
  const store = openStore(path.join(home, "sessions.db"));
  const audit = createFileAudit(path.join(home, "audit.log"));
  const model = createModelImpl(config);
  let driver;
  const server = await startWebServer({
    root,
    driverFactory: (front) => {
      driver = createDriver({ root, store, model, front, config, auditFn: audit });
      return driver;
    },
  });
  const url = `${server.url}/?token=${server.token}`;
  output.write(`spectra code web UI for ${path.basename(root)}\n${url}\n(local only; press Ctrl-C to stop)\n`);
  try {
    const { default: open } = await import("node:child_process").then((cp) => ({ default: cp }));
    const opener = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    open.spawn(opener[0], opener[1], { stdio: "ignore", detached: true }).unref();
  } catch {
    // The URL is printed above; opening a browser is a convenience.
  }
  await new Promise((resolve) => process.once("SIGINT", resolve));
  driver?.close();
  await server.close();
  store.close();
  return 0;
}
```

- [ ] **Step 6: Write the page**

`apps/web/public/index.html`:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Spectra Code</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <header>
    <strong>Spectra Code</strong>
    <span id="folder"></span>
    <span class="grow"></span>
    <span id="model"></span>
    <select id="mode" aria-label="Mode">
      <option value="manual">Ask first</option>
      <option value="acceptEdits">Edits allowed</option>
      <option value="plan">Plan only</option>
      <option value="auto">Auto</option>
    </select>
  </header>
  <main>
    <section id="chat">
      <div id="log" role="log" aria-live="polite"></div>
      <div id="prompt" hidden></div>
      <form id="form">
        <textarea id="input" rows="2" placeholder="Describe what you want to build, or what to change…" autofocus></textarea>
        <div class="row">
          <label class="check"><input type="checkbox" id="yolo"> just build it, no questions</label>
          <span class="grow"></span>
          <button type="button" id="stop" hidden>Stop</button>
          <button type="submit" id="send">Send</button>
        </div>
      </form>
    </section>
    <aside>
      <nav>
        <button data-tab="files" class="on">Files</button>
        <button data-tab="diff">Diff</button>
        <button data-tab="preview">Preview</button>
      </nav>
      <div id="files" class="pane"><ul id="tree"></ul><pre id="viewer"></pre></div>
      <div id="diff" class="pane" hidden><pre id="diffText"></pre></div>
      <div id="preview" class="pane" hidden><p class="muted">A live preview of what it builds is coming in the next step. For now, run the project yourself and open it in your browser.</p></div>
    </aside>
  </main>
  <script src="/app.js"></script>
</body>
</html>
```

`apps/web/public/style.css`:

```css
:root {
  --bg: #f7f6f3; --panel: #ffffff; --ink: #1c1b19; --soft: #6b6862; --line: #dedbd4;
  --accent: #2f5fd0; --accent-ink: #ffffff; --warn: #a34a00; --ok: #17724b;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #151514; --panel: #1e1e1c; --ink: #ecebe7; --soft: #a19e96; --line: #333330; --accent: #7da2ff; --accent-ink: #101010; --warn: #ffb36b; --ok: #6fd3a2; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, sans-serif; height: 100vh; display: flex; flex-direction: column; }
header { display: flex; gap: 12px; align-items: center; padding: 10px 16px; border-bottom: 1px solid var(--line); background: var(--panel); }
.grow { flex: 1; }
#folder, #model, .muted { color: var(--soft); font-size: 13px; }
main { flex: 1; display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); min-height: 0; }
#chat { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--line); }
#log { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.msg { white-space: pre-wrap; word-break: break-word; max-width: 80ch; }
.msg.user { align-self: flex-end; background: var(--accent); color: var(--accent-ink); padding: 8px 12px; border-radius: 12px; }
.msg.assistant { background: var(--panel); border: 1px solid var(--line); padding: 8px 12px; border-radius: 12px; }
.msg.tool { color: var(--soft); font: 13px ui-monospace, monospace; }
.msg.note { color: var(--soft); font-size: 13px; }
.msg.verified { color: var(--ok); } .msg.unverified { color: var(--warn); }
#prompt { margin: 0 16px 8px; padding: 12px; background: var(--panel); border: 1px solid var(--accent); border-radius: 10px; }
#prompt h3 { margin: 0 0 8px; font-size: 15px; }
#prompt .opts { display: flex; flex-direction: column; gap: 6px; margin: 8px 0; }
#prompt .meta { color: var(--soft); font-size: 13px; }
form { padding: 12px 16px; border-top: 1px solid var(--line); background: var(--panel); }
textarea, input[type=text] { width: 100%; font: inherit; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 8px; resize: vertical; }
.row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.check { font-size: 13px; color: var(--soft); }
button, select { font: inherit; color: var(--ink); background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 6px 12px; cursor: pointer; }
button.primary, #send { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
button:disabled { opacity: .5; cursor: default; }
aside { display: flex; flex-direction: column; min-height: 0; background: var(--panel); }
nav { display: flex; gap: 4px; padding: 8px; border-bottom: 1px solid var(--line); }
nav button.on { border-color: var(--accent); }
.pane { flex: 1; overflow: auto; padding: 8px 12px; min-height: 0; }
#tree { list-style: none; margin: 0 0 8px; padding: 0; font: 13px ui-monospace, monospace; max-height: 40%; overflow: auto; }
#tree li { cursor: pointer; padding: 1px 4px; border-radius: 4px; } #tree li:hover { background: var(--bg); }
pre { white-space: pre-wrap; word-break: break-word; font: 12px/1.45 ui-monospace, monospace; margin: 0; }
[hidden] { display: none !important; }
@media (max-width: 800px) { main { grid-template-columns: 1fr; } aside { display: none; } }
```

`apps/web/public/app.js` (every piece of model or file text goes in with `textContent`):

```js
const token = new URLSearchParams(location.search).get("token") || "";
const $ = (id) => document.getElementById(id);
const api = (path, options = {}) =>
  fetch(path, { ...options, headers: { "x-spectra-token": token, ...(options.body ? { "content-type": "application/json" } : {}) } });
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body ?? {}) });

const log = $("log");
let streaming = null;

function add(kind, text) {
  const el = document.createElement("div");
  el.className = `msg ${kind}`;
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

function describe(event) {
  if (event.kind === "tool_call") {
    const target = event.args?.path ?? event.args?.command ?? event.args?.pattern ?? "";
    return `· ${event.tool}${target ? " " + target : ""}${event.verdict === "deny" ? "  (blocked)" : ""}`;
  }
  if (event.kind === "tool_result" && event.resultCode && event.resultCode !== "OK") return `  failed: ${event.resultCode}`;
  if (event.kind === "plan_review") return event.verdict === "approve" ? "· plan approved" : event.verdict === "edit" ? "· plan sent back" : "· plan cancelled";
  return null;
}

function button(label, onClick, primary) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (primary) b.className = "primary";
  b.addEventListener("click", onClick);
  return b;
}

function showPrompt(prompt) {
  const box = $("prompt");
  box.replaceChildren();
  box.hidden = false;
  const title = document.createElement("h3");
  box.appendChild(title);
  const finish = (body) => { post(`/api/prompt/${prompt.id}`, body); };

  if (prompt.type === "approval") {
    title.textContent = "Allow this?";
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = `${prompt.tool} ${prompt.args?.path ?? prompt.args?.command ?? ""}`;
    const row = document.createElement("div");
    row.className = "row";
    row.append(button("Allow", () => finish({ allow: "yes" }), true), button("Always this session", () => finish({ allow: "always" })), button("Deny", () => finish({ allow: "no" })));
    box.append(meta, row);
  } else if (prompt.type === "plan") {
    title.textContent = "Plan";
    const body = document.createElement("div");
    body.className = "msg";
    const p = prompt.plan;
    body.textContent = [p.summary, `Stack: ${p.stack}`, p.files.length ? `Files: ${p.files.join(", ")}` : "", p.commands.length ? `Commands: ${p.commands.join("; ")}` : "", `Done means: ${p.done}`].filter(Boolean).join("\n");
    const feedback = document.createElement("input");
    feedback.type = "text";
    feedback.placeholder = "What should change? (for Edit)";
    const row = document.createElement("div");
    row.className = "row";
    row.append(
      button("Approve", () => finish({ decision: "approve" }), true),
      button("Edit", () => finish({ decision: "edit", feedback: feedback.value })),
      button("Cancel", () => finish({ decision: "cancel" })),
    );
    box.append(body, feedback, row);
  } else if (prompt.type === "question") {
    title.textContent = "A few questions";
    const answers = prompt.questions.map((q) => ({ question: q.question, answer: "" }));
    prompt.questions.forEach((q, i) => {
      const label = document.createElement("div");
      label.textContent = q.question;
      const opts = document.createElement("div");
      opts.className = "opts";
      const other = document.createElement("input");
      other.type = "text";
      other.placeholder = "or type your own answer";
      other.addEventListener("input", () => { answers[i].answer = other.value; });
      q.options.forEach((o) => opts.appendChild(button(o.description ? `${o.label} — ${o.description}` : o.label, () => { answers[i].answer = o.label; other.value = o.label; })));
      box.append(label, opts, other);
    });
    box.appendChild(button("Send answers", () => finish({ answers: answers.map((a) => ({ ...a, answer: a.answer || "no preference" })) }), true));
  }
  $("input").disabled = true;
}

function hidePrompt() {
  $("prompt").hidden = true;
  $("input").disabled = false;
}

async function refreshSide() {
  const files = await (await api("/api/files")).json();
  const tree = $("tree");
  tree.replaceChildren();
  for (const file of files.files) {
    const li = document.createElement("li");
    li.textContent = file;
    li.addEventListener("click", async () => {
      const r = await api(`/api/file?path=${encodeURIComponent(file)}`);
      $("viewer").textContent = r.ok ? (await r.json()).text : "That file cannot be shown.";
    });
    tree.appendChild(li);
  }
  const diff = await (await api("/api/diff")).json();
  $("diffText").textContent = [diff.stat, diff.diff].filter(Boolean).join("\n\n") || "No changes yet (or this folder is not a git repository).";
}

function setRunning(on) {
  $("send").disabled = on;
  $("stop").hidden = !on;
}

function listen() {
  const source = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  source.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.type === "event") {
      const line = describe(data.event);
      if (line) add("tool", line);
    } else if (data.type === "text") {
      if (!streaming) streaming = add("assistant", "");
      streaming.textContent += data.delta;
      log.scrollTop = log.scrollHeight;
    } else if (data.type === "prompt") showPrompt(data.prompt);
    else if (data.type === "prompt_closed") hidePrompt();
    else if (data.type === "turn_start") setRunning(true);
    else if (data.type === "turn_done") {
      if (!streaming && data.result.text) add("assistant", data.result.text);
      streaming = null;
      const v = data.result.verifyState;
      add(`note ${v === "verified" ? "verified" : v === "unverified" ? "unverified" : ""}`, `${data.result.status}${v === "verified" ? " · verified" : v === "unverified" ? " · unverified: no passing check after the last change" : ""}`);
      setRunning(false);
      refreshSide();
    } else if (data.type === "mode") $("mode").value = data.mode;
  };
}

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("input").value.trim();
  if (!text) return;
  add("user", text);
  $("input").value = "";
  const response = await post("/api/message", { text, yolo: $("yolo").checked });
  if (!response.ok) add("note", (await response.json()).error || "That did not start.");
});
$("input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); $("form").requestSubmit(); }
});
$("stop").addEventListener("click", () => post("/api/stop"));
$("mode").addEventListener("change", (event) => post("/api/mode", { mode: event.target.value }));
document.querySelectorAll("nav button").forEach((b) =>
  b.addEventListener("click", () => {
    document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x === b));
    for (const id of ["files", "diff", "preview"]) $(id).hidden = id !== b.dataset.tab;
  }),
);

(async () => {
  const state = await (await api("/api/state")).json();
  $("folder").textContent = state.root;
  $("model").textContent = state.label;
  $("mode").value = state.mode;
  if (state.prompt) showPrompt(state.prompt);
  setRunning(state.running);
  listen();
  refreshSide();
})();
```

The SSE `EventSource` cannot set headers, so it passes the token in the query string. Add this to `startWebServer`'s `/api/` token check in `server.js`: accept either the header or `url.searchParams.get("token")` for `GET /api/events` only:

```js
    const supplied = req.headers["x-spectra-token"] ?? (req.method === "GET" && url.pathname === "/api/events" ? url.searchParams.get("token") : "") ?? "";
    if (!safeEqual(supplied, token)) return send(res, 403, { error: "bad token" });
```

replacing the existing `if (!safeEqual(req.headers["x-spectra-token"] ?? "", token)) ...` line. The tests send the header on every call, so they still pass.

- [ ] **Step 7: Run the tests, then look at it**

Run: `node --test apps/web/test/ apps/cli/test/ packages/engine/test/`
Expected: PASS.

Run: `SPECTRA_CODE_PROVIDER=ollama SPECTRA_CODE_MODEL=anything node bin/spectra-code.js --ui` from an empty temp folder.
Expected: prints a `http://127.0.0.1:<port>/?token=…` URL and opens it. The page shows the chat, the Files/Diff/Preview tabs and the mode picker. Sending a message with no Ollama running should end with a red-free "failed" note that names the problem (cannot reach the provider), not a blank screen. Stop with Ctrl-C.

- [ ] **Step 8: Commit**

```bash
git add apps packages/engine/src/driver.js
git commit -m "feat(web): a local web window for the same engine

Served on 127.0.0.1 only with a per-run token, a Host and Origin check, and file reads confined to the folder. Chat with question, plan and approval cards, a Files/Diff side panel, mode picker and stop. Model text is inserted as text, never HTML. A Preview tab is a placeholder until the next sub-project.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Streaming the model's words

**Files:**
- Modify: `apps/cli/main.js` (restore the streaming branch noted in Task 7)
- Test: `packages/engine/test/stream.test.js`

**Interfaces:**
- Consumes: Task 3 adapters already accept `onText` (written in Task 3, untested until now); Task 4 loop already forwards `onText`; Task 7/8 fronts already define `onText`.
- Produces: tested streaming for both adapters; the CLI prints text as it arrives.

- [ ] **Step 1: Write the failing stream tests**

`packages/engine/test/stream.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { createOpenAiCompatibleModel } from "../src/model/openaiCompatible.js";
import { createAnthropicModel } from "../src/model/anthropic.js";

const sse = (...payloads) => new Response(payloads.map((p) => `data: ${typeof p === "string" ? p : JSON.stringify(p)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

test("openai-compatible streaming: text arrives in pieces and tool-call fragments are stitched", async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(JSON.parse(init.body).stream, true);
    return sse(
      { choices: [{ delta: { content: "Hel" } }] },
      { choices: [{ delta: { content: "lo" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "read_", arguments: '{"pa' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "file", arguments: 'th":"a"}' } }] } }] },
      { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } },
      "[DONE]",
    );
  };
  const model = createOpenAiCompatibleModel({ apiKey: "k", baseUrl: "https://x.test/v1", model: "m", fetchImpl, sleep: async () => {} });
  const seen = [];
  const reply = await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], onText: (d) => seen.push(d) });
  assert.deepEqual(seen, ["Hel", "lo"]);
  assert.equal(reply.text, "Hello");
  assert.deepEqual(reply.toolCalls, [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a"}' } }]);
  assert.deepEqual(reply.usage, { prompt_tokens: 7, completion_tokens: 3 });
});

test("openai-compatible streaming: a line split across chunks and a junk line are handled", async () => {
  const body = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"a'));
      controller.enqueue(enc.encode('b"}}]}\n\n: keep-alive\n\ndata: not json\n\ndata: [DONE]\n\n'));
      controller.close();
    },
  });
  const model = createOpenAiCompatibleModel({ apiKey: "", baseUrl: "http://x/v1", model: "m", fetchImpl: async () => new Response(body, { status: 200 }), sleep: async () => {} });
  const seen = [];
  const reply = await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], onText: (d) => seen.push(d) });
  assert.equal(reply.text, "ab");
  assert.deepEqual(seen, ["ab"]);
});

test("anthropic streaming: text deltas go to onText and the final message becomes the reply", async () => {
  const handlers = {};
  const client = {
    messages: {
      stream() {
        const stream = {
          on(name, fn) { handlers[name] = fn; return stream; },
          async finalMessage() {
            handlers.text?.("Hi ", "Hi ");
            handlers.text?.("there", "Hi there");
            return { content: [{ type: "text", text: "Hi there" }, { type: "tool_use", id: "t", name: "glob", input: { pattern: "*" } }], usage: { input_tokens: 2, output_tokens: 3 } };
          },
        };
        return stream;
      },
    },
  };
  const model = createAnthropicModel({ client, model: "m" });
  const seen = [];
  const reply = await model.generate({ system: "s", messages: [{ role: "user", content: "x" }], onText: (d) => seen.push(d) });
  assert.deepEqual(seen, ["Hi ", "there"]);
  assert.equal(reply.text, "Hi there");
  assert.equal(reply.toolCalls[0].name, "glob");
});
```

- [ ] **Step 2: Run them**

Run: `node --test packages/engine/test/stream.test.js`
Expected: PASS if Task 3's adapters were written as specified; if a case fails the failure names the exact behaviour (split line, fragment stitching, final message) to fix in the adapter. Do not weaken a test to make it pass.

- [ ] **Step 3: Restore the streaming branch in the CLI**

In `apps/cli/main.js`, in the `turn` function, replace

```js
      say(result.text);
```

with

```js
      // The text was already printed as it streamed; a failed turn never streamed, so say it now.
      if (result.status === "failed" || result.status === "cancelled" || !streamedAny) say(result.text);
      else output.write("\n");
```

and add `let streamedAny = false;` next to `let running = false;`, set `streamedAny = false;` at the top of `turn`, and wrap the front's `onText` so it records output:

```js
  const baseFront = terminal.front();
  const front = { ...baseFront, onText: (delta) => { streamedAny = true; baseFront.onText(delta); } };
```

(replacing `const front = terminal.front();`; declare `let streamedAny = false;` above it).

- [ ] **Step 4: Run all new tests, and a quick live look**

Run: `node --test packages/engine/test/ apps/`
Expected: PASS.

Run (needs a real key or a local Ollama): `node bin/spectra-code.js --print "say hello in five words"`
Expected: the words appear progressively, then the status line. If you have no model available, say so in the task report; the stream tests above are the evidence.

- [ ] **Step 5: Commit**

```bash
git add packages/engine apps/cli
git commit -m "feat(engine): stream the model's words to the terminal and the web UI

Both adapters stream text as it arrives and stitch tool-call fragments; tests cover split chunks, junk lines and the Anthropic final message. The CLI prints deltas and only repeats the text when nothing streamed.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Docs, safety checks and the live test

**Files:**
- Create: `docs/SPECTRA_CODE.md`, `packages/engine/test/secrets.test.js`
- Modify: `README.md` (one short section pointing at the doc), `package.json` (a `spectra-code` script is not needed; `bin` already points at `bin/spectra-code.js`)
- Test: `packages/engine/test/secrets.test.js`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the failing secrets test**

`packages/engine/test/secrets.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createFileAudit } from "../src/audit.js";
import { createDriver } from "../src/driver.js";
import { createOpenAiCompatibleModel } from "../src/model/openaiCompatible.js";

const KEY = "sk-live-SUPERSECRET-0123456789";

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
}

test("the key is in neither the project folder, the store, the audit file nor an error", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "engine-secret-home-"));
  const project = mkdtempSync(path.join(os.tmpdir(), "engine-secret-proj-"));
  const store = openStore(path.join(home, "sessions.db"));
  try {
    // A provider that rejects the key and echoes it back, the worst case for a leak.
    const fetchImpl = async () => new Response(JSON.stringify({ error: { message: `bad key ${KEY}` } }), { status: 401, headers: { "content-type": "application/json" } });
    const model = createOpenAiCompatibleModel({ apiKey: KEY, baseUrl: "https://llm.test/v1", model: "m", fetchImpl, sleep: async () => {} });
    const front = { approve: async () => true, ask: async () => [], reviewPlan: async () => ({ decision: "approve" }) };
    const driver = createDriver({ root: project, store, model, front, config: {}, auditFn: createFileAudit(path.join(home, "audit.log")) });
    const result = await driver.send("build me a small tool");
    assert.equal(result.status, "failed");
    assert.ok(!result.text.includes(KEY), "the error text must not carry the key");
    store.close();
    for (const file of [...walk(home), ...walk(project)]) {
      assert.ok(!readFileSync(file).includes(KEY), `${file} contains the key`);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  }
});

test("the engine cannot write into .git, node_modules or the repo's own rules, even in acceptEdits", async () => {
  const project = mkdtempSync(path.join(os.tmpdir(), "engine-guard-"));
  const home = mkdtempSync(path.join(os.tmpdir(), "engine-guard-home-"));
  const store = openStore(path.join(home, "s.db"));
  try {
    const calls = ["node_modules/x/index.js", ".git/hooks/pre-commit", ".spectra/code.json", ".env"].map((p, i) => ({ id: `c${i}`, name: "write_file", args: { path: p, content: "x" } }));
    const replies = [{ text: "", toolCalls: calls }, { text: "done", toolCalls: [] }];
    const model = { generate: async () => replies.shift() };
    const front = { approve: async () => true };
    const driver = createDriver({ root: project, store, model, front, config: {} });
    driver.setMode("acceptEdits");
    await driver.send("write them");
    const results = driver.sessions.events(driver.session.id).filter((e) => e.kind === "tool_result").map((e) => e.result_code);
    assert.deepEqual(results, ["NOT_WRITABLE", "NOT_WRITABLE", "NOT_WRITABLE", "SECRET_PATH"]);
  } finally {
    store.close();
    rmSync(project, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it**

Run: `node --test packages/engine/test/secrets.test.js`
Expected: PASS. If the second test shows different codes (for example `OUTSIDE_REPO` or `NOT_A_FILE`), the loop is still doing the right thing; adjust the expected codes to what the tools return only after reading `tools.js` and confirming each path was refused for a safety reason. If any write succeeded, that is a real bug: stop and report it.

- [ ] **Step 3: Write the user doc**

`docs/SPECTRA_CODE.md` must contain, in this order (write it in plain language, no marketing claims, and do not promise that anything it builds works):

1. **What it is:** a chat-driven coding assistant that runs on your computer with your own model key; you describe something, it asks a few questions, shows a plan, and builds it after you approve. It can make mistakes.
2. **Start it:** `node bin/spectra-code.js` in an empty folder (or `spectra-code` if linked with `npm link`); first run asks for a provider, model and key; `--ui` opens the browser window; `--print "task"` runs one task; `--resume <id>`; `--mode`; `--yolo` (no questions).
3. **Providers:** Anthropic, any OpenAI-compatible server (OpenRouter, LM Studio, and so on, needs a base URL), Ollama (local, no key). Env vars that override the file.
4. **The flow:** new project in an empty folder -> questions -> plan -> approve -> build -> check; "verified" means a build or test command passed after the last change; "unverified" means it did not. Small edits in an existing repo skip the questions.
5. **Modes and approvals:** manual, acceptEdits, plan, auto; `y / N / a` prompts; what is always refused (writes to `.git`, `node_modules`, `.spectra`, `.env` files and SSH keys; the shell's own deny list).
6. **Where things are stored:** `~/.spectra-code/config.json` (your key; private on Mac/Linux, relies on your user profile on Windows), `sessions.db`, `audit.log`; nothing in your project folder except what it builds.
7. **Limits, stated plainly:** no live preview yet (sub-project 2); the cost cap does not apply to your own key, the step and time caps do; `/undo` needs a git repo with a commit; language servers, hooks and MCP are off; it can make mistakes, so read the diff.
8. **Connection to the Spectra server:** the server-bound harness is still `--legacy` / `--server`; the standalone tool does not talk to it.

In `README.md` add a short "Spectra Code" section (3 to 5 lines) that links to `docs/SPECTRA_CODE.md`.

- [ ] **Step 4: Run everything**

Run: `node --test packages/engine/test/ apps/ tests/engineSchemaDrift.test.js`
Expected: PASS.

Run: `node --test tests/code*.test.js tests/shell*.test.js tests/apiCode.test.js 2>&1 | tail -12`
Expected: same pass count as Task 1 Step 1.

Run: `node --test 2>&1 | tail -25` (the whole suite takes a long time; run it in the background and read the summary).
Expected: no new failures compared with `git stash`-ed main. If a failure is in a file you did not touch and also fails on main, report it as pre-existing and do not fix it here.

- [ ] **Step 5: The live test with the owner's real key (manual, the owner runs it)**

Ask the owner to run, in a new empty folder with their real key configured:

1. `node "<repo>/bin/spectra-code.js"` and type `build me a habit tracker`. Check: it asks questions, shows a plan, writes nothing before you approve, then builds, then runs a build or test command and says verified or unverified honestly.
2. Repeat with `node "<repo>/bin/spectra-code.js" --ui` in a second empty folder. Check: the same, in the browser; approve a command with "Always this session" and see that the second identical command does not ask again.
3. Try `Ctrl-C` mid-turn (it should stop after the current step) and `/undo` in a git repo with one commit.

Write down what happened, including anything that failed or only half worked, in the task report. Do not describe it as working unless the owner saw it work.

- [ ] **Step 6: Commit**

```bash
git add docs README.md packages/engine/test
git commit -m "docs(code): how to run Spectra Code, what it will and will not do, plus secret-handling tests

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Self-review

**Spec coverage**

| Spec requirement | Task |
| --- | --- |
| Engine package with no Spectra imports, enforced by a test | 1 |
| Seams: store, audit, model, shell | 1 (audit, shell moved), 2 (store, audit), 3 (model) |
| Standalone SQLite store in `~/.spectra-code/`, same schema as the server | 2 |
| Server keeps working untouched; server imports the engine later | 1 (shims, baseline, same pass count at every task) |
| Hooks, MCP, repo overrides stay off | Global Constraints; the driver never passes `hooks` or `mcp` |
| BYO key: Anthropic, OpenAI-compatible, Ollama; first-run setup; keys never in logs | 3, 7 (wizard), 10 (secrets test) |
| `ask_user` with pause/resume, re-ask on `--resume` | 4, 6 (`pending()`), 7 (re-ask in `main.js`) |
| Interview only for build-from-scratch; skip with `--yolo` or "just build it"; edits skip it | 5, 6 |
| `submit_plan`, Approve / Edit / Cancel, writes blocked until approved, then `acceptEdits` | 4, 6 (e2e proves a write before approval is refused) |
| Starter hints per stack (Vite + React first) | Not a file: the build guide names Vite + React as the default in `YOLO_GUIDE`; stack-specific hints belong to sub-project 2 (the preview). Recorded as a deliberate narrowing of the spec's "starter-hints file". |
| "Done, unverified" rule | Loop (unchanged), e2e second test, CLI and web wording |
| CLI: streaming, compact tool lines, status line, slash commands, inline approvals with Always, Ctrl-C | 7, 9 |
| `--ui` web UI on 127.0.0.1 with a token, chat/Files/Diff/Preview placeholder, two windows on one session | 8 |
| Tests: moved harness tests, new ones, scripted fake model e2e, import-boundary, key never leaks | 1, 4, 6, 10 |
| One manual live test with the real key | 10 Step 5 |
| Open items: workspaces vs folders, OpenAI-compat quirks, SSE vs WebSocket | Decisions section (folders, SSE); compat quirks handled by passing tool calls through untouched and tests for fragments and retries |

**Deviations from the spec, all stated above:** numbered choices instead of arrow keys; streaming added as its own task; the starter-hints file is deferred to the preview sub-project; `bin/spectra-code.js` becomes a dispatcher.

**Type consistency checked:** `front` has the same five members everywhere (`approve`, `ask`, `reviewPlan`, `onText`, `onEvent`); `driver.send` returns `{ status, text, verifyState, flow }` in Tasks 6, 7 and 8; the loop's `reviewPlan` returns `{ decision, feedback? }` in Tasks 4, 6, 7 and 8; prompts in the web UI use `question | plan | approval`, matching the three front methods; `GENERAL_SECRET_PATH` is exported in Task 1 and used in Tasks 6 and 8; `createModel` returns `{ label, generate }` and `main.js` reads `.label` live.

**Known risks the implementer should watch**
- Task 1 is the riskiest: a moved file that quietly depended on its old location (a test reading a sibling file by path, a `import.meta.url` lookup). The same-pass-count check after every task is the guard.
- Windows: the shell tool shells out through bash; the e2e test in Task 6 is where that shows up. Report it rather than working around it.
- The shell classifier (`classify` in `shell.js`) has its own list of secret-looking words; a build command that mentions one may be refused. The live test in Task 10 is where this would surface.

## Corrections found while executing (2026-12-13)

The plan above was written before any code ran. These things in it were wrong, and the code reflects the fixes:

- **Test commands:** `node --test packages/engine/test/` does not work on Node 24 (a directory is treated as a file). Use a glob: `node --test "packages/engine/test/*.test.js"`.
- **`.gitignore` hid every new test.** The repo has a bare `test/` rule, so `packages/engine/test`, `apps/cli/test` and `apps/web/test` were never committed until `.gitignore` re-included them (`!/packages/engine/test/`, `!/apps/*/test/`). Anyone adding a test folder here must check `git status` shows it.
- **Test helpers must snapshot messages.** The loop passes its live `conversation` array to the model, so a fake provider has to copy `request.messages` when called, or later assertions see a grown array.
- **A write with no check is nudged once.** A test that lets a write succeed and then ends the turn must script one more reply for the "run your checks" nudge.
- **Store files must not live in the project folder** in tests: they make an empty folder look used and change how a request is classified.
- **`wantsDefaults`** now matches "just build a todo app" (`just (build|make|create) (it|this|me|a|an|the)`), not only "just build it".
- **Terminal input** goes through a line queue instead of `rl.question`, which drops piped lines and anything typed while a turn runs. Boolean flags (`--ui`, `--yolo`) have their own parser so they cannot swallow the folder argument.
- **Streaming text** is deduplicated in the CLI from Task 7 on (the loop already streams through `onText`), so Task 9 became tests only.
- **`SPECTRA_CODE_NO_BROWSER=1`** stops `--ui` opening a browser.
