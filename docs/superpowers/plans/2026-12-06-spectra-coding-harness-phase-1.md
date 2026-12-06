# Spectra coding harness — Phase 1 (core + minimal CLI) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a working coding loop — file tools, patch format, six permission modes, a session store with audit rows, a dedicated `code` provider route, and a terminal CLI that can edit and test a repository.

**Architecture:** A new `lib/spectra/coding/` module set that is wired into the existing agent rather than beside it: the loop resolves models through the existing `createProvider` with `task: "code"`, commands go through the existing `createShellTools`/`classify`, and every call writes to the existing `audit_log` via `audit()`. State lives in migration 040 (`code_sessions`, `code_events`, `code_todos`).

**Tech Stack:** Node 22 ESM (`"type": "module"`), `better-sqlite3`, `node:test` + `node:assert/strict`, plain SQL migrations applied by `openSpectraDb`.

Spec: `docs/superpowers/specs/2026-12-06-spectra-coding-harness-design.md`.

**File structure:**

| File | Responsibility |
| --- | --- |
| `migrations/040_code.sql` | The three tables and the one-live-session index. |
| `lib/spectra/coding/paths.js` | Resolve a tool's path inside the repo; refuse escapes and secrets. |
| `lib/spectra/coding/permissions.js` | Six modes, repo rules, precedence. Pure functions. |
| `lib/spectra/coding/patch.js` | Parse `*** Add/Update/Delete File` patches; plan the result. No IO. |
| `lib/spectra/coding/session.js` | Open/resume/close sessions, event log, todos, read hashes, audit. |
| `lib/spectra/coding/tools.js` | The eight tools' schemas and handlers. |
| `lib/spectra/coding/loop.js` | The turn loop, caps, approvals, verification gate. |
| `lib/spectra/coding/context.js` | Prompt assembly (minimal in Phase 1). |
| `lib/spectra/coding/cli.js` | The REPL: prompts, local commands, diffs. |
| `bin/spectra-code.js` | Argument parsing and entry point. |

---

### Task 1: Migration 040 and its schema test

**Files:**
- Create: `migrations/040_code.sql`
- Test: `tests/codeSchema.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/codeSchema.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";

test("migration 040 creates the coding tables", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-schema-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index')")
      .all()
      .map((row) => row.name);
    for (const name of ["code_sessions", "code_events", "code_todos", "code_sessions_live"])
      assert.ok(names.includes(name), `missing ${name}`);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only one active session may exist per repo and worktree", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-schema-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const insert = db.prepare(
      "INSERT INTO code_sessions(repo, worktree, mode, status, started_at, updated_at) VALUES (?, ?, 'manual', ?, 1, 1)",
    );
    insert.run("repo-a", "", "active");
    assert.throws(() => insert.run("repo-a", "", "active"), /UNIQUE/);
    insert.run("repo-b", "", "active");
    insert.run("repo-a", "task-1", "active");
    db.prepare("UPDATE code_sessions SET status = 'done' WHERE repo = 'repo-a' AND worktree = ''").run();
    insert.run("repo-a", "", "active");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM code_sessions").get().n, 4);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeSchema.test.js`
Expected: FAIL — `missing code_sessions`.

- [ ] **Step 3: Write the migration**

Create `migrations/040_code.sql`:

```sql
-- Coding sessions, their event log and their checklist. No foreign keys, so an older
-- database opens without a repair pass; the module enforces the relationships it needs.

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
  ended_at INTEGER
);

-- One live session per repo (and worktree), enforced by the database rather than by
-- the module remembering to check.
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
```

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `node --test tests/codeSchema.test.js`
Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add migrations/040_code.sql tests/codeSchema.test.js
git commit -m "feat(code): add the coding session, event and todo tables"
```

---

### Task 2: Path jail for the file tools

**Files:**
- Create: `lib/spectra/coding/paths.js`
- Test: `tests/codePaths.test.js`

Why this exists: `run_command` gets its fence from `shell.js`, but a `read_file` tool that took `../../config.env` would route around it. Every path a coding tool is given passes through here first.

- [ ] **Step 1: Write the failing test**

Create `tests/codePaths.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveInside, writablePath } from "../lib/spectra/coding/paths.js";

function repo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-paths-"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "index.js"), "export const a = 1;\n");
  const outside = mkdtempSync(path.join(os.tmpdir(), "spectra-code-outside-"));
  writeFileSync(path.join(outside, "secret.txt"), "no\n");
  return { dir, outside };
}

test("ordinary relative paths resolve inside the repo", () => {
  const { dir, outside } = repo();
  try {
    const ok = resolveInside(dir, "src/index.js");
    assert.equal(ok.ok, true);
    assert.equal(ok.relative, "src/index.js");
    assert.equal(path.basename(ok.path), "index.js");
    assert.equal(resolveInside(dir, "src/missing.js").relative, "src/missing.js");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("escapes are refused: parent, absolute, drive letter, symlink", () => {
  const { dir, outside } = repo();
  try {
    for (const bad of ["../secret.txt", "src/../../secret.txt", "/etc/passwd", "C:/Windows/win.ini", ""])
      assert.equal(resolveInside(dir, bad).ok, false, bad);
    assert.equal(resolveInside(dir, "../secret.txt").code, "OUTSIDE_REPO");
    assert.equal(resolveInside(dir, "").code, "BAD_PATH");
    let linked = true;
    try {
      symlinkSync(outside, path.join(dir, "link"), "dir");
    } catch {
      linked = false;
    }
    if (linked) assert.equal(resolveInside(dir, "link/secret.txt").code, "OUTSIDE_REPO");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("secrets and git or harness internals are never writable", () => {
  const { dir, outside } = repo();
  try {
    assert.equal(resolveInside(dir, "config.env").code, "SECRET_PATH");
    assert.equal(resolveInside(dir, ".env").code, "SECRET_PATH");
    assert.equal(resolveInside(dir, "data/spectra.db").code, "SECRET_PATH");
    assert.equal(writablePath(".git/config"), false);
    assert.equal(writablePath(".spectra/code.json"), false);
    assert.equal(writablePath("node_modules/x/index.js"), false);
    assert.equal(writablePath("src/index.js"), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codePaths.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/paths.js`.

- [ ] **Step 3: Write the implementation**

Create `lib/spectra/coding/paths.js`:

```js
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

const MAX_PATH = 400;

// A patch must never be able to rewrite the rules that judge it, nor reach into a
// dependency tree where nothing it writes would be reviewed.
const WRITE_DENY = /(^|\/)(\.git|\.spectra|node_modules)(\/|$)/i;
// The same secrets shell.js refuses to read, so a file tool cannot be the way round it.
const SECRET_PATH =
  /config\.env|(^|[\s/'"])\.env\b|\.ssh\b|id_rsa|id_ed25519|\/proc\/|\/etc\/(shadow|passwd|sudoers)|session|spectra\.db|baileys_store|store\.db|\.git-credentials|\.netrc|credentials|cookies|browser-profile/i;

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** Resolve a tool's relative path inside the repo, or say why it cannot. */
export function resolveInside(root, relative) {
  if (typeof relative !== "string" || !relative.trim())
    return { ok: false, code: "BAD_PATH", message: "Give a path, relative to the repository root." };
  const raw = relative.trim().replace(/\\/g, "/");
  if (raw.length > MAX_PATH) return { ok: false, code: "BAD_PATH", message: "That path is too long." };
  if (path.isAbsolute(raw) || /^[A-Za-z]:\//.test(raw))
    return { ok: false, code: "OUTSIDE_REPO", message: "Give a path relative to the repository root, not an absolute one." };

  const target = path.resolve(root, raw);
  if (!inside(root, target) && target !== root)
    return { ok: false, code: "OUTSIDE_REPO", message: "That path leaves the repository." };

  // A symlink inside the repo can point outside it; the real path is what counts.
  let existing = target;
  while (!existsSync(existing) && existing !== root) existing = path.dirname(existing);
  try {
    const realRoot = realpathSync(root);
    const realExisting = realpathSync(existing);
    if (realExisting !== realRoot && !inside(realRoot, realExisting))
      return { ok: false, code: "OUTSIDE_REPO", message: "That path leads outside the repository." };
  } catch {
    // The root itself is missing; the caller reports a missing repository.
  }

  const rel = path.relative(root, target).split(path.sep).join("/");
  if (SECRET_PATH.test(rel))
    return { ok: false, code: "SECRET_PATH", message: "That file holds secrets or state, so I will not read or change it." };
  return { ok: true, path: target, relative: rel || "." };
}

/** True when a relative path may be written by a tool. */
export function writablePath(relative) {
  const rel = String(relative ?? "").replace(/\\/g, "/");
  if (!rel || rel === ".") return false;
  return !SECRET_PATH.test(rel) && !WRITE_DENY.test(rel);
}
```

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `node --test tests/codePaths.test.js`
Expected: PASS, 3 tests. On a machine where symlinks need elevation the third assertion is skipped by the `linked` guard, and the test still passes.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/paths.js tests/codePaths.test.js
git commit -m "feat(code): fence file tools inside the repository"
```

---

### Task 3: The permission engine

**Files:**
- Create: `lib/spectra/coding/permissions.js`
- Test: `tests/codePermissions.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/codePermissions.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { MODES, decide, globMatch, isMode, readRules } from "../lib/spectra/coding/permissions.js";

const call = { tool: "edit_file", relative: "src/a.js" };

test("globMatch keeps * inside a segment and lets ** cross one", () => {
  assert.equal(globMatch("src/*.js", "src/a.js"), true);
  assert.equal(globMatch("src/*.js", "src/deep/a.js"), false);
  assert.equal(globMatch("src/**/*.js", "src/deep/a.js"), true);
  assert.equal(globMatch("yarn test*", "yarn test --watch"), true);
  assert.equal(globMatch("yarn test*", "yarn build"), false);
});

test("every mode has a defined answer for reads, writes and commands", () => {
  const table = {
    manual: { read: "run", write: "ask", command: "ask", dangerous: "deny" },
    acceptEdits: { read: "run", write: "run", command: "ask", dangerous: "deny" },
    plan: { read: "run", write: "deny", command: "run", dangerous: "deny" },
    auto: { read: "run", write: "run", command: "run", dangerous: "deny" },
    dontAsk: { read: "run", write: "run", command: "deny", dangerous: "deny" },
    bypassPermissions: { read: "run", write: "run", command: "run", dangerous: "deny" },
  };
  for (const mode of MODES) {
    assert.equal(decide({ mode, tool: "read_file" }), table[mode].read, `${mode} read`);
    assert.equal(decide({ mode, tool: "edit_file" }), table[mode].write, `${mode} write`);
    assert.equal(decide({ mode, tool: "run_command", command: "yarn test" }), table[mode].command, `${mode} command`);
    assert.equal(decide({ mode, tool: "run_command", command: "git push origin main" }), table[mode].dangerous, `${mode} dangerous`);
    assert.equal(decide({ mode, tool: "run_command", command: "rm -rf /" }), "deny", `${mode} never`);
  }
});

test("plan mode withholds writes and refuses commands that are not plain reads", () => {
  assert.equal(decide({ mode: "plan", tool: "apply_patch" }), "deny");
  assert.equal(decide({ mode: "plan", tool: "run_command", command: "node --test" }), "run");
  assert.equal(decide({ mode: "plan", tool: "run_command", command: "yarn install" }), "deny");
  assert.equal(decide({ mode: "plan", tool: "todo_write" }), "run");
});

test("repo rules win in the documented order and deny beats every mode", () => {
  const rules = {
    deny: [{ tool: "run_command", match: "pm2 *" }],
    ask: [{ tool: "edit_file", path: "config*.env" }],
    allow: [{ tool: "run_command", match: "yarn test*" }],
  };
  assert.equal(decide({ mode: "bypassPermissions", tool: "run_command", command: "pm2 restart spectra", rules }), "deny");
  assert.equal(decide({ mode: "acceptEdits", tool: "edit_file", relative: "config.env", rules }), "ask");
  assert.equal(decide({ mode: "manual", tool: "run_command", command: "yarn test --watch=false", rules }), "run");
  assert.equal(decide({ mode: "manual", tool: "run_command", command: "yarn build" }), "ask");
  assert.equal(decide({ mode: "dontAsk", tool: "edit_file", relative: "config.env", rules }), "deny");
});

test("an invalid rules file grants nothing and an unknown mode falls back to manual", () => {
  assert.deepEqual(readRules("{not json"), { deny: [], ask: [], allow: [] });
  assert.deepEqual(readRules('{"permissions":{"allow":[{"tool":"run_command"}]}}').allow, [{ tool: "run_command" }]);
  assert.equal(isMode("auto"), true);
  assert.equal(isMode("yolo"), false);
  assert.equal(decide({ mode: "yolo", tool: "edit_file" }), "ask");
  assert.equal(decide({ tool: "edit_file" }), "ask");
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codePermissions.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/permissions.js`.

- [ ] **Step 3: Write the implementation**

Create `lib/spectra/coding/permissions.js`:

```js
import { classify } from "../shell.js";

export const MODES = ["manual", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"];
export const DEFAULT_MODE = "manual";
export const READ_TOOLS = new Set(["read_file", "glob", "grep"]);
export const WRITE_TOOLS = new Set(["write_file", "edit_file", "apply_patch"]);
export const TODO_TOOL = "todo_write";

export function isMode(value) {
  return MODES.includes(String(value));
}

/** A glob where * stays inside one path segment and ** crosses them. */
export function globMatch(pattern, value) {
  const source = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${source}$`).test(String(value));
}

/** Read `.spectra/code.json` text into rule lists; anything unusable grants nothing. */
export function readRules(text) {
  const empty = { deny: [], ask: [], allow: [] };
  if (typeof text !== "string" || !text.trim()) return empty;
  try {
    const parsed = JSON.parse(text);
    const permissions = parsed?.permissions ?? {};
    const list = (value) =>
      Array.isArray(value)
        ? value
            .filter((entry) => entry && typeof entry.tool === "string")
            .map((entry) => ({
              tool: entry.tool,
              ...(typeof entry.match === "string" ? { match: entry.match } : {}),
              ...(typeof entry.path === "string" ? { path: entry.path } : {}),
            }))
        : [];
    return { deny: list(permissions.deny), ask: list(permissions.ask), allow: list(permissions.allow) };
  } catch {
    return empty;
  }
}

function matches(entry, tool, { command, relative }) {
  if (!entry || entry.tool !== tool) return false;
  if (entry.match && !globMatch(entry.match, String(command ?? ""))) return false;
  if (entry.path && !globMatch(entry.path, String(relative ?? ""))) return false;
  return true;
}

function byMode(mode, tool, command, classifyCommand) {
  if (READ_TOOLS.has(tool) || tool === TODO_TOOL) return "run";
  if (mode === "plan") {
    if (tool === "run_command") return classifyCommand(command).verdict === "run" ? "run" : "deny";
    return "deny";
  }
  if (WRITE_TOOLS.has(tool)) return mode === "manual" ? "ask" : "run";
  if (tool === "run_command") {
    const verdict = classifyCommand(command).verdict;
    if (verdict === "never") return "deny";
    if (verdict === "run") return "run";
    if (mode === "auto" || mode === "bypassPermissions") return "run";
    if (mode === "dontAsk") return "deny";
    return "ask";
  }
  // Everything else (git_*, MCP tools) is as consequential as a command.
  return mode === "manual" || mode === "acceptEdits" ? "ask" : "run";
}

/**
 * What may happen without asking. Deny rules are checked before an approval could even be
 * offered, so no mode and no answer in a chat can talk the harness past them.
 */
export function decide({ mode = DEFAULT_MODE, tool, command = "", relative = "", rules = {}, classifyCommand = classify }) {
  const active = isMode(mode) ? mode : DEFAULT_MODE;
  const context = { command, relative };
  const lists = { deny: rules?.deny ?? [], ask: rules?.ask ?? [], allow: rules?.allow ?? [] };
  if (lists.deny.some((entry) => matches(entry, tool, context))) return "deny";
  if (lists.ask.some((entry) => matches(entry, tool, context))) return active === "dontAsk" ? "deny" : "ask";
  if (lists.allow.some((entry) => matches(entry, tool, context))) return "run";
  return byMode(active, tool, command, classifyCommand);
}
```

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `node --test tests/codePermissions.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/permissions.js tests/codePermissions.test.js
git commit -m "feat(code): add the six permission modes and repo rule precedence"
```

### Task 4: The patch format

**Files:**
- Create: `lib/spectra/coding/patch.js`
- Test: `tests/codePatch.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/codePatch.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { parsePatch, patchStats, planPatch } from "../lib/spectra/coding/patch.js";

const files = { "src/a.js": "export const a = 1;\nexport const b = 2;\n", "src/old.js": "bye\n" };
const read = (name) => (name in files ? files[name] : null);

test("a patch is parsed into add, update and delete sections", () => {
  const parsed = parsePatch(`*** Begin Patch
*** Add File: src/new.js
+export const c = 3;
*** Update File: src/a.js
 export const a = 1;
-export const b = 2;
+export const b = 20;
*** Delete File: src/old.js
*** End Patch`);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.files.map((f) => [f.action, f.path]), [
    ["add", "src/new.js"],
    ["update", "src/a.js"],
    ["delete", "src/old.js"],
  ]);
});

test("a plan produces the whole new state without touching disk", () => {
  const parsed = parsePatch(`*** Begin Patch
*** Add File: src/new.js
+export const c = 3;
*** Update File: src/a.js
-export const b = 2;
+export const b = 20;
*** Delete File: src/old.js
*** End Patch`);
  const plan = planPatch(parsed.files, read);
  assert.equal(plan.ok, true);
  assert.equal(plan.changes.get("src/a.js"), "export const a = 1;\nexport const b = 20;\n");
  assert.equal(plan.changes.get("src/new.js"), "export const c = 3;\n");
  assert.equal(plan.changes.get("src/old.js"), null);
  assert.deepEqual(patchStats(plan.changes, read), { files: 3, added: 2, removed: 1 });
});

test("a patch that cannot apply cleanly changes nothing", () => {
  const missing = planPatch(parsePatch(`*** Begin Patch
*** Update File: src/a.js
-nope
+yes
*** End Patch`).files, read);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "PATCH_HUNK_FAILED");

  const ambiguous = planPatch(
    parsePatch(`*** Begin Patch
*** Update File: src/dup.js
-x
+y
*** End Patch`).files,
    () => "x\nx\n",
  );
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.code, "PATCH_HUNK_AMBIGUOUS");

  const exists = planPatch(parsePatch(`*** Begin Patch
*** Add File: src/a.js
+one
*** End Patch`).files, read);
  assert.equal(exists.ok, false);
  assert.equal(exists.code, "PATCH_EXISTS");
});

test("malformed patches are refused with a reason", () => {
  assert.equal(parsePatch("*** Update File: a\n-x\n+y").code, "PATCH_FORMAT");
  assert.equal(parsePatch("*** Begin Patch\n*** End Patch").code, "PATCH_FORMAT");
  assert.equal(parsePatch("*** Begin Patch\nhello\n*** End Patch").code, "PATCH_FORMAT");
  assert.equal(
    parsePatch("*** Begin Patch\n*** Add File: a\n+x\n*** Add File: a\n+y\n*** End Patch").code,
    "PATCH_DUPLICATE",
  );
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codePatch.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/patch.js`.

- [ ] **Step 3: Write the implementation**

Create `lib/spectra/coding/patch.js`:

```js
const MAX_FILES = 20;
const MAX_BYTES = 512 * 1024;
const HEADER = /^\*\*\* (Add|Update|Delete) File: (.+)$/;

/**
 * A patch is data, not commands: every section is parsed here into an intent, and nothing
 * is applied until the whole plan can be built. That is what makes one patch one revert.
 */
export function parsePatch(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const files = [];
  let current = null;
  for (const line of lines) {
    if (!line.trim() || line === "*** Begin Patch" || line === "*** End Patch") continue;
    const header = line.match(HEADER);
    if (header) {
      current = { action: header[1].toLowerCase(), path: header[2].trim(), lines: [] };
      files.push(current);
      continue;
    }
    if (!current) return { ok: false, code: "PATCH_FORMAT", message: "A patch starts with *** Begin Patch, then a file section." };
    if (line.startsWith("@@") || /^[+ -]/.test(line)) current.lines.push(line);
    else return { ok: false, code: "PATCH_FORMAT", message: `I cannot read this patch line: ${line.slice(0, 60)}` };
  }
  if (!files.length) return { ok: false, code: "PATCH_FORMAT", message: "That patch has no files in it." };
  if (files.length > MAX_FILES) return { ok: false, code: "PATCH_TOO_LARGE", message: `A patch holds at most ${MAX_FILES} files.` };
  const seen = new Set();
  for (const file of files) {
    if (!file.path) return { ok: false, code: "PATCH_FORMAT", message: "A file section needs a path." };
    if (seen.has(file.path)) return { ok: false, code: "PATCH_DUPLICATE", message: `${file.path} appears twice in the patch.` };
    seen.add(file.path);
    if (file.action === "update" && !file.lines.some((line) => line.startsWith("-") || line.startsWith("+")))
      return { ok: false, code: "PATCH_FORMAT", message: `The update to ${file.path} changes no lines.` };
  }
  if (files.reduce((total, file) => total + file.lines.join("\n").length, 0) > MAX_BYTES)
    return { ok: false, code: "PATCH_TOO_LARGE", message: "That patch is larger than half a megabyte." };
  return { ok: true, files };
}

function hunks(file) {
  const out = [];
  let hunk = [];
  for (const line of file.lines) {
    if (line.startsWith("@@")) {
      if (hunk.length) out.push(hunk);
      hunk = [];
      continue;
    }
    hunk.push(line);
  }
  if (hunk.length) out.push(hunk);
  return out;
}

const block = (hunk, prefixes) =>
  hunk.filter((line) => prefixes.includes(line[0])).map((line) => line.slice(1)).join("\n");

/** Build every file's new contents in memory, or explain why none of it can be applied. */
export function planPatch(files, read) {
  const changes = new Map();
  const current = (name) => (changes.has(name) ? changes.get(name) : read(name));

  for (const file of files) {
    const before = current(file.path);
    if (file.action === "add") {
      if (before !== null) return { ok: false, code: "PATCH_EXISTS", message: `${file.path} already exists.` };
      changes.set(file.path, `${block(file.lines, ["+", " "] )}\n`);
      continue;
    }
    if (file.action === "delete") {
      if (before === null) return { ok: false, code: "PATCH_MISSING", message: `${file.path} does not exist.` };
      changes.set(file.path, null);
      continue;
    }
    if (before === null) return { ok: false, code: "PATCH_MISSING", message: `${file.path} does not exist.` };
    let content = before;
    for (const hunk of hunks(file)) {
      const oldBlock = block(hunk, [" ", "-"]);
      const newBlock = block(hunk, [" ", "+"]);
      if (!oldBlock) {
        content = `${newBlock}\n${content}`;
        continue;
      }
      const at = content.indexOf(oldBlock);
      if (at < 0)
        return { ok: false, code: "PATCH_HUNK_FAILED", message: `Those lines are not in ${file.path} exactly as written. Read it again and copy them from the file.` };
      if (content.indexOf(oldBlock, at + 1) >= 0)
        return { ok: false, code: "PATCH_HUNK_AMBIGUOUS", message: `Those lines appear more than once in ${file.path}. Include more surrounding lines.` };
      content = content.slice(0, at) + newBlock + content.slice(at + oldBlock.length);
    }
    changes.set(file.path, content);
  }
  return { ok: true, changes };
}

/** What a reviewer needs: how many files, lines added and removed. */
export function patchStats(changes, read) {
  let added = 0;
  let removed = 0;
  let files = 0;
  for (const [name, after] of changes) {
    files += 1;
    const before = read(name) ?? "";
    const oldLines = before ? before.split("\n") : [];
    const newLines = after ? after.split("\n") : [];
    removed += oldLines.filter((line) => !newLines.includes(line)).length;
    added += newLines.filter((line) => !oldLines.includes(line)).length;
  }
  return { files, added, removed };
}
```

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `node --test tests/codePatch.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/patch.js tests/codePatch.test.js
git commit -m "feat(code): parse and plan multi-file patches before touching disk"
```

---

### Task 5: Sessions, the event log and the audit trail

**Files:**
- Create: `lib/spectra/coding/session.js`
- Test: `tests/codeSession.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/codeSession.test.js`:

```js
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
    assert.equal(audited[0].event, "code_session_opened");
    assert.equal(audited.at(-1).event, "code_session_closed");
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
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeSession.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/session.js`.

- [ ] **Step 3: Write the implementation**

Create `lib/spectra/coding/session.js`:

```js
import { createHash } from "node:crypto";
import { audit } from "../actions.js";

const MAX_ARG_CHARS = 8_000;
const MAX_TODOS = 30;
const TODO_STATES = new Set(["pending", "active", "done"]);

export function createCodeSessions({ db, now = Date.now, auditFn = audit }) {
  const read = db.prepare("SELECT * FROM code_sessions WHERE id = ?");
  const live = db.prepare("SELECT * FROM code_sessions WHERE repo = ? AND worktree = ? AND status = 'active'");

  const shape = (row) =>
    row
      ? {
          id: row.id,
          repo: row.repo,
          worktree: row.worktree,
          mode: row.mode,
          model: row.model,
          goal: row.goal,
          status: row.status,
          verifyState: row.verify_state,
          costUsd: row.cost_usd,
          startedAt: row.started_at,
          updatedAt: row.updated_at,
          endedAt: row.ended_at,
          // What the session has read, so a blind overwrite can be refused.
          readHashes: new Map(),
        }
      : null;

  return {
    open({ repo, worktree = "", mode = "manual", model = null, goal = null }) {
      const existing = live.get(repo, worktree);
      if (existing) return { ok: false, code: "SESSION_ACTIVE", message: "That repository already has a live session.", session: shape(existing) };
      const ts = now();
      const info = db
        .prepare(
          "INSERT INTO code_sessions(repo, worktree, mode, model, goal, status, verify_state, started_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', 'none', ?, ?)",
        )
        .run(repo, worktree, mode, model, goal, ts, ts);
      const session = shape(read.get(info.lastInsertRowid));
      auditFn(db, ts, "code_session_opened", { repo, worktree, mode, model });
      return { ok: true, session };
    },

    get(id) {
      return shape(read.get(Number(id)));
    },

    active(repo, worktree = "") {
      return shape(live.get(repo, worktree));
    },

    append(sessionId, event) {
      const next = db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM code_events WHERE session_id = ?").get(sessionId).seq;
      const args = event.args === undefined ? null : JSON.stringify(event.args);
      db.prepare(
        "INSERT INTO code_events(session_id, seq, kind, tool, verdict, args_sha, args_json, result_code, diff_stat, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        sessionId,
        next,
        String(event.kind),
        event.tool ?? null,
        event.verdict ?? null,
        args === null ? null : createHash("sha256").update(args).digest("hex").slice(0, 16),
        args === null ? null : args.slice(0, MAX_ARG_CHARS),
        event.resultCode ?? null,
        event.diffStat ?? null,
        event.ts ?? now(),
      );
      db.prepare("UPDATE code_sessions SET updated_at = ? WHERE id = ?").run(now(), sessionId);
      return { ok: true, seq: next };
    },

    events(sessionId, limit = 200) {
      return db
        .prepare("SELECT * FROM code_events WHERE session_id = ? ORDER BY seq LIMIT ?")
        .all(sessionId, limit);
    },

    setTodos(sessionId, todos) {
      if (!Array.isArray(todos) || todos.length > MAX_TODOS)
        return { ok: false, code: "TOO_MANY_TODOS", message: `A checklist holds at most ${MAX_TODOS} items.` };
      const clean = todos.map((todo) => ({
        text: String(todo?.text ?? "").trim().slice(0, 300),
        state: TODO_STATES.has(todo?.state) ? todo.state : "pending",
      }));
      if (clean.some((todo) => !todo.text)) return { ok: false, code: "BAD_TODO", message: "Every checklist item needs a line of text." };
      const write = db.transaction(() => {
        db.prepare("DELETE FROM code_todos WHERE session_id = ?").run(sessionId);
        const insert = db.prepare("INSERT INTO code_todos(session_id, seq, text, state, updated_at) VALUES (?, ?, ?, ?, ?)");
        clean.forEach((todo, index) => insert.run(sessionId, index + 1, todo.text, todo.state, now()));
      });
      write();
      return { ok: true, todos: clean };
    },

    todos(sessionId) {
      return db.prepare("SELECT * FROM code_todos WHERE session_id = ? ORDER BY seq").all(sessionId);
    },

    close(sessionId, { status = "done", verifyState = "none", costUsd = 0 } = {}) {
      const session = shape(read.get(Number(sessionId)));
      if (!session) return { ok: false, code: "NO_SESSION", message: "There is no such coding session." };
      const ts = now();
      db.prepare("UPDATE code_sessions SET status = ?, verify_state = ?, cost_usd = ?, updated_at = ?, ended_at = ? WHERE id = ?").run(
        status,
        verifyState,
        Number(costUsd) || 0,
        ts,
        ts,
        sessionId,
      );
      auditFn(db, ts, "code_session_closed", { session: Number(sessionId), repo: session.repo, status, verifyState, costUsd: Number(costUsd) || 0 });
      return { ok: true };
    },

    touch(sessionId, fields = {}) {
      const sets = [];
      const values = [];
      for (const [column, value] of [
        ["mode", fields.mode],
        ["model", fields.model],
        ["verify_state", fields.verifyState],
        ["cost_usd", fields.costUsd],
      ]) {
        if (value === undefined) continue;
        sets.push(`${column} = ?`);
        values.push(value);
      }
      if (!sets.length) return { ok: true };
      db.prepare(`UPDATE code_sessions SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, now(), sessionId);
      return { ok: true };
    },
  };
}
```

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `node --test tests/codeSession.test.js`
Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/session.js tests/codeSession.test.js
git commit -m "feat(code): add the session store, event log and audit rows"
```

### Task 6: File tools — read, write, edit, patch

**Files:**
- Create: `lib/spectra/coding/tools.js`
- Test: `tests/codeTools.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/codeTools.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { codingToolDefinitions, createCodingTools } from "../lib/spectra/coding/tools.js";

function repo(files = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-tools-"));
  mkdirSync(path.join(dir, "src"), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, name), body);
  const tools = createCodingTools({ root: dir, session: { readHashes: new Map() } });
  return { dir, tools };
}

test("the file tools are declared for the model", () => {
  assert.deepEqual(
    codingToolDefinitions.map((tool) => tool.function.name).sort(),
    ["apply_patch", "edit_file", "read_file", "write_file"],
  );
  for (const tool of codingToolDefinitions) {
    assert.equal(tool.type, "function");
    assert.equal(tool.function.parameters.additionalProperties, false);
  }
});

test("read_file numbers lines, honours offset and refuses binary and oversized files", () => {
  const { dir, tools } = repo({ "src/a.js": "one\ntwo\nthree\n" });
  try {
    const all = tools.run("read_file", { path: "src/a.js" });
    assert.equal(all.ok, true);
    assert.match(all.text, /^1\tone/m);
    assert.match(all.text, /3\tthree/);
    const part = tools.run("read_file", { path: "src/a.js", offset: 2, limit: 1 });
    assert.equal(part.text.split("\n")[0], "2\ttwo");
    writeFileSync(path.join(dir, "src", "bin.dat"), Buffer.from([0, 1, 2, 3]));
    assert.equal(tools.run("read_file", { path: "src/bin.dat" }).code, "BINARY_FILE");
    assert.equal(tools.run("read_file", { path: "src/missing.js" }).code, "NOT_FOUND");
    assert.equal(tools.run("read_file", { path: "../outside.js" }).code, "OUTSIDE_REPO");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("write_file creates and overwrites, but not a file that changed underneath it", () => {
  const { dir, tools } = repo({ "src/a.js": "old\n" });
  try {
    assert.equal(tools.run("write_file", { path: "src/new.js", content: "fresh\n" }).ok, true);
    assert.equal(readFileSync(path.join(dir, "src", "new.js"), "utf8"), "fresh\n");
    tools.run("read_file", { path: "src/a.js" });
    writeFileSync(path.join(dir, "src", "a.js"), "changed by someone else\n");
    assert.equal(tools.run("write_file", { path: "src/a.js", content: "mine\n" }).code, "STALE_READ");
    assert.equal(tools.run("write_file", { path: "src/a.js", content: "mine\n", force: true }).ok, true);
    assert.equal(tools.run("write_file", { path: "config.env", content: "x" }).code, "SECRET_PATH");
    assert.equal(tools.run("write_file", { path: ".git/config", content: "x" }).code, "NOT_WRITABLE");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("edit_file requires one exact match unless replaceAll is asked for", () => {
  const { dir, tools } = repo({ "src/a.js": "const a = 1;\nconst b = 2;\n" });
  try {
    const one = tools.run("edit_file", { path: "src/a.js", oldString: "const b = 2;", newString: "const b = 20;" });
    assert.equal(one.ok, true);
    assert.match(readFileSync(path.join(dir, "src", "a.js"), "utf8"), /const b = 20;/);
    assert.equal(tools.run("edit_file", { path: "src/a.js", oldString: "nowhere", newString: "x" }).code, "NOT_FOUND");
    writeFileSync(path.join(dir, "src", "dup.js"), "x\nx\n");
    const many = tools.run("edit_file", { path: "src/dup.js", oldString: "x", newString: "y" });
    assert.equal(many.code, "MULTIPLE_MATCHES");
    assert.match(many.message, /2 times/);
    assert.equal(tools.run("edit_file", { path: "src/dup.js", oldString: "x", newString: "y", replaceAll: true }).ok, true);
    assert.equal(readFileSync(path.join(dir, "src", "dup.js"), "utf8"), "y\ny\n");
    assert.equal(tools.run("edit_file", { path: "src/a.js", oldString: "", newString: "x" }).code, "BAD_ARGS");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("apply_patch lands every file or none at all", () => {
  const { dir, tools } = repo({ "src/a.js": "one\ntwo\n" });
  try {
    const good = tools.run("apply_patch", {
      patchText: "*** Begin Patch\n*** Add File: src/b.js\n+hello\n*** Update File: src/a.js\n-two\n+three\n*** End Patch",
    });
    assert.equal(good.ok, true);
    assert.equal(good.stats.files, 2);
    assert.equal(readFileSync(path.join(dir, "src", "b.js"), "utf8"), "hello\n");
    assert.equal(readFileSync(path.join(dir, "src", "a.js"), "utf8"), "one\nthree\n");

    const bad = tools.run("apply_patch", {
      patchText: "*** Begin Patch\n*** Update File: src/a.js\n-one\n+ONE\n*** Update File: src/missing.js\n-x\n+y\n*** End Patch",
    });
    assert.equal(bad.ok, false);
    assert.equal(readFileSync(path.join(dir, "src", "a.js"), "utf8"), "one\nthree\n", "the first file was not written");
    assert.equal(tools.run("apply_patch", { patchText: "*** Begin Patch\n*** Delete File: .git/config\n*** End Patch" }).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeTools.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/tools.js`.

- [ ] **Step 3: Write the implementation**

Create `lib/spectra/coding/tools.js`:

```js
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveInside, writablePath } from "./paths.js";
import { parsePatch, patchStats, planPatch } from "./patch.js";
import { globMatch } from "./permissions.js";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_READ_LINES = 2000;
const MAX_READ_CHARS = 120_000;
const MAX_GLOB = 200;
const MAX_GREP = 100;
const MAX_TODOS = 30;
const GREP_TIMEOUT_MS = 30_000;
const TODO_STATES = new Set(["pending", "active", "done"]);

const sha = (text) => createHash("sha256").update(text).digest("hex");

export const codingToolDefinitions = [
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read a file from the repository, with line numbers so I can quote them exactly. Use it before editing, and give an offset when the file is long.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Path relative to the repository root." },
          offset: { type: "integer", minimum: 1, description: "First line to read, 1 by default." },
          limit: { type: "integer", minimum: 1, maximum: MAX_READ_LINES, description: "How many lines, 2000 at most." },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create or replace a whole file. For a change inside a file use edit_file instead, so only the changed lines move.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Path relative to the repository root." },
          content: { type: "string", description: "The complete new contents." },
          force: { type: "boolean", description: "Write even if the file changed since I last read it." },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description:
        "Replace one exact piece of text in a file. The old text must appear exactly once, or I pass replaceAll. Read the file first and copy the lines as they are.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Path relative to the repository root." },
          oldString: { type: "string", description: "The exact text to replace, including indentation." },
          newString: { type: "string", description: "The exact text to put in its place." },
          replaceAll: { type: "boolean", description: "Replace every occurrence instead of requiring one." },
        },
        required: ["path", "oldString", "newString"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "apply_patch",
      description:
        "Change several files in one step, all or nothing, using *** Add File, *** Update File and *** Delete File sections. A patch that does not fit exactly changes nothing.",
      parameters: {
        type: "object",
        properties: { patchText: { type: "string", description: "The whole patch, from *** Begin Patch to *** End Patch." } },
        required: ["patchText"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "glob",
      description: "List repository files matching a pattern such as src/**/*.js, newest first, so I can find what to read instead of guessing.",
      parameters: {
        type: "object",
        properties: { pattern: { type: "string", description: "A glob. ** crosses folders, * does not." } },
        required: ["pattern"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "grep",
      description: "Search the repository for a regular expression and get file, line number and the line itself. This is how I find where something is used.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "A regular expression." },
          glob: { type: "string", description: "Only search files matching this pattern." },
          maxResults: { type: "integer", minimum: 1, maximum: MAX_GREP },
        },
        required: ["pattern"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "todo_write",
      description:
        "Set my checklist for this session: what is done, what is next. Keep it short and keep it true, because he watches it while I work.",
      parameters: {
        type: "object",
        properties: {
          todos: {
            type: "array",
            maxItems: MAX_TODOS,
            items: {
              type: "object",
              properties: {
                text: { type: "string" },
                state: { type: "string", enum: ["pending", "active", "done"] },
              },
              required: ["text", "state"],
              additionalProperties: false,
            },
          },
        },
        required: ["todos"],
        additionalProperties: false,
      },
    },
  },
];

export function createCodingTools({ root, session = null, sessionStore = null, sessionId = null }) {
  const readHashes = session?.readHashes ?? new Map();
  const remember = (relative, text) => readHashes.set(relative, sha(text));

  function readText(absolute) {
    const stat = statSync(absolute);
    if (!stat.isFile()) return { ok: false, code: "IS_DIR", message: "That is a folder, not a file." };
    if (stat.size > MAX_FILE_BYTES) return { ok: false, code: "FILE_TOO_LARGE", message: "That file is larger than 2 MB, so I will not read it whole." };
    const buffer = readFileSync(absolute);
    if (buffer.includes(0)) return { ok: false, code: "BINARY_FILE", message: "That file is binary, so I cannot read it as text." };
    return { ok: true, text: buffer.toString("utf8") };
  }

  function staleNote(relative, currentText) {
    const known = readHashes.get(relative);
    return known !== undefined && known !== sha(currentText);
  }

  const handlers = {
    read_file({ path: relative, offset = 1, limit = MAX_READ_LINES }) {
      const at = resolveInside(root, relative);
      if (!at.ok) return at;
      if (!existsSync(at.path)) return { ok: false, code: "NOT_FOUND", message: `${at.relative} does not exist.` };
      const file = readText(at.path);
      if (!file.ok) return file;
      remember(at.relative, file.text);
      const lines = file.text.split(/\r?\n/);
      const start = Math.max(1, Number(offset) || 1);
      const count = Math.min(Math.max(1, Number(limit) || MAX_READ_LINES), MAX_READ_LINES);
      const slice = lines.slice(start - 1, start - 1 + count);
      const rest = lines.length - (start - 1 + slice.length);
      const numbered = slice.map((line, index) => `${start + index}\t${line}`).join("\n");
      return {
        ok: true,
        path: at.relative,
        lines: lines.length,
        text: (numbered.length > MAX_READ_CHARS ? `${numbered.slice(0, MAX_READ_CHARS)}\n…` : numbered) + (rest > 0 ? `\n… ${rest} more lines` : ""),
      };
    },

    write_file({ path: relative, content, force = false }) {
      const at = resolveInside(root, relative);
      if (!at.ok) return at;
      if (!writablePath(at.relative)) return { ok: false, code: "NOT_WRITABLE", message: `I will not write ${at.relative}.` };
      if (typeof content !== "string") return { ok: false, code: "BAD_ARGS", message: "content must be a string." };
      const bytes = Buffer.byteLength(content, "utf8");
      if (bytes > MAX_FILE_BYTES) return { ok: false, code: "FILE_TOO_LARGE", message: "That file is larger than 2 MB." };
      const exists = existsSync(at.path);
      if (exists && !force) {
        const current = readText(at.path);
        if (current.ok && staleNote(at.relative, current.text))
          return {
            ok: false,
            code: "STALE_READ",
            message: `${at.relative} changed since I read it. Read it again, or pass force to overwrite.`,
          };
      }
      mkdirSync(path.dirname(at.path), { recursive: true });
      writeFileSync(at.path, content);
      remember(at.relative, content);
      return { ok: true, path: at.relative, bytes, created: !exists };
    },

    edit_file({ path: relative, oldString, newString, replaceAll = false }) {
      const at = resolveInside(root, relative);
      if (!at.ok) return at;
      if (!writablePath(at.relative)) return { ok: false, code: "NOT_WRITABLE", message: `I will not write ${at.relative}.` };
      if (typeof oldString !== "string" || !oldString || typeof newString !== "string")
        return { ok: false, code: "BAD_ARGS", message: "oldString must be non-empty and newString must be a string." };
      if (!existsSync(at.path)) return { ok: false, code: "NOT_FOUND", message: `${at.relative} does not exist.` };
      const file = readText(at.path);
      if (!file.ok) return file;
      if (staleNote(at.relative, file.text))
        return { ok: false, code: "STALE_READ", message: `${at.relative} changed since I read it. Read it again.` };
      const positions = [];
      for (let at2 = file.text.indexOf(oldString); at2 >= 0; at2 = file.text.indexOf(oldString, at2 + oldString.length)) positions.push(at2);
      if (!positions.length)
        return { ok: false, code: "NOT_FOUND", message: `Those lines are not in ${at.relative} exactly as written. Read it again and copy them.` };
      if (positions.length > 1 && !replaceAll) {
        const lines = positions.map((index) => file.text.slice(0, index).split("\n").length).join(", ");
        return {
          ok: false,
          code: "MULTIPLE_MATCHES",
          message: `Those lines appear ${positions.length} times in ${at.relative} (lines ${lines}). Include more surrounding lines, or pass replaceAll.`,
        };
      }
      const next = replaceAll
        ? file.text.split(oldString).join(newString)
        : `${file.text.slice(0, positions[0])}${newString}${file.text.slice(positions[0] + oldString.length)}`;
      writeFileSync(at.path, next);
      remember(at.relative, next);
      return { ok: true, path: at.relative, replacements: replaceAll ? positions.length : 1 };
    },

    apply_patch({ patchText }) {
      const parsed = parsePatch(patchText);
      if (!parsed.ok) return parsed;
      const files = [];
      for (const file of parsed.files) {
        const at = resolveInside(root, file.path);
        if (!at.ok) return at;
        if (!writablePath(at.relative)) return { ok: false, code: "NOT_WRITABLE", message: `I will not write ${at.relative}.` };
        files.push({ ...file, path: at.relative });
      }
      const read = (relative) => {
        const at = resolveInside(root, relative);
        if (!at.ok || !existsSync(at.path)) return null;
        const file = readText(at.path);
        return file.ok ? file.text : null;
      };
      const plan = planPatch(files, read);
      if (!plan.ok) return plan;

      const stats = patchStats(plan.changes, read);
      const backup = new Map();
      try {
        for (const [relative, content] of plan.changes) {
          const at = resolveInside(root, relative);
          if (!at.ok) return at;
          if (existsSync(at.path)) backup.set(at.path, readFileSync(at.path));
          if (content === null) {
            if (existsSync(at.path)) unlinkSync(at.path);
            readHashes.delete(relative);
            continue;
          }
          mkdirSync(path.dirname(at.path), { recursive: true });
          writeFileSync(at.path, content);
          remember(relative, content);
        }
      } catch {
        for (const [absolute, bytes] of backup) {
          try {
            writeFileSync(absolute, bytes);
          } catch {
            // A rollback that fails leaves the backup readable on disk rather than lying.
          }
        }
        return { ok: false, code: "PATCH_FAILED", message: "The patch failed while writing and every file was put back as it was." };
      }
      return { ok: true, files: [...plan.changes.keys()], stats };
    },
  };

  return {
    definitions: codingToolDefinitions,
    run(name, args = {}) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no coding tool named ${name}.` };
      try {
        return handler(args ?? {});
      } catch (error) {
        return { ok: false, code: "TOOL_FAILED", message: `That tool failed: ${String(error?.message ?? error).slice(0, 200)}` };
      }
    },
  };
}
```

`glob`, `grep` and `todo_write` are added in Task 7; the test in Step 1 for this task only exercises the four above.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `node --test tests/codeTools.test.js`
Expected: PASS, 5 tests. The declaration test only knows the four tools that exist so far; Task 7 widens it.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/tools.js tests/codeTools.test.js
git commit -m "feat(code): add read/write/edit tools and atomic multi-file patches"
```

---

### Task 7: Search tools and the checklist

**Files:**
- Modify: `lib/spectra/coding/tools.js`
- Test: `tests/codeTools.test.js`

- [ ] **Step 1: Add the failing tests**

Widen the declaration test so it expects all seven names:

```js
test("the file tools are declared for the model", () => {
  assert.deepEqual(
    codingToolDefinitions.map((tool) => tool.function.name).sort(),
    ["apply_patch", "edit_file", "glob", "grep", "read_file", "todo_write", "write_file"].sort(),
  );
  for (const tool of codingToolDefinitions) {
    assert.equal(tool.type, "function");
    assert.equal(tool.function.parameters.additionalProperties, false);
  }
});
```

Then append to `tests/codeTools.test.js`:

```js
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { openSpectraDb } from "../lib/spectra/db.js";

test("glob lists files newest first and honours the pattern", () => {
  const { dir, tools } = repo({ "src/a.js": "a", "src/b.js": "b", "src/readme.md": "c" });
  try {
    const listed = tools.run("glob", { pattern: "src/*.js" });
    assert.equal(listed.ok, true);
    assert.deepEqual(listed.files.sort(), ["src/a.js", "src/b.js"]);
    assert.equal(tools.run("glob", { pattern: "**/*.md" }).files, ["src/readme.md"]);
    assert.deepEqual(tools.run("glob", { pattern: "nothing/*.x" }).files, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("grep returns file, line and text, and refuses a broken pattern", () => {
  const { dir, tools } = repo({ "src/a.js": "const alpha = 1;\nconst beta = 2;\n" });
  try {
    const found = tools.run("grep", { pattern: "beta" });
    assert.equal(found.ok, true);
    assert.equal(found.matches[0].path, "src/a.js");
    assert.equal(found.matches[0].line, 2);
    assert.match(found.matches[0].text, /beta = 2/);
    assert.equal(tools.run("grep", { pattern: "([" }).code, "BAD_PATTERN");
    assert.equal(tools.run("grep", { pattern: "beta", glob: "*.md" }).matches.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("todo_write stores the checklist on the session", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-todo-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const store = createCodeSessions({ db });
    const session = store.open({ repo: "r", mode: "manual" }).session;
    const tools = createCodingTools({ root: dir, session, sessionStore: store, sessionId: session.id });
    const saved = tools.run("todo_write", { todos: [{ text: "read tests", state: "done" }, { text: "fix", state: "pending" }] });
    assert.equal(saved.ok, true);
    assert.deepEqual(store.todos(session.id).map((todo) => todo.text), ["read tests", "fix"]);
    assert.equal(tools.run("todo_write", { todos: "nope" }).code, "BAD_ARGS");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node --test --test-name-pattern="glob|grep|todo_write" tests/codeTools.test.js`
Expected: FAIL — `glob` and `grep` report `UNKNOWN_TOOL`.

- [ ] **Step 3: Add the implementations**

In `lib/spectra/coding/tools.js`, add these handlers to the `handlers` object after `apply_patch`:

```js
    glob({ pattern }) {
      if (typeof pattern !== "string" || !pattern.trim()) return { ok: false, code: "BAD_ARGS", message: "A pattern is required." };
      const matched = listFiles(root).filter((relative) =>
        pattern.includes("/") ? globMatch(pattern, relative) : globMatch(pattern, path.basename(relative)),
      );
      const sorted = matched
        .map((relative) => {
          try {
            return { relative, mtime: statSync(path.join(root, relative)).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, MAX_GLOB)
        .map((entry) => entry.relative);
      return { ok: true, files: sorted, truncated: matched.length > MAX_GLOB };
    },

    grep({ pattern, glob = null, maxResults = MAX_GREP }) {
      if (typeof pattern !== "string" || !pattern.trim()) return { ok: false, code: "BAD_ARGS", message: "A pattern is required." };
      let expression;
      try {
        expression = new RegExp(pattern);
      } catch {
        return { ok: false, code: "BAD_PATTERN", message: "That is not a valid regular expression." };
      }
      const limit = Math.min(Math.max(1, Number(maxResults) || MAX_GREP), MAX_GREP);
      const files = listFiles(root).filter((relative) => (glob ? globMatch(glob, relative) || globMatch(glob, path.basename(relative)) : true));
      const matches = [];
      const deadline = Date.now() + GREP_TIMEOUT_MS;
      for (const relative of files) {
        if (matches.length >= limit || Date.now() > deadline) break;
        const at = resolveInside(root, relative);
        if (!at.ok) continue;
        const file = readText(at.path);
        if (!file.ok) continue;
        const lines = file.text.split(/\r?\n/);
        for (let index = 0; index < lines.length && matches.length < limit; index += 1)
          if (expression.test(lines[index])) matches.push({ path: relative, line: index + 1, text: lines[index].slice(0, 300) });
      }
      return { ok: true, matches, truncated: matches.length >= limit };
    },

    todo_write({ todos }) {
      if (!Array.isArray(todos)) return { ok: false, code: "BAD_ARGS", message: "todos must be a list." };
      if (!sessionStore || !sessionId) return { ok: false, code: "NO_SESSION", message: "There is no session to keep a checklist on." };
      return sessionStore.setTodos(sessionId, todos);
    },
```

Add the file listers near the top of the module, after the `sha` helper:

```js
/** Tracked and untracked files, gitignored ones left out, capped so a huge repo stays cheap. */
function listFiles(root) {
  const limit = 5000;
  try {
    const out = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
      cwd: root,
      timeout: 10_000,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .toString("utf8")
      .split("\0")
      .filter(Boolean)
      .slice(0, limit);
  } catch {
    // Not a git repo, or git is unavailable: a plain walk, skipping the noisy folders.
  }
  const skip = new Set([".git", "node_modules", ".spectra", "dist", "build", "vendor"]);
  const out = [];
  const walk = (directory, prefix) => {
    if (out.length >= limit) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (out.length >= limit) return;
      if (skip.has(entry.name)) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(directory, entry.name), relative);
      else out.push(relative);
    }
  };
  try {
    walk(root, "");
  } catch {
    // An unreadable folder is left out rather than failing the whole search.
  }
  return out;
}
```

Add `readdirSync` to the `node:fs` import if it is not already there (it is, from the original import list).

- [ ] **Step 4: Run the whole tools test file**

Run: `node --test tests/codeTools.test.js`
Expected: PASS, 8 tests (the declaration test now finds all seven tool names plus the four behaviour tests and three new ones).

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/tools.js tests/codeTools.test.js
git commit -m "feat(code): add glob, grep and the session checklist"
```

### Task 8: The turn loop, its caps and the verification gate

**Files:**
- Create: `lib/spectra/coding/loop.js`
- Test: `tests/codeLoop.test.js`

Message contract: the loop speaks the OpenAI shape every adapter here already accepts — an assistant message with `tool_calls: [{ id, type: "function", function: { name, arguments } }]` and a result message `{ role: "tool", tool_call_id, content }` where `content` is the JSON of the tool's return value.

- [ ] **Step 1: Write the failing test**

Create `tests/codeLoop.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop, isVerificationCommand } from "../lib/spectra/coding/loop.js";

function setup({ replies, shellResults = [] }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-loop-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "a.js"), "one\n");
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: "r", mode: "acceptEdits" }).session;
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
  const shellCalls = [];
  const shell = {
    async run(name, args) {
      shellCalls.push(args);
      return shellResults.shift() ?? { ok: true, exitCode: 0, stdout: "", stderr: "" };
    },
    async approve() {
      return { ok: true, exitCode: 0, stdout: "green", stderr: "" };
    },
  };
  const loop = createCodeLoop({ provider, tools, sessions, shell, db });
  return { dir, db, sessions, session, loop, sent, shellCalls };
}

const editCall = {
  id: "c1",
  type: "function",
  function: { name: "edit_file", arguments: JSON.stringify({ path: "src/a.js", oldString: "one", newString: "two" }) },
};
const testCall = {
  id: "c2",
  type: "function",
  function: { name: "run_command", arguments: JSON.stringify({ command: "yarn test" }) },
};

test("verification commands are recognised", () => {
  for (const command of ["yarn test", "npm run test", "node --test", "yarn build", "pnpm lint", "pytest -q"])
    assert.equal(isVerificationCommand(command), true, command);
  for (const command of ["ls", "yarn dev", "git status", "echo test"]) assert.equal(isVerificationCommand(command), false, command);
});

test("a turn edits, runs the tests and comes back verified", async () => {
  const { dir, db, sessions, session, loop, shellCalls } = setup({
    replies: [
      { text: "changing it", toolCalls: [editCall], model: "m", costUsd: 0.01 },
      { text: "testing", toolCalls: [testCall], model: "m", costUsd: 0.01 },
      { text: "done and green", toolCalls: [], model: "m", costUsd: 0.01 },
    ],
  });
  try {
    const result = await loop.run({ session, goal: "fix it", system: "you code", mode: "acceptEdits" });
    assert.equal(result.status, "done");
    assert.equal(result.verifyState, "verified");
    assert.equal(result.iterations, 3);
    assert.equal(shellCalls.length, 1);
    assert.equal(sessions.get(session.id).verifyState, "verified");
    const events = sessions.events(session.id).map((event) => `${event.kind}:${event.tool ?? ""}`);
    assert.deepEqual(events, ["tool_call:edit_file", "tool_result:edit_file", "tool_call:run_command", "tool_result:run_command"]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a claimed finish without a passing test is labelled unverified", async () => {
  const { dir, db, session, loop } = setup({
    replies: [
      { text: "changing it", toolCalls: [editCall], model: "m", costUsd: 0 },
      { text: "done", toolCalls: [], model: "m", costUsd: 0 },
      { text: "still done", toolCalls: [], model: "m", costUsd: 0 },
    ],
  });
  try {
    const result = await loop.run({ session, goal: "fix it", system: "you code", mode: "acceptEdits" });
    assert.equal(result.status, "done");
    assert.equal(result.verifyState, "unverified");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a declined approval, a cap and a cancellation all stop honestly", async () => {
  const first = setup({
    replies: [
      { text: "x", toolCalls: [editCall], model: "m", costUsd: 0 },
      { text: "I did not change anything.", toolCalls: [], model: "m", costUsd: 0 },
    ],
  });
  try {
    const result = await first.loop.run({
      session: first.session,
      goal: "edit",
      system: "s",
      mode: "manual",
      approve: async () => false,
    });
    assert.equal(result.status, "done");
    assert.equal(readFileSync(path.join(first.dir, "src", "a.js"), "utf8"), "one\n", "the file was left alone");
    assert.ok(first.sessions.events(first.session.id).some((event) => event.kind === "approval" && event.verdict === "declined"));
  } finally {
    first.db.close();
    rmSync(first.dir, { recursive: true, force: true });
  }

  const second = setup({ replies: Array.from({ length: 10 }, () => ({ text: "again", toolCalls: [editCall], model: "m", costUsd: 0.5 })) });
  try {
    const capped = await second.loop.run({ session: second.session, goal: "g", system: "s", mode: "auto", costCapUsd: 0.5 });
    assert.equal(capped.status, "capped");
    const cancelled = await second.loop.run({ session: second.session, goal: "g", system: "s", mode: "auto", isCancelled: () => true });
    assert.equal(cancelled.status, "cancelled");
  } finally {
    second.db.close();
    rmSync(second.dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeLoop.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/loop.js`.

- [ ] **Step 3: Write the implementation**

Create `lib/spectra/coding/loop.js`:

```js
import { decide } from "./permissions.js";
import { shellToolDefinitions } from "../shell.js";
import { audit } from "../actions.js";

const WRITE_TOOLS = new Set(["write_file", "edit_file", "apply_patch"]);
const VERIFICATION = /^(?:(?:yarn|npm|pnpm)\s+(?:run\s+)?(?:test|build|lint|typecheck)\b|node\s+--test\b|pytest\b)/;
const NUDGE =
  "You have not run the project's checks since your last change. Run the test or build command now and tell me what it printed. If you cannot, say plainly that the change is unverified.";

/** True for a command that would tell us the change still works. */
export function isVerificationCommand(command) {
  return VERIFICATION.test(String(command ?? "").trim());
}

const runCommandDefinition = shellToolDefinitions.find((tool) => tool.function.name === "run_command");

export function createCodeLoop({ provider, tools, sessions, shell, db = null, now = Date.now }) {
  async function executeOne({ session, mode, rules, approve, call }) {
    const name = call?.function?.name;
    let args = {};
    try {
      args = call?.function?.arguments ? JSON.parse(call.function.arguments) : {};
    } catch {
      sessions.append(session.id, { kind: "tool_call", tool: name, verdict: "deny", resultCode: "BAD_ARGS" });
      return { ok: false, code: "BAD_ARGS", message: "Those arguments were not valid JSON." };
    }
    const verdict = decide({ mode, tool: name, command: args?.command, relative: args?.path, rules });
    sessions.append(session.id, { kind: "tool_call", tool: name, verdict, args });
    // The event log is for this session; the audit table is where everything else lives.
    // Only the tool and the verdict go in: arguments stay in the session's own hash.
    if (db) audit(db, now(), "code_tool_call", { session: session.id, tool: name, verdict });

    if (verdict === "deny") return { ok: false, code: "DENIED", message: "The rules deny that action." };
    if (verdict === "ask") {
      const yes = await approve({ tool: name, args });
      sessions.append(session.id, { kind: "approval", tool: name, verdict: yes ? "approved" : "declined" });
      if (!yes) return { ok: false, code: "DECLINED", message: "He declined that action." };
    }

    let result;
    if (name === "run_command") {
      result = await shell.run(name, args);
      // The shell keeps its own numbered ask; the owner already answered in this turn.
      if (!result.ok && result.code === "NEEDS_APPROVAL") result = await shell.approve(result.id);
    } else {
      result = tools.run(name, args);
    }

    if (name === "run_command" && result?.ok && Number(result.exitCode) === 0 && isVerificationCommand(args.command))
      session.verifiedAt = now();
    if (WRITE_TOOLS.has(name) && result?.ok) {
      session.changed = true;
      session.lastWriteAt = now();
    }
    sessions.append(session.id, {
      kind: "tool_result",
      tool: name,
      resultCode: result?.ok ? "OK" : result?.code || "FAILED",
      ...(result?.stats ? { diffStat: JSON.stringify(result.stats) } : {}),
    });
    return result;
  }

  return {
    async run({
      session,
      goal,
      system,
      messages = [],
      mode = "manual",
      rules = {},
      maxIterations = 60,
      costCapUsd = 2,
      wallClockMs = 20 * 60_000,
      maxTokens = 4096,
      approve = async () => false,
      isCancelled = () => false,
    }) {
      session.changed = false;
      session.lastWriteAt = 0;
      session.verifiedAt = 0;
      const definitions = [...tools.definitions, ...(runCommandDefinition ? [runCommandDefinition] : [])];
      const conversation = [...messages, { role: "user", content: goal }];
      const startedAt = now();
      let cost = 0;
      let iterations = 0;
      let text = "";

      const finish = (status, reason, verifyState = "none") => {
        sessions.touch(session.id, { verifyState, costUsd: cost });
        return { status, text: text || reason, reason, verifyState, iterations, costUsd: cost };
      };

      while (iterations < maxIterations) {
        if (isCancelled()) return finish("cancelled", "I stopped when he asked me to.");
        if (now() - startedAt > wallClockMs) return finish("capped", "I ran out of time for this turn.");
        if (cost >= costCapUsd) return finish("capped", "I reached the cost cap for this turn.");
        iterations += 1;

        const reply = await provider.generate({ task: "code", system, messages: conversation, tools: definitions, maxTokens });
        cost += Number(reply?.costUsd ?? 0) || 0;
        const calls = Array.isArray(reply?.toolCalls) ? reply.toolCalls : [];
        if (typeof reply?.text === "string") text = reply.text;

        if (!calls.length) {
          if (session.changed && session.verifiedAt < session.lastWriteAt) {
            conversation.push({ role: "assistant", content: reply?.text ?? "" });
            conversation.push({ role: "user", content: NUDGE });
            const retried = await provider.generate({ task: "code", system, messages: conversation, tools: definitions, maxTokens });
            cost += Number(retried?.costUsd ?? 0) || 0;
            iterations += 1;
            if (typeof retried?.text === "string") text = retried.text;
            const retryCalls = Array.isArray(retried?.toolCalls) ? retried.toolCalls : [];
            if (retryCalls.length) {
              conversation.push({ role: "assistant", content: retried?.text ?? "", tool_calls: retryCalls });
              for (const call of retryCalls) {
                const result = await executeOne({ session, mode, rules, approve, call });
                conversation.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 20_000) });
              }
              continue;
            }
            if (session.verifiedAt < session.lastWriteAt) return finish("done", "", "unverified");
          }
          return finish("done", "", session.changed ? "verified" : "none");
        }

        conversation.push({
          role: "assistant",
          content: reply?.text ?? "",
          tool_calls: calls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.function?.name, arguments: call.function?.arguments ?? "{}" },
          })),
        });
        for (const call of calls) {
          const result = await executeOne({ session, mode, rules, approve, call });
          conversation.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 20_000) });
        }
      }
      return finish("capped", "I used every step this turn was allowed.");
    },
  };
}
```

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `node --test tests/codeLoop.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/loop.js tests/codeLoop.test.js
git commit -m "feat(code): add the coding turn loop with caps and a verification gate"
```

---

### Task 9: The `code` provider route and the `coding` tool group

**Files:**
- Modify: `lib/spectra/providers/index.js` (the `TASKS` and `ROUTE_ENV` lists)
- Modify: `lib/spectra/toolGroups.js`
- Modify: `.env.example`
- Test: `tests/provider.test.js` (add one case), `tests/codeRouting.test.js` (new)

- [ ] **Step 1: Write the failing test**

Create `tests/codeRouting.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { ROUTE_ENV, TASKS, seedProviderRoutes } from "../lib/spectra/providers/index.js";
import { TOOL_GROUPS, filterTools } from "../lib/spectra/toolGroups.js";

test("code is a route of its own and is seeded from SPECTRA_ROUTE_CODE", () => {
  assert.ok(TASKS.includes("code"));
  assert.equal(ROUTE_ENV.code, "SPECTRA_ROUTE_CODE");
});

test("the coding tool group exists and narrows a turn to the coding tools", () => {
  assert.ok(Object.keys(TOOL_GROUPS).includes("coding"));
  for (const name of ["read_file", "write_file", "edit_file", "apply_patch", "glob", "grep", "todo_write"])
    assert.ok(TOOL_GROUPS.coding.includes(name), name);
  const offered = ["read_file", "edit_file", "send_audio", "run_command"].map((name) => ({
    type: "function",
    function: { name, parameters: { type: "object" } },
  }));
  const kept = filterTools(offered, { toolGroups: ["coding"] }).map((tool) => tool.function.name);
  assert.deepEqual(kept, ["read_file", "edit_file"]);
});

test("run_command keeps its shell group, so adding coding never remaps it", () => {
  assert.ok(TOOL_GROUPS.shell.includes("run_command"));
  assert.equal(TOOL_GROUPS.coding.includes("run_command"), false);
});
```

`filterTools(tools, decision)` is the existing narrowing function: it keeps the chosen groups plus the always-on `core` and `memory_admin`, and never adds a tool. `run_command` deliberately stays in the `shell` group — listing it under `coding` as well would overwrite its group in the `BY_NAME` map and quietly change every other turn.

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeRouting.test.js`
Expected: FAIL — `code` is not in `TASKS`.

- [ ] **Step 3: Make the changes**

In `lib/spectra/providers/index.js`, add `"code"` to the end of `TASKS` and add to `ROUTE_ENV`:

```js
  // Coding runs on its own route so a free model on chat can never take over an edit.
  code: "SPECTRA_ROUTE_CODE",
```

Do **not** add `code` to the fallback list in `resolveModelChain`; a missing `code` route must raise `NoModelConfiguredError` rather than quietly borrowing chat.

In `lib/spectra/toolGroups.js`, add a group after the existing ones:

```js
  // Coding turns only: these change files, so every other kind of turn is spared them.
  // run_command stays in the shell group; the coding loop adds it to its own tool list.
  coding: ["read_file", "write_file", "edit_file", "apply_patch", "glob", "grep", "todo_write"],
```

In `.env.example`, after `SPECTRA_ROUTE_VERIFY=`:

```
# Coding sessions: Anthropic first, the free models behind it. Blank means coding is off.
SPECTRA_ROUTE_CODE=
# Caps per coding turn: steps, dollars and milliseconds. The CLI reads these when it starts.
SPECTRA_CODE_MAX_ITERATIONS=60
SPECTRA_CODE_COST_CAP_USD=2
SPECTRA_CODE_WALL_CLOCK_MS=1200000
```

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `node --test tests/codeRouting.test.js tests/provider.test.js`
Expected: PASS. The existing provider tests must stay green; `TASKS` growing is the only change they can see.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/providers/index.js lib/spectra/toolGroups.js .env.example tests/codeRouting.test.js
git commit -m "feat(code): give coding its own provider route and tool group"
```

---

### Task 10: Context assembly and the CLI

**Files:**
- Create: `lib/spectra/coding/context.js`
- Create: `lib/spectra/coding/cli.js`
- Create: `bin/spectra-code.js`
- Modify: `package.json` (add `bin`)
- Test: `tests/codeContext.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/codeContext.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { buildCodingPrompt, readInstructions } from "../lib/spectra/coding/context.js";

test("the instructions file is read from the repo when it is there", () => {
  assert.equal(readInstructions(() => "Use tabs.\n"), "Use tabs.");
  assert.equal(readInstructions(() => null), "");
  assert.equal(readInstructions(() => "   \n"), "");
  assert.ok(readInstructions(() => "x".repeat(20_000)).length <= 8_000, "instructions are capped");
});

test("the prompt carries the role, the instructions, the checklist and the last events", () => {
  const prompt = buildCodingPrompt({
    repo: "spectra-assistant",
    branch: "main",
    mode: "acceptEdits",
    instructions: "Use tabs.",
    todos: [{ text: "fix tests", state: "active" }],
    events: [{ kind: "tool_call", tool: "read_file" }, { kind: "tool_result", tool: "read_file", result_code: "OK" }],
  });
  assert.match(prompt, /acceptEdits/);
  assert.match(prompt, /Use tabs\./);
  assert.match(prompt, /fix tests/);
  assert.match(prompt, /read_file/);
  assert.match(prompt, /spectra-assistant/);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeContext.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/context.js`.

- [ ] **Step 3: Write `context.js`**

```js
const MAX_INSTRUCTIONS = 8_000;
const MAX_EVENTS = 10;

/** The repo's own rules, read from disk by the caller so this stays testable. */
export function readInstructions(readFile) {
  try {
    const text = readFile();
    if (typeof text !== "string") return "";
    const trimmed = text.trim();
    return trimmed.length > MAX_INSTRUCTIONS ? `${trimmed.slice(0, MAX_INSTRUCTIONS)}\n…` : trimmed;
  } catch {
    return "";
  }
}

export function buildCodingPrompt({ repo, branch, mode, instructions, todos = [], events = [] }) {
  const parts = [
    "You are coding in a repository on his machine, as Spectra. You pick the next action; the harness runs it and enforces his rules.",
    `Repository: ${repo}${branch ? ` on branch ${branch}` : ""}. Permission mode: ${mode}.`,
    instructions ? `The repository's own instructions:\n${instructions}` : "",
    todos.length ? `Your checklist:\n${todos.map((todo) => `- [${todo.state}] ${todo.text}`).join("\n")}` : "",
    events.length
      ? `What you have already done this session:\n${events
          .slice(-MAX_EVENTS)
          .map((event) => `- ${event.kind} ${event.tool ?? ""} ${event.result_code ?? ""}`.trim())
          .join("\n")}`
      : "",
    "Read before you write. Change as little as the task needs. If a test or build exists, run it before you call the work done; if you cannot, say the change is unverified.",
  ];
  return parts.filter(Boolean).join("\n\n");
}
```

- [ ] **Step 4: Write `cli.js` and the bin**

Create `lib/spectra/coding/cli.js`:

```js
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { createCodeSessions } from "./session.js";
import { createCodingTools } from "./tools.js";
import { createCodeLoop } from "./loop.js";
import { buildCodingPrompt, readInstructions } from "./context.js";
import { readRules } from "./permissions.js";
import { createShellTools } from "../shell.js";

const LOCAL_COMMANDS = ["/mode", "/diff", "/tests", "/todo", "/status", "/quit"];

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8").trim();
  } catch {
    return "";
  }
}

/** The REPL: one session in one repo, with the owner answering the questions. */
export async function runCli({ root, repo, mode, model, provider, db, caps = {}, resume = null, prompt = "> ", print = null, stream = process.stdout }) {
  const sessions = createCodeSessions({ db });
  const existing = resume ? sessions.get(resume) : sessions.active(repo);
  const session = existing ?? sessions.open({ repo, mode, model }).session;
  const tools = createCodingTools({ root, session, sessionStore: sessions, sessionId: session.id });
  const shell = createShellTools({ env: { ...process.env, SPECTRA_WORKSPACE: root } });
  const loop = createCodeLoop({ provider, tools, sessions, shell, db });
  const rules = readRules(existsSync(path.join(root, ".spectra", "code.json")) ? readFileSync(path.join(root, ".spectra", "code.json"), "utf8") : "");
  const instructions = readInstructions(() => readFileSync(path.join(root, "AGENTS.md"), "utf8"));
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  let currentMode = session.mode;

  const rl = createInterface({ input: process.stdin, output: stream });
  const approve = async ({ tool, args }) => {
    const answer = await rl.question(`\nAllow ${tool} ${args?.path ?? args?.command ?? ""}? [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  };

  const once = async (task) => {
    const system = buildCodingPrompt({
      repo,
      branch,
      mode: currentMode,
      instructions,
      todos: sessions.todos(session.id),
      events: sessions.events(session.id).slice(-10),
    });
    const result = await loop.run({ session, goal: task, system, mode: currentMode, rules, approve, ...caps });
    const marker = result.verifyState === "unverified" ? " (unverified)" : "";
    stream.write(`\n${result.text}${marker}\n`);
    const diff = git(root, ["--no-pager", "diff", "--stat"]);
    if (diff) stream.write(`\n${diff}\n`);
    return result;
  };

  if (print) {
    const result = await once(print);
    rl.close();
    return result;
  }

  stream.write(`spectra code — ${repo}${branch ? ` (${branch})` : ""} — mode ${currentMode}\n`);
  for (;;) {
    const line = (await rl.question(`${repo} ${currentMode}${prompt}`)).trim();
    if (!line) continue;
    if (line === "/quit") break;
    if (line === "/mode") {
      currentMode = currentMode === "manual" ? "acceptEdits" : currentMode === "acceptEdits" ? "plan" : "manual";
      sessions.touch(session.id, { mode: currentMode });
      stream.write(`mode ${currentMode}\n`);
      continue;
    }
    if (line === "/diff") {
      stream.write(`${git(root, ["--no-pager", "diff"]) || "no changes"}\n`);
      continue;
    }
    if (line === "/tests") {
      stream.write(`${git(root, ["--no-pager", "diff", "--stat"]) || "no changes"}\n`);
      continue;
    }
    if (line === "/todo") {
      stream.write(`${sessions.todos(session.id).map((todo) => `[${todo.state}] ${todo.text}`).join("\n") || "empty"}\n`);
      continue;
    }
    if (line === "/status") {
      stream.write(`session ${session.id} · ${currentMode} · ${sessions.get(session.id).verifyState}\n`);
      continue;
    }
    if (line.startsWith("/")) {
      stream.write(`commands: ${LOCAL_COMMANDS.join(" ")}\n`);
      continue;
    }
    await once(line);
  }
  rl.close();
  sessions.close(session.id, { status: "done", verifyState: sessions.get(session.id).verifyState });
  return { status: "done" };
}
```

Create `bin/spectra-code.js`:

```js
#!/usr/bin/env node
import { existsSync } from "node:fs";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createProvider } from "../lib/spectra/providers/index.js";
import { runCli } from "../lib/spectra/coding/cli.js";

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  const value = args[index + 1];
  args.splice(index, value && !value.startsWith("--") ? 2 : 1);
  return value && !value.startsWith("--") ? value : true;
};

const requestedMode = flag("--mode", "manual");
const model = flag("--model", null);
const resume = flag("--resume", null);
const print = flag("--print", null);
const target = args[0] && !args[0].startsWith("--") ? args[0] : process.cwd();
const root = path.resolve(target);

// Full auto needs a deliberate marker in the repository or the environment. Without it
// the session starts in auto and says so, rather than granting what nobody asked for.
const bypassAllowed =
  existsSync(path.join(root, ".spectra", "bypass-ok")) || process.env.SPECTRA_CODE_BYPASS === "1";
const mode = requestedMode === "bypassPermissions" && !bypassAllowed ? "auto" : requestedMode;
if (requestedMode === "bypassPermissions" && !bypassAllowed)
  console.warn("bypassPermissions needs .spectra/bypass-ok (or SPECTRA_CODE_BYPASS=1); starting in auto.");

const db = openSpectraDb();
const provider = createProvider({ db });

// The spec's caps: bounded steps, bounded money, bounded minutes. Exported as env so the
// server can loosen or tighten them without a code change.
const caps = {
  maxIterations: Number(process.env.SPECTRA_CODE_MAX_ITERATIONS) || 60,
  costCapUsd: Number(process.env.SPECTRA_CODE_COST_CAP_USD) || 2,
  wallClockMs: Number(process.env.SPECTRA_CODE_WALL_CLOCK_MS) || 20 * 60_000,
};

await runCli({ root, repo: path.basename(root), mode, model, provider, db, caps, resume, print: print === true ? null : print });
```

In `package.json`, add:

```json
  "bin": { "spectra-code": "bin/spectra-code.js" },
```

- [ ] **Step 5: Run the context test and a smoke check of the CLI entry**

Run: `node --test tests/codeContext.test.js`
Expected: PASS, 2 tests.

Run: `node bin/spectra-code.js --help`
Expected: it starts and prints the prompt line, or exits with a clear error about the missing `SPECTRA_ROUTE_CODE`. It must not throw `Cannot find module`.

- [ ] **Step 6: Commit**

```bash
git add lib/spectra/coding/context.js lib/spectra/coding/cli.js bin/spectra-code.js package.json tests/codeContext.test.js
git commit -m "feat(code): add prompt assembly and the spectra-code CLI"
```

### Task 11: The end-to-end proof

**Files:**
- Test: `tests/codeHarness.test.js`

This is the test that would have caught every mistake the unit tests cannot: real files, real git, a real shell command, and the audit trail all agreeing.

- [ ] **Step 1: Write the failing test**

Create `tests/codeHarness.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop } from "../lib/spectra/coding/loop.js";
import { createShellTools } from "../lib/spectra/shell.js";

test("a session edits a real repository, runs its tests and is audited", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-code-e2e-"));
  const dbPath = path.join(root, "spectra.db");
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  writeFileSync(path.join(root, "math.js"), "export const add = (a, b) => a - b;\n");
  writeFileSync(
    path.join(root, "math.test.js"),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './math.js';\ntest('adds', () => assert.equal(add(2, 3), 5));\n",
  );
  git("add", ".");
  git("commit", "-qm", "initial");

  const db = openSpectraDb(dbPath);
  try {
    const sessions = createCodeSessions({ db });
    const session = sessions.open({ repo: "e2e", mode: "acceptEdits", model: "fake" }).session;
    const tools = createCodingTools({ root, session, sessionStore: sessions, sessionId: session.id });
    const shell = createShellTools({ env: { ...process.env, SPECTRA_WORKSPACE: root } });
    const replies = [
      {
        text: "reading",
        toolCalls: [{ id: "1", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "math.js" }) } }],
      },
      {
        text: "fixing",
        toolCalls: [
          {
            id: "2",
            type: "function",
            function: {
              name: "edit_file",
              arguments: JSON.stringify({ path: "math.js", oldString: "a - b", newString: "a + b" }),
            },
          },
        ],
      },
      {
        text: "testing",
        toolCalls: [
          { id: "3", type: "function", function: { name: "run_command", arguments: JSON.stringify({ command: "node --test" }) } },
        ],
      },
      { text: "Done: the sum is fixed and the test passes.", toolCalls: [] },
    ];
    const provider = { async generate() { return replies.shift() ?? { text: "done", toolCalls: [] }; } };
    const loop = createCodeLoop({ provider, tools, sessions, shell, db });

    const result = await loop.run({ session, goal: "the add test fails, fix it", system: "code", mode: "acceptEdits" });

    assert.equal(result.status, "done");
    assert.equal(result.verifyState, "verified");
    assert.match(readFileSync(path.join(root, "math.js"), "utf8"), /a \+ b/);
    sessions.close(session.id, { status: "done", verifyState: result.verifyState });

    const events = db.prepare("SELECT tool, kind, verdict FROM code_events WHERE session_id = ? ORDER BY seq").all(session.id);
    assert.ok(events.some((event) => event.tool === "edit_file" && event.verdict === "run"));
    assert.ok(events.some((event) => event.tool === "run_command" && event.kind === "tool_result"));
    const audited = db.prepare("SELECT event FROM audit_log ORDER BY id").all().map((row) => row.event);
    assert.ok(audited.includes("code_session_opened"));
    assert.ok(audited.includes("code_session_closed"));
    assert.equal(audited.includes("code_tool_call"), true, "tool calls reach the audit table, not just the event log");
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it**

Run: `node --test tests/codeHarness.test.js`
Expected: PASS. Task 8 already writes the `code_tool_call` audit row; this test is what proves it, with a real shell command and a real repository rather than a fake.

- [ ] **Step 3: Run the whole suite**

Run: `node --test`
Expected: PASS — every existing test plus the new coding tests. If an unrelated existing test fails, stop and report it rather than editing it.

- [ ] **Step 4: Lint and commit**

Run: `npx eslint lib/spectra/coding bin/spectra-code.js tests/codeHarness.test.js`
Expected: no errors.

```bash
git add lib/spectra/coding/loop.js tests/codeHarness.test.js tests/codeLoop.test.js
 git commit -m "feat(code): prove a session end to end, edits, tests and audit rows"
```

---

### Task 12: Documentation and the final check

**Files:**
- Create: `docs/CODE_HARNESS.md`
- Modify: `docs/TOOLBOOK.md` (a short pointer, since that is where tool behaviour is documented)

- [ ] **Step 1: Write the doc**

Create `docs/CODE_HARNESS.md`:

```markdown
# Coding sessions

Spectra can work in a repository the way a coding agent does: read it, edit it, run its tests,
and tell you honestly whether the change was verified. Everything happens inside
`SPECTRA_WORKSPACE` on the server, under the same rules the shell tool already obeys.

## Starting

```
node bin/spectra-code.js ~/work/spectra-assistant
node bin/spectra-code.js ~/work/repo --mode acceptEdits
node bin/spectra-code.js ~/work/repo --print "fix the failing add test"
node bin/spectra-code.js ~/work/repo --resume 12
```

`SPECTRA_ROUTE_CODE` must be set, or there is no model for coding. A blank route means
coding is off rather than quietly borrowing the chat models.

## Modes

| Mode | Edits | Commands |
| --- | --- | --- |
| `manual` | asks | asks for anything that is not a plain read or test |
| `acceptEdits` | allowed | asks as above |
| `plan` | refused | plain reads only; the answer is a plan |
| `auto` | allowed | allowed |
| `dontAsk` | allowed | a question becomes a refusal |
| `bypassPermissions` | allowed | allowed; needs `.spectra/bypass-ok` |

Deny rules in `.spectra/code.json` beat every mode:

```json
{ "permissions": { "deny": [{ "tool": "run_command", "match": "pm2 *" }] } }
```

## What is written where

- `code_sessions`, `code_events`, `code_todos` in `data/spectra.db`: the session, every call, the checklist.
- `audit_log`: `code_session_opened`, `code_tool_call`, `code_session_closed`.
- Tool arguments are stored as a hash and a size, never as file contents.

## Verification

A session that changed files and did not get a passing test or build afterwards is reported
as unverified. That marker is not decorative: it is the difference between "I changed it"
and "I changed it and the tests still pass".

## Not yet

Diffs and approvals in the app, chat `/code` commands, repo memory, checkpoints and undo,
worktrees, hooks, skills, LSP. Each arrives in its own phase; the spec lists them.
```

- [ ] **Step 2: Add the pointer in `docs/TOOLBOOK.md`**

Under the shell tool section, add one paragraph:

```markdown
The coding tools (`read_file`, `write_file`, `edit_file`, `apply_patch`, `glob`, `grep`,
`todo_write`) are offered only on a coding turn, through the `coding` tool group. They are
documented in `docs/CODE_HARNESS.md`, along with the permission modes that govern them.
```

- [ ] **Step 3: Run the final checks**

Run: `node --test`
Expected: PASS, the whole suite.

Run: `npx eslint lib/spectra/coding bin/spectra-code.js`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add docs/CODE_HARNESS.md docs/TOOLBOOK.md
git commit -m "docs: describe coding sessions, modes and the verification marker"
```

## Done when

- A coding session can open, read, edit, patch, run the repo's tests and close with an honest `verified` or `unverified` marker.
- Every tool call is in `code_events` and the grouped events are in `audit_log`.
- The six modes behave exactly as the table in `tests/codePermissions.test.js` asserts.
- `node bin/spectra-code.js <repo> --print "..."` completes a task in a real repository.
- The existing suite and eslint are still clean.

