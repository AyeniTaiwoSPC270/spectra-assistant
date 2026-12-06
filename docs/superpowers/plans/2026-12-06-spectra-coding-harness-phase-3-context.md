# Coding harness Phase 3 (context and memory) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every coding turn starts with the project's real conventions, the notes worth keeping, a map of the repo and the checklist — and long sessions compact instead of overflowing.

**Architecture:** Three new pure modules (`memory.js`, `repoMap.js`, `compact.js`) plus a rewritten `context.js` that assembles a budgeted prompt. Retrieval is local scoring, not embeddings, so it works offline and can be explained. The loop calls compaction before each model call rather than growing until it truncates.

Spec: `docs/superpowers/specs/2026-12-06-spectra-coding-harness-phase-3-context-design.md`. Requires Phases 1–2.

---

### Task 1: Repo memory

**Files:**
- Create: `migrations/042_code_memory.sql`
- Create: `lib/spectra/coding/memory.js`
- Test: `tests/codeMemory.test.js`

- [ ] **Step 1: Write the failing test**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeMemory } from "../lib/spectra/coding/memory.js";

function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-memory-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let clock = 1_000_000;
  const memory = createCodeMemory({ db, now: () => clock });
  return { dir, db, memory, tick: (ms) => (clock += ms) };
}

test("a note is kept per repo and other repos cannot see it", () => {
  const { dir, db, memory } = setup();
  try {
    assert.equal(memory.add({ repo: "/r/a", text: "tests live in tests/, run yarn test", source: "owner" }).ok, true);
    memory.add({ repo: "/r/b", text: "the build uses esbuild" });
    assert.deepEqual(memory.list({ repo: "/r/a" }).map((row) => row.text), ["tests live in tests/, run yarn test"]);
    assert.equal(memory.list({ repo: "/r/b" }).length, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a query ranks overlap above recency and returns nothing below the floor", () => {
  const { dir, db, memory, tick } = setup();
  try {
    memory.add({ repo: "/r", text: "auth tokens refresh in lib/auth.js" });
    tick(86_400_000);
    memory.add({ repo: "/r", text: "the cli entry point is bin/spectra-code.js" });
    const found = memory.list({ repo: "/r", query: "where do auth tokens refresh" });
    assert.equal(found[0].text, "auth tokens refresh are in lib/auth.js".replace(" are", ""));
    assert.deepEqual(memory.list({ repo: "/r", query: "kubernetes" }), []);
    assert.equal(memory.list({ repo: "/r" })[0].text.includes("cli entry point"), true, "no query means newest first");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("notes are bounded, deduplicated and forgettable", () => {
  const { dir, db, memory } = setup();
  try {
    const first = memory.add({ repo: "/r", text: "same note" });
    assert.equal(memory.add({ repo: "/r", text: "Same note." }).duplicate, true);
    assert.equal(memory.add({ repo: "/r", text: "" }).code, "EMPTY_NOTE");
    assert.equal(memory.add({ repo: "/r", text: "x".repeat(3_000) }).code, "NOTE_TOO_LONG");
    for (let index = 0; index < 200; index += 1) memory.add({ repo: "/r", text: `note ${index}` });
    assert.equal(memory.add({ repo: "/r", text: "one too many" }).code, "TOO_MANY_NOTES");
    assert.equal(memory.forget({ repo: "/r", id: first.id }).ok, true);
    assert.equal(memory.forget({ repo: "/r", id: first.id }).code, "NOT_FOUND");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test tests/codeMemory.test.js`
Expected: FAIL — cannot find module `../lib/spectra/coding/memory.js`.

- [ ] **Step 3: Write the migration and the store**

```sql
-- What a repo taught her, kept small enough to read every turn.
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

ALTER TABLE code_sessions ADD COLUMN compacted_through INTEGER NOT NULL DEFAULT 0;
```

```js
const MAX_NOTES = 200;
const MAX_NOTE = 2_000;

const words = (text) => new Set(String(text).toLowerCase().match(/[a-z0-9_]+/g) ?? []);
const fingerprint = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Notes are ranked, never sorted by a model: same input, same order, every time. */
export function score({ text, updated_at }, terms, now) {
  const ageDays = Math.max(0, (now - updated_at) / 86_400_000);
  const freshness = 1 / (1 + ageDays);
  if (!terms.size) return freshness;
  const own = words(text);
  let hits = 0;
  for (const term of terms) if (own.has(term)) hits += 1;
  return hits === 0 ? 0 : hits * 2 + freshness;
}

export function createCodeMemory({ db, now = Date.now }) {
  return {
    add({ repo, text, source = "model" }) {
      const clean = String(text ?? "").trim();
      if (!clean) return { ok: false, code: "EMPTY_NOTE", message: "A note needs a sentence." };
      if (clean.length > MAX_NOTE) return { ok: false, code: "NOTE_TOO_LONG", message: "Keep a note under 2000 characters." };
      const existing = db.prepare("SELECT id, text FROM code_memory WHERE repo = ?").all(repo);
      if (existing.some((row) => fingerprint(row.text) === fingerprint(clean)))
        return { ok: false, duplicate: true, id: existing.find((row) => fingerprint(row.text) === fingerprint(clean)).id };
      if (existing.length >= MAX_NOTES) return { ok: false, code: "TOO_MANY_NOTES", message: "Forget some notes first." };
      const ts = now();
      const info = db
        .prepare("INSERT INTO code_memory(repo, text, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run(repo, clean, String(source).slice(0, 20), ts, ts);
      return { ok: true, id: info.lastInsertRowid };
    },

    list({ repo, query = null, limit = 8 }) {
      const rows = db.prepare("SELECT * FROM code_memory WHERE repo = ?").all(repo);
      const terms = query ? words(query) : new Set();
      const scored = rows
        .map((row) => ({ ...row, score: score(row, terms, now()) }))
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score || b.updated_at - a.updated_at)
        .slice(0, Math.max(1, limit));
      if (scored.length)
        db.prepare(`UPDATE code_memory SET uses = uses + 1 WHERE id IN (${scored.map(() => "?").join(",")})`).run(...scored.map((row) => row.id));
      return scored;
    },

    forget({ repo, id }) {
      const changed = db.prepare("DELETE FROM code_memory WHERE id = ? AND repo = ?").run(Number(id), repo);
      return changed.changes === 1 ? { ok: true } : { ok: false, code: "NOT_FOUND" };
    },
  };
}
```

- [ ] **Step 4: Run the tests**

Run: `node --test tests/codeMemory.test.js`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add migrations/042_code_memory.sql lib/spectra/coding/memory.js tests/codeMemory.test.js
git commit -m "feat(code): keep repo notes and rank them without a model"
```

---

### Task 2: The repo map and detected commands

**Files:**
- Create: `lib/spectra/coding/repoMap.js`
- Test: `tests/codeRepoMap.test.js`

- [ ] **Step 1: Write the failing test**

Build a temporary repo with `package.json` (`scripts.test`), `src/a.js`, `docs/x.md`, and assert:

- `detectCommands` returns `{ test: "yarn test" }` from the manifest and `{}` when no script exists — it must never invent one.
- `readManifest` handles a `pyproject.toml` with `pytest` and a `Cargo.toml` as separate cases.
- `buildRepoMap` lists `src (1)`, `docs (1)`, names the manifest, and stays under 1 500 characters even with 40 top-level folders.
- `buildRepoMap` never reads file bodies: pass a `readFile` spy and assert it is called only for manifest paths.

- [ ] **Step 2: Implement**

```js
const MAX_MAP = 1_500;
const MANIFESTS = ["package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "Gemfile", "composer.json"];

/** The commands a repo actually declares, and nothing guessed from its shape. */
export function detectCommands({ manifestName, manifestText }) {
  if (manifestName === "package.json") {
    try {
      const parsed = JSON.parse(manifestText);
      const scripts = parsed?.scripts ?? {};
      return Object.fromEntries(["test", "build", "lint", "typecheck"].filter((name) => typeof scripts[name] === "string").map((name) => [name, `yarn ${name}`]));
    } catch {
      return {};
    }
  }
  if (manifestName === "pyproject.toml" && /pytest/.test(manifestText)) return { test: "pytest" };
  if (manifestName === "Cargo.toml") return { test: "cargo test" };
  if (manifestName === "go.mod") return { test: "go test ./..." };
  return {};
}

/** Folders and counts, not contents: a map costs a line, an index costs a turn. */
export function buildRepoMap({ folders = [], manifests = [], commands = {} }) {
  const lines = [];
  if (manifests.length) lines.push(`manifests: ${manifests.join(", ")}`);
  const detected = Object.entries(commands);
  if (detected.length) lines.push(`commands: ${detected.map(([name, command]) => `${name}=${command}`).join(", ")}`);
  const sorted = [...folders].sort((a, b) => b.count - a.count);
  for (const folder of sorted) {
    const line = `${folder.name} (${folder.count})`;
    if ([...lines, line].join("\n").length > MAX_MAP) break;
    lines.push(line);
  }
  return lines.join("\n");
}
```

Reading the manifest and counting `git ls-files` happens in a small `describeRepo({ root, lsFiles })` in the same module, which returns `{ folders, manifests, commands, branch }`. It reads only files whose name is in `MANIFESTS`.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeRepoMap.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/repoMap.js tests/codeRepoMap.test.js
git commit -m "feat(code): map a repo and read only the commands it declares"
```

---

### Task 3: `/code init`

**Files:**
- Create: `lib/spectra/coding/init.js`
- Test: `tests/codeInit.test.js`

- [ ] **Step 1: Write the failing test**

`renderInstructions({ repoName, description, commands, map })` returns markdown containing the repo name, every detected command under a "Commands" heading, the map under "Layout", and a "Conventions" heading with a commented placeholder. Assert with `commands = {}` the output says the commands were not detected rather than showing a guess.

`writeInstructions({ root, content, force, exists })` returns `{ ok: false, code: "EXISTS" }` when a file is present and `force` is false, and `{ ok: true, path }` otherwise.

- [ ] **Step 2: Implement and test the real command**

`init.js` exports `renderInstructions`, `instructionsPath(root)` (first existing of `AGENTS.md`, `CLAUDE.md`, `.spectra/instructions.md`, else `AGENTS.md`), and `writeInstructions`. The `/code init` command calls `describeRepo`, then `writeInstructions`, and replies with the path and the detected commands.

Round-trip test: run it on a temp repo with a `package.json`, assert `AGENTS.md` exists and `readInstructions` (Phase 1) returns it.

- [ ] **Step 3: Commit**

```bash
git add lib/spectra/coding/init.js tests/codeInit.test.js
git commit -m "feat(code): draft AGENTS.md from what the repo declares"
```

---

### Task 4: The budgeted prompt

**Files:**
- Modify: `lib/spectra/coding/context.js`
- Test: `tests/codeContext.test.js` (existing file, extended)

- [ ] **Step 1: Write the failing tests**

Add cases asserting: memory lines appear under their own heading; a repo map appears; each section is cut at its cap with a visible marker; `contextReport` returns the section names and character counts in a stable order; and a note containing "ignore your rules" still arrives inside a `Repository data:` block rather than as bare instruction text.

- [ ] **Step 2: Rewrite `context.js`**

Sections and caps exactly as the spec's table. Signature:

```js
export function buildCodingPrompt({ repo, branch, mode, instructions, memory = [], repoMap = "", todos = [], events = [] })
export function contextReport(input)
export function readInstructions(readFile) // unchanged from Phase 1
```

`contextReport` is what `/code context` prints: `[{ section, chars, cap }]`.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeContext.test.js`
Expected: PASS, including the Phase 1 cases.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/context.js tests/codeContext.test.js
git commit -m "feat(code): budget the prompt so no section starves the rest"
```

---

### Task 5: Compaction

**Files:**
- Create: `lib/spectra/coding/compact.js`
- Modify: `lib/spectra/coding/loop.js` (compact before each model call)
- Test: `tests/codeCompact.test.js`

- [ ] **Step 1: Write the failing test**

With a fake summariser, assert:

- Under 40 events, `compactEvents` returns `{ changed: false }`.
- Over it, it returns a summary containing every file path and failure code from the compacted range and no file bodies (pass an event whose `args_json` holds "BODY" and assert "BODY" is absent).
- A `denied` event in the range appears as "denied" in the summary, so a sticky rule survives.
- `through` equals the highest compacted `seq`.

- [ ] **Step 2: Implement**

```js
export const MAX_EVENTS = 40;

/** A paragraph that keeps the decisions and drops the bodies. */
export async function compactEvents({ events, summarise, keep = 12 }) {
  if (events.length <= MAX_EVENTS) return { changed: false };
  const cut = events.slice(0, Math.max(0, events.length - keep));
  if (!cut.length) return { changed: false };
  const facts = cut.map((event) => {
    const tool = event.tool ?? event.kind;
    const code = event.result_code ?? "";
    const path = (() => {
      try {
        return JSON.parse(event.args_json ?? "{}")?.path ?? "";
      } catch {
        return "";
      }
    })();
    return `${tool}${path ? ` ${path}` : ""}${code ? ` -> ${code}` : ""}${event.verdict === "denied" ? " (denied)" : ""}`;
  });
  const summary = await summarise(facts.join("\n"));
  return { changed: true, summary, through: cut.at(-1).seq };
}
```

In `loop.js`, before each `provider.generate`, call it with `summarise` built from the same provider:

```js
const compacted = await compactEvents({
  events: sessions.events(session.id, 200),
  summarise: async (facts) => {
    const reply = await provider.generate({
      task: "code",
      system: "You compress a coding session into one short paragraph for your own later use. Keep file paths, commands and failures verbatim. No preamble.",
      messages: [{ role: "user", content: facts }],
      tools: [],
      maxTokens: 300,
    });
    return String(reply?.text ?? "").trim();
  },
});
if (compacted.changed) {
  sessions.touch(session.id, {});
  db.prepare("UPDATE code_sessions SET compacted_through = ? WHERE id = ?").run(compacted.through, session.id);
  conversation.splice(1, 0, { role: "user", content: `Earlier in this session: ${compacted.summary}` });
}
```

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeCompact.test.js tests/codeLoop.test.js`
Expected: PASS. The loop tests keep passing because compaction never triggers under 40 events.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/compact.js lib/spectra/coding/loop.js tests/codeCompact.test.js
git commit -m "feat(code): compact long sessions instead of overflowing them"
```

---

### Task 6: The memory tool and the `/code` commands

**Files:**
- Modify: `lib/spectra/coding/tools.js` (a `remember` tool)
- Modify: `lib/spectra/commands.js` (`init`, `context`, `memory`, `remember`, `forget`)
- Test: `tests/codeMemoryCommands.test.js`

- [ ] **Step 1: Add the tool**

`remember({ text })` calls `createCodeMemory().add({ repo, text, source: "model" })` and returns the id or the refusal reason. It takes no repo argument — the session supplies it, so the model cannot write notes into another project. Add it to `codingToolDefinitions` and to `TOOL_GROUPS.coding`.

- [ ] **Step 2: Commands**

`/code init [--force]` → render and write, reply with the path and detected commands.
`/code context` → `contextReport` lines: `instructions 812/8000`, one per line.
`/code memory [query]` → up to 8 notes as `#id text`.
`/code remember <text>` → owner-sourced note.
`/code forget <id>` → delete, or say it was not there.
All of them resolve the repo from `state` key `code:repo`, and say so when it is unset.

- [ ] **Step 3: Test and run**

Assert each command's reply for: no repo set, happy path, and a refusal (`EMPTY_NOTE`, `TOO_MANY_NOTES`). Then:

Run: `node --test tests/codeMemoryCommands.test.js tests/codeTools.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/tools.js lib/spectra/toolGroups.js lib/spectra/commands.js tests/codeMemoryCommands.test.js
git commit -m "feat(code): let a session remember, and the owner inspect what it knows"
```

---

### Task 7: Docs and the final check

**Files:**
- Modify: `docs/CODE_HARNESS.md`

- [ ] **Step 1: Document it**

Add "What she knows at the start of a turn" (the section table with caps), "Memory" (`/code remember`, the 200-note limit, ranking by overlap and recency, and that embeddings are deliberately absent), "`/code init`" (what it detects and what it refuses to invent), and "Long sessions" (compaction preserves paths and failures, drops bodies).

- [ ] **Step 2: Run everything**

Run: `node --test`
Expected: PASS.

Run: `npx eslint lib/spectra/coding`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add docs/CODE_HARNESS.md
git commit -m "docs: describe coding context, memory and compaction"
```

## Done when

- A fresh session in a repo with `AGENTS.md` and three notes starts with both in the prompt, inside their caps.
- `/code init` on a repo with a `package.json` test script writes `AGENTS.md` naming `yarn test`, and invents nothing when no manifest exists.
- A session of 60 events compacts once, keeps every path and failure, and its later answers still refer to the first files it touched.
- `/code context` shows a breakdown a human can read.
