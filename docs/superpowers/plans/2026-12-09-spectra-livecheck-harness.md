# Spectra Livecheck Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A repeatable command, `node scripts/livecheck.js`, that runs every Spectra tool for real and records PASS, FAIL, SKIPPED, UNPROBED or STALE for each, plus a guided walk through the checks only the owner can run.

**Architecture:** The tool-module wiring in `tests/fixtures/allTools.js` moves into `lib/spectra/toolRegistry.js` so tests and the harness share one builder. The harness builds a *reference* registry (dummy keys, offline) to know the full tool surface, and a *live* registry (real keys, real `fetch`, temp database) to execute probes. Probes are data; a gate decides what may run; a runner executes, times out and redacts; a reporter writes a table, markdown and JSON.

**Tech Stack:** Node 24, ESM, `node:test`, `node:util` `parseArgs`, `node:readline`, better-sqlite3 (through `openSpectraDb`), zod (already used by tools).

**Spec:** `docs/superpowers/specs/2026-12-09-spectra-livecheck-harness-design.md`

## Global Constraints

- Never in any tier: payments or card data, messaging anyone but the owner, loosening Control ceilings (shell, push, logged-in browser and self-change stay at Ask for Spectra herself).
- Live and read-only by default; writes, sends and spend are explicit opt-in (`--writes`).
- Never print a key, token, message body or message preview; names, counts, ids and timings only. All output goes through the redactor.
- Per-tool timeout 30 s by default. Per-host fetch ceiling 40 calls per run. Image generation and music: one call each per run.
- The harness never opens the live database. It always works on a temp database; `--db-copy <file>` seeds the temp database from a backup file the owner names.
- A registered tool with no probe is UNPROBED, and a probe for an unregistered tool is STALE. Both make the run exit non-zero, as does any FAIL. SKIPPED does not.
- Kotlin and the app are out of scope here. No new npm dependency.
- Commit messages say what changed and why. End each with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Shell on this PC is Git Bash. Write multi-line node to files, never inline `node -e` with quotes. Run test files by name or shell glob, never `node --test tests/`. The full suite is slow; run only the files named in each task, and the full suite once at the end in three parts with `--test-reporter=tap`.

## Deviations from the spec (decided while planning)

- **No `--tier` flag.** Tier 1 always runs; `--writes` adds tier 2; `--manual` runs tier 3. The tiers are the same, the flags are simpler.
- **Temp database only.** The spec allowed a copy of the live DB behind `--live-ok`. The plan removes the live-DB path entirely: safer, and tier 2 needs nothing else.
- **No per-probe `needs` list.** The reference-versus-live comparison already says "not registered with the keys set here", which is the same fact without a second list to maintain.
- **Tier 1b (`--chat`) is not in this plan.** It needs the live chat API contract and a model-call budget, neither of which has been read yet. Add it as its own small plan after the first report, if wanted.
- **Residual tools are finished in Task 8** with a `--describe` loop, because their argument shapes (for example `make_slides`, `create_agent`, `add_watcher`) were not read while planning.
- Tools that depend on the paired phone or on file conversion are listed as DEFERRED (reported SKIPPED with the sub-project that owns them), not silently skipped.

## File Structure

| File | Responsibility |
|---|---|
| `lib/spectra/toolRegistry.js` (create) | `buildToolRegistry({ env, lookup, seedDb })`: wires every tool module on a temp DB and workspace; `executeTool`, `names`, `moduleOf`, `definitions`, `close`. Exports `BASE_ENV`, `ALL_KEYS`, `PUBLIC_LOOKUP`. |
| `tests/fixtures/allTools.js` (modify) | Thin wrapper over the registry, same exports and return shape as today. |
| `scripts/livecheck/safety.js` (create) | `NEVER_RUN`, `DEFERRED`, `gate()`. |
| `scripts/livecheck/run.js` (create) | `plan()`, `runRow()`, `withTimeout()`, `makeRedactor()`, `STATUS`. |
| `scripts/livecheck/expect.js` (create) | Small result checkers used by probes. |
| `scripts/livecheck/budget.js` (create) | `installFetchBudget()`: per-host call counter and ceiling. |
| `scripts/livecheck/report.js` (create) | `summarise`, `renderTable`, `renderMarkdown`, `diffReports`, `exitCode`. |
| `scripts/livecheck/manual.js` (create) | `parseChecklists()` and the interactive walk. |
| `scripts/livecheck/probes/tier1.js`, `tier2.js`, `index.js` (create) | Probe data. |
| `scripts/livecheck.js` (create) | CLI: `main(argv, io)`. |
| `tests/livecheck*.test.js` (create) | One test file per unit above. |
| `docs/audit/livecheck-<date>.md/.json` (create, Task 9) | The first report. |

---

### Task 1: Share the tool registry between tests and the harness

**Files:**
- Create: `lib/spectra/toolRegistry.js`
- Modify: `tests/fixtures/allTools.js` (whole file becomes a wrapper)
- Test: `tests/toolRegistry.test.js`

**Interfaces:**
- Consumes: the module constructors already imported by `tests/fixtures/allTools.js`; `executeAction` and `actionSchemas` from `lib/spectra/actions.js`.
- Produces (used by every later task):
  - `buildToolRegistry({ env, lookup, seedDb }) => { db, dir, workspace, timezone, whatsapp, telegram, sources, definitions(), names(), moduleOf(name), executeTool(name, args), close() }`
  - `definitions()` returns `[{ file, definition }]`; `names()` returns `Set<string>`; `moduleOf(name)` returns the file name or `null`; `executeTool` returns the tool's `{ ok, ... }` result (a promise).
  - `BASE_ENV`, `ALL_KEYS`, `PUBLIC_LOOKUP` re-exported by the fixture unchanged.

- [ ] **Step 0: Set up an isolated branch**

Use `superpowers:using-git-worktrees` to create `../spectra-livecheck` on a new branch `feat/livecheck-harness` from `main`, then bring the two docs commits over:

```bash
git cherry-pick 3d86ec9
git log --oneline -3
```

If the plan file commit exists on `fix/group-manners` as well, cherry-pick it too. Every later step runs inside that worktree. (`config.env` and `node_modules` are not in git: copy `config.env` in and run `yarn install --frozen-lockfile` if the worktree has no `node_modules`.)

- [ ] **Step 1: Write the failing test**

```js
// tests/toolRegistry.test.js
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { ALL_KEYS, BASE_ENV, PUBLIC_LOOKUP, buildToolRegistry } from "../lib/spectra/toolRegistry.js";
import { openSpectraDb } from "../lib/spectra/db.js";

test("the registry works on a temp database, never the default one", () => {
  const kit = buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP });
  try {
    assert.ok(path.resolve(kit.db.name).startsWith(path.resolve(os.tmpdir())), kit.db.name);
    assert.ok(path.resolve(kit.workspace).startsWith(path.resolve(os.tmpdir())), kit.workspace);
  } finally {
    kit.close();
  }
});

test("names and moduleOf cover the whole surface, with every key set", () => {
  const kit = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  try {
    const names = kit.names();
    assert.ok(names.size >= 140, `got ${names.size}`);
    assert.equal(kit.moduleOf("get_weather"), "toolbelt.js");
    assert.equal(kit.moduleOf("remember"), "actions.js");
    assert.equal(kit.moduleOf("no_such_tool"), null);
  } finally {
    kit.close();
  }
});

test("executeTool reaches module tools, action tools, and refuses unknown names cleanly", async () => {
  const kit = buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP });
  try {
    const listed = await kit.executeTool("settings_list", {});
    assert.equal(typeof listed.ok, "boolean");
    const action = await kit.executeTool("usage_status", {});
    assert.equal(action.ok, true);
    const unknown = await kit.executeTool("no_such_tool", {});
    assert.deepEqual({ ok: unknown.ok, code: unknown.code }, { ok: false, code: "NO_EXECUTOR" });
  } finally {
    kit.close();
  }
});

test("seedDb copies an existing database into the temp one", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "livecheck-seed-"));
  const seed = path.join(dir, "seed.db");
  const source = openSpectraDb(seed);
  const tables = source.prepare("select count(*) c from sqlite_master where type='table'").get().c;
  source.close();
  const kit = buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP, seedDb: seed });
  try {
    const copied = kit.db.prepare("select count(*) c from sqlite_master where type='table'").get().c;
    assert.equal(copied, tables);
    assert.notEqual(path.resolve(kit.db.name), path.resolve(seed));
  } finally {
    kit.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/toolRegistry.test.js`
Expected: FAIL, `Cannot find module '../lib/spectra/toolRegistry.js'`.

- [ ] **Step 3: Create the registry by moving the fixture body**

Create `lib/spectra/toolRegistry.js`. Copy the import block, `BASE_ENV`, `PUBLIC_LOOKUP`, `ALL_KEYS`, `fakeTransport` and the body of `buildAllTools` from `tests/fixtures/allTools.js` verbatim, then change only the following:

1. Add imports `copyFileSync` (from `node:fs`) and `import { executeAction, actionSchemas } from "./actions.js";` (the file already imports `actionTools` from `./actions.js`; merge into one import). Fix relative paths: the module imports become `./db.js`, `./actions.js`, `./agents.js` and so on (drop the `../../lib/spectra/` prefix).
2. Rename the function and give it the new signature:

```js
export function buildToolRegistry({ env = BASE_ENV, lookup, seedDb = null } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-registry-"));
  const dbPath = path.join(dir, "spectra.db");
  if (seedDb) copyFileSync(seedDb, dbPath);
  const db = openSpectraDb(dbPath);
  const workspace = path.join(dir, "workspace");
  const fullEnv = { ...env, SPECTRA_WORKSPACE: workspace };
  const timezone = fullEnv.TIMEZONE || "Africa/Lagos";
```

3. Replace every `lookup: PUBLIC_LOOKUP` inside the body with `lookup` (an `undefined` value falls back to each module's own default resolver). `PUBLIC_LOOKUP` stays exported for tests.
4. Replace the returned object with:

```js
  const definitions = () =>
    sources.flatMap(({ file, source }) => (source?.toolDefinitions || []).map((definition) => ({ file, definition })));
  const index = new Map();
  for (const { file, definition } of definitions()) index.set(definition.function.name, file);

  return {
    db,
    dir,
    workspace,
    timezone,
    whatsapp,
    telegram,
    sources,
    definitions,
    names: () => new Set(index.keys()),
    moduleOf: (name) => index.get(name) ?? null,
    async executeTool(name, args) {
      const owner = sources.find(
        ({ source }) => source?.execute && (source.toolDefinitions || []).some((d) => d.function.name === name),
      );
      if (owner) return owner.source.execute(name, args);
      if (Object.hasOwn(actionSchemas, name))
        return executeAction({ db, name, args, now: Date.now(), timezone, contacts: [], mail: null });
      return { ok: false, code: "NO_EXECUTOR", message: `Nothing here runs ${name}.` };
    },
    close() {
      try {
        db.close();
      } catch {
        // Already closed.
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
```

Keep `export const BASE_ENV`, `export const PUBLIC_LOOKUP`, `export const ALL_KEYS` exactly as they are in the fixture.

- [ ] **Step 4: Make the fixture a wrapper**

Replace the entire contents of `tests/fixtures/allTools.js` with:

```js
/**
 * Builds every tool module the runtime wires up, with injected fakes, so tests can
 * reason about the whole tool surface at once. The wiring lives in
 * lib/spectra/toolRegistry.js so the live check (scripts/livecheck.js) shares it.
 * Nothing here touches the network or a real chat: every link check sees one public address.
 */
import { BASE_ENV, ALL_KEYS, PUBLIC_LOOKUP, buildToolRegistry } from "../../lib/spectra/toolRegistry.js";

export { BASE_ENV, ALL_KEYS, PUBLIC_LOOKUP };

export function buildAllTools(env = BASE_ENV) {
  return buildToolRegistry({ env, lookup: PUBLIC_LOOKUP });
}
```

- [ ] **Step 5: Check who else imports the fixture, then run the tests**

Run: `grep -rln "fixtures/allTools" tests`
Then: `node --test tests/toolRegistry.test.js tests/toolSurface.test.js tests/toolFaults.test.js`
Expected: all PASS (`toolFaults` takes a few minutes). Any other file the grep lists must also be run and pass.

- [ ] **Step 6: Commit**

```bash
git add lib/spectra/toolRegistry.js tests/fixtures/allTools.js tests/toolRegistry.test.js
git commit -m "refactor(tools): share one tool-registry builder between tests and the live check

The wiring of every tool module lived only in a test fixture. The live check needs the same wiring with real keys and a real fetch, so it moves to lib/spectra/toolRegistry.js (with executeTool, names and moduleOf) and the fixture becomes a wrapper with the same exports. The registry always uses a temp database and workspace, so nothing built from it can touch live data.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The safety gate

**Files:**
- Create: `scripts/livecheck/safety.js`
- Test: `tests/livecheckSafety.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks at runtime (names are plain strings).
- Produces:
  - `NEVER_RUN: Map<string, string>` tool name to reason.
  - `DEFERRED: Map<string, string>` tool name to "sub-project N: why".
  - `gate({ probe, writes }) => { run: true } | { run: false, reason: string }`. A probe is `{ tool, tier: 1 | 2, ... }`.

- [ ] **Step 1: Write the failing test**

```js
// tests/livecheckSafety.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { DEFERRED, NEVER_RUN, gate } from "../scripts/livecheck/safety.js";

test("tier 1 probes always run", () => {
  assert.deepEqual(gate({ probe: { tool: "get_weather", tier: 1 }, writes: false }), { run: true });
});

test("tier 2 probes need --writes", () => {
  assert.equal(gate({ probe: { tool: "add_goal", tier: 2 }, writes: false }).run, false);
  assert.match(gate({ probe: { tool: "add_goal", tier: 2 }, writes: false }).reason, /--writes/);
  assert.deepEqual(gate({ probe: { tool: "add_goal", tier: 2 }, writes: true }), { run: true });
});

test("a never-run tool is refused even with --writes and a probe", () => {
  const verdict = gate({ probe: { tool: "post_message", tier: 2 }, writes: true });
  assert.equal(verdict.run, false);
  assert.match(verdict.reason, /never run/);
});

test("the never-run list covers every way to reach another person, spend autonomously, or loosen a ceiling", () => {
  for (const tool of [
    "post_message", "send_audio", "react_to_message", "send_sticker", "post_status", "set_profile_picture",
    "answer_guest_request", "send_task_result", "block_guest", "unblock_guest", "delete_message",
    "git_push", "browse_act", "show_desktop", "hide_desktop", "mellow_command", "todo_add",
    "start_goal", "pause_run", "resume_run", "cancel_run", "run_routine", "delegate_tasks",
  ])
    assert.ok(NEVER_RUN.has(tool), `${tool} must be on the never-run list`);
});

test("no tool is on both lists, and every reason is a sentence", () => {
  for (const tool of NEVER_RUN.keys()) assert.equal(DEFERRED.has(tool), false, tool);
  for (const reason of [...NEVER_RUN.values(), ...DEFERRED.values()]) assert.ok(reason.length >= 10, reason);
  for (const reason of DEFERRED.values()) assert.match(reason, /^sub-project \d: /);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/livecheckSafety.test.js`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write the gate**

```js
// scripts/livecheck/safety.js
/**
 * What the live check may never do, and what it leaves to another sub-project.
 * This is enforced by code: a probe for a never-run tool is ignored, and a test fails
 * if one is written.
 */

export const NEVER_RUN = new Map([
  // Reaches a chat. The harness may only ever talk to the owner, and only by hand in tier 3.
  ["post_message", "sends text to a chat or number"],
  ["send_audio", "delivers audio to a chat"],
  ["react_to_message", "reacts in a chat"],
  ["send_sticker", "sends a sticker to a chat"],
  ["post_status", "posts a WhatsApp status others see"],
  ["set_profile_picture", "changes the public profile picture"],
  ["answer_guest_request", "replies to another person"],
  ["send_task_result", "delivers a task result to a chat"],
  ["send_toolbook", "delivers a file to the owner's chat"],
  ["speak_reply", "speaks through a live transport"],
  ["save_sticker", "needs a sticker someone actually sent"],
  // Acts on other people.
  ["block_guest", "changes another person's access"],
  ["unblock_guest", "changes another person's access"],
  ["delete_message", "deletes a message in a real chat"],
  // Control ceilings stay where the owner put them.
  ["git_push", "push stays at Ask"],
  ["browse_act", "the logged-in browser stays at Ask"],
  ["hand_off", "opens a live handoff for the owner"],
  ["show_desktop", "opens the remote desktop, whose viewer has no password"],
  ["hide_desktop", "closes the remote desktop"],
  ["mellow_command", "runs a legacy plugin by name"],
  ["todo_add", "writes to the owner's real Todoist"],
  // Starts or steers autonomous work that spends model budget.
  ["start_goal", "starts autonomous work that spends model budget"],
  ["pause_run", "steers autonomous work"],
  ["resume_run", "steers autonomous work"],
  ["cancel_run", "steers autonomous work"],
  ["run_routine", "starts autonomous work that spends model budget"],
  ["create_routine", "saves autonomous work the owner has not seen"],
  ["save_routine_from_run", "saves autonomous work the owner has not seen"],
  ["delete_routine", "removes a routine the owner made"],
  ["delegate_tasks", "starts workers that spend model budget"],
  ["write_document", "needs a model call, which the chat tier covers"],
  ["revise_document", "needs a model call, which the chat tier covers"],
  // Paid per run.
  ["instagram_posts", "an Apify actor, paid per run"],
  ["tiktok_posts", "an Apify actor, paid per run"],
  ["x_posts", "an Apify actor, paid per run"],
  ["maps_places", "an Apify actor, paid per run"],
  ["apify_run", "an Apify actor, paid per run"],
]);

export const DEFERRED = new Map([
  ["phone_calendar", "sub-project 4: needs the paired phone; walked in tier 3"],
  ["phone_contacts", "sub-project 4: needs the paired phone; walked in tier 3"],
  ["phone_notifications", "sub-project 4: needs the paired phone; walked in tier 3"],
  ["phone_set_alarm", "sub-project 4: alarms are built and tested there"],
  ["phone_text_draft", "sub-project 4: needs the paired phone; walked in tier 3"],
  ["convert_document", "sub-project 3: conversion has its own format matrix"],
  ["convert_image", "sub-project 3: conversion has its own format matrix"],
]);

/** Decide whether a probe may run. Tier 1 is read-only; tier 2 needs the owner's --writes. */
export function gate({ probe, writes }) {
  if (NEVER_RUN.has(probe.tool)) return { run: false, reason: `never run: ${NEVER_RUN.get(probe.tool)}` };
  if (probe.tier === 2 && !writes) return { run: false, reason: "needs --writes" };
  return { run: true };
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `node --test tests/livecheckSafety.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/livecheck/safety.js tests/livecheckSafety.test.js
git commit -m "feat(livecheck): a safety gate that decides what the live check may run

Tools that reach other people, steer autonomous work or sit at an Ask ceiling are on a never-run list that a probe cannot override; tier 2 needs an explicit --writes. Tools owned by later sub-projects are deferred by name so the gap is visible in the report.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The runner (plan, execute, time out, redact)

**Files:**
- Create: `scripts/livecheck/run.js`, `scripts/livecheck/expect.js`, `scripts/livecheck/budget.js`
- Test: `tests/livecheckRun.test.js`

**Interfaces:**
- Consumes: `gate`, `NEVER_RUN`, `DEFERRED` from Task 2; a registry-shaped `kit` with `executeTool(name, args)` and `workspace` from Task 1.
- Produces:
  - `STATUS = { PASS, FAIL, SKIPPED, UNPROBED, STALE }` (strings of the same name).
  - `plan({ reference: Set<string>, live: Set<string>, probes, writes }) => Row[]` where a row is `{ tool, status?, reason?, probe? }`. A row with `probe` is runnable; a row with `status` is final.
  - `runRow({ row, kit, timeoutMs, redact }) => Promise<{ tool, status, ms, note }>`.
  - `withTimeout(ms, promise)`; `makeRedactor(env) => (text) => text`.
  - Probe shape: `{ tool, tier, args: object | (kit) => object, expect: (result) => boolean, setup?: (kit) => void, cleanup?: (result) => [{ tool, args }], timeoutMs? }`.
  - `expect.js`: `okResult`, `hasText(re)`, `cleanAnswer`, `gotFile(format)`.
  - `budget.js`: `installFetchBudget({ maxPerHost, target }) => { counts, restore() }`.

- [ ] **Step 1: Write the failing tests**

```js
// tests/livecheckRun.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { STATUS, makeRedactor, plan, runRow, withTimeout } from "../scripts/livecheck/run.js";
import { cleanAnswer, gotFile, hasText, okResult } from "../scripts/livecheck/expect.js";
import { installFetchBudget } from "../scripts/livecheck/budget.js";

const ref = new Set(["a", "b", "c", "post_message", "phone_set_alarm"]);

test("plan: a registered tool with no probe is UNPROBED", () => {
  const rows = plan({ reference: new Set(["a", "b"]), live: new Set(["a", "b"]), probes: [{ tool: "a", tier: 1 }], writes: false });
  assert.deepEqual(rows.find((r) => r.tool === "b"), { tool: "b", status: STATUS.UNPROBED, reason: "no probe" });
});

test("plan: a probe for an unregistered tool is STALE", () => {
  const rows = plan({ reference: new Set(["a"]), live: new Set(["a"]), probes: [{ tool: "a", tier: 1 }, { tool: "gone", tier: 1 }], writes: false });
  assert.equal(rows.find((r) => r.tool === "gone").status, STATUS.STALE);
});

test("plan: a tool missing from the live registry is SKIPPED for its key, not failed", () => {
  const rows = plan({ reference: new Set(["a"]), live: new Set(), probes: [{ tool: "a", tier: 1 }], writes: false });
  assert.equal(rows[0].status, STATUS.SKIPPED);
  assert.match(rows[0].reason, /not registered with the keys set here/);
});

test("plan: never-run and deferred tools are SKIPPED with their reason, even with a probe", () => {
  const rows = plan({
    reference: ref,
    live: ref,
    probes: [{ tool: "a", tier: 1 }, { tool: "b", tier: 1 }, { tool: "c", tier: 1 }, { tool: "post_message", tier: 2 }],
    writes: true,
  });
  const post = rows.find((r) => r.tool === "post_message");
  assert.equal(post.status, STATUS.SKIPPED);
  assert.match(post.reason, /never run/);
  const alarm = rows.find((r) => r.tool === "phone_set_alarm");
  assert.equal(alarm.status, STATUS.SKIPPED);
  assert.match(alarm.reason, /sub-project 4/);
});

test("plan: tier 2 probes are SKIPPED without --writes and runnable with it", () => {
  const probes = [{ tool: "a", tier: 2 }];
  const off = plan({ reference: new Set(["a"]), live: new Set(["a"]), probes, writes: false });
  assert.equal(off[0].status, STATUS.SKIPPED);
  const on = plan({ reference: new Set(["a"]), live: new Set(["a"]), probes, writes: true });
  assert.ok(on[0].probe && !on[0].status);
});

const redact = makeRedactor({ BRAVE_API_KEY: "sk-super-secret-value", HOME_CITY: "Lagos", SHORT_TOKEN: "abc" });

test("runRow: PASS when the answer matches, with timing", async () => {
  const kit = { executeTool: async () => ({ ok: true, text: "26°C" }) };
  const out = await runRow({ row: { tool: "t", probe: { tool: "t", tier: 1, args: {}, expect: hasText(/°C/) } }, kit, timeoutMs: 1000, redact });
  assert.equal(out.status, STATUS.PASS);
  assert.equal(typeof out.ms, "number");
});

test("runRow: FAIL on a wrong answer, a throw and a timeout, never a crash", async () => {
  const expectOk = { tool: "t", tier: 1, args: {}, expect: okResult };
  const wrong = await runRow({ row: { tool: "t", probe: expectOk }, kit: { executeTool: async () => ({ ok: false, code: "UPSTREAM", message: "down" }) }, timeoutMs: 1000, redact });
  assert.equal(wrong.status, STATUS.FAIL);
  assert.match(wrong.note, /UPSTREAM/);
  const threw = await runRow({ row: { tool: "t", probe: expectOk }, kit: { executeTool: async () => { throw new TypeError("boom"); } }, timeoutMs: 1000, redact });
  assert.equal(threw.status, STATUS.FAIL);
  assert.match(threw.note, /threw TypeError/);
  const slow = await runRow({ row: { tool: "t", probe: expectOk }, kit: { executeTool: () => new Promise(() => {}) }, timeoutMs: 30, redact });
  assert.equal(slow.status, STATUS.FAIL);
  assert.match(slow.note, /no answer within 30 ms/);
});

test("runRow: the answer body is never copied into the note, and secrets are redacted", async () => {
  const kit = { executeTool: async () => ({ ok: false, code: "X", message: "key sk-super-secret-value rejected", text: "PRIVATE BODY" }) };
  const out = await runRow({ row: { tool: "t", probe: { tool: "t", tier: 1, args: {}, expect: okResult } }, kit, timeoutMs: 1000, redact });
  assert.doesNotMatch(out.note, /sk-super-secret-value/);
  assert.doesNotMatch(out.note, /PRIVATE BODY/);
  assert.match(out.note, /\[redacted\]/);
});

test("runRow: dynamic args and setup get the kit; cleanup steps run and a failed one is noted", async () => {
  const calls = [];
  const kit = {
    marker: "kit",
    executeTool: async (name, args) => {
      calls.push([name, args]);
      return name === "undo" ? { ok: false, code: "NOPE" } : { ok: true, id: 7 };
    },
  };
  const probe = {
    tool: "make", tier: 2,
    setup: (k) => calls.push(["setup", k.marker]),
    args: (k) => ({ from: k.marker }),
    expect: okResult,
    cleanup: (result) => [{ tool: "undo", args: { id: result.id } }],
  };
  const out = await runRow({ row: { tool: "make", probe }, kit, timeoutMs: 1000, redact });
  assert.equal(out.status, STATUS.PASS);
  assert.match(out.note, /cleanup undo failed/);
  assert.deepEqual(calls, [["setup", "kit"], ["make", { from: "kit" }], ["undo", { id: 7 }]]);
});

test("withTimeout rejects slow work and passes fast work", async () => {
  assert.equal(await withTimeout(50, Promise.resolve(3)), 3);
  await assert.rejects(withTimeout(10, new Promise(() => {})), /no answer within 10 ms/);
});

test("makeRedactor hides secret-looking values of 6+ characters and leaves the rest", () => {
  assert.equal(redact("key sk-super-secret-value ok Lagos abc"), "key [redacted] ok Lagos abc");
});

test("expect helpers", () => {
  assert.equal(okResult({ ok: true }), true);
  assert.equal(okResult({ ok: false }), false);
  assert.equal(hasText(/hi/)({ ok: true, text: "oh hi" }), true);
  assert.equal(cleanAnswer({ ok: false, message: "No such run." }), true);
  assert.equal(cleanAnswer({ ok: false, message: "TypeError: x is undefined" }), false);
  assert.equal(cleanAnswer({}), false);
  assert.equal(gotFile("pdf")({ ok: true, format: "pdf", bytes: 4000 }), true);
  assert.equal(gotFile("pdf")({ ok: true, format: "pdf", bytes: 10 }), false);
});

test("installFetchBudget counts per host, enforces the ceiling, and restores", async () => {
  const target = { fetch: async () => new Response("ok") };
  const original = target.fetch;
  const budget = installFetchBudget({ maxPerHost: 2, target });
  await target.fetch("https://a.example/x");
  await target.fetch("https://a.example/y");
  await assert.rejects(target.fetch("https://a.example/z"), /ceiling: more than 2 calls to a\.example/);
  await target.fetch("https://b.example/");
  assert.deepEqual(budget.counts, { "a.example": 3, "b.example": 1 });
  budget.restore();
  assert.equal(target.fetch, original);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/livecheckRun.test.js`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write `expect.js` and `budget.js`**

```js
// scripts/livecheck/expect.js
export const okResult = (r) => r?.ok === true;
export const hasText = (re) => (r) => r?.ok === true && re.test(String(r.text ?? ""));
/** A refusal or an empty answer is fine, as long as it is a usable result with no internal wording. */
export const cleanAnswer = (r) =>
  typeof r?.ok === "boolean" && !/ZodError|TypeError|at \w+ \(|undefined is not/.test(String(r.message ?? r.text ?? ""));
export const gotFile = (format) => (r) => r?.ok === true && r.format === format && Number(r.bytes) > 500;
```

```js
// scripts/livecheck/budget.js
/** Counts every fetch by host and refuses past a ceiling. axios-based tools are not counted. */
export function installFetchBudget({ maxPerHost = 40, target = globalThis } = {}) {
  const real = target.fetch;
  const counts = {};
  target.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input?.url ?? String(input));
    let host = "unknown";
    try {
      host = new URL(url).host;
    } catch {
      // Keep "unknown".
    }
    counts[host] = (counts[host] || 0) + 1;
    if (counts[host] > maxPerHost) throw new Error(`livecheck ceiling: more than ${maxPerHost} calls to ${host}`);
    return real(input, init);
  };
  return {
    counts,
    restore() {
      target.fetch = real;
    },
  };
}
```

- [ ] **Step 4: Write `run.js`**

```js
// scripts/livecheck/run.js
import { DEFERRED, NEVER_RUN, gate } from "./safety.js";

export const STATUS = Object.freeze({
  PASS: "PASS",
  FAIL: "FAIL",
  SKIPPED: "SKIPPED",
  UNPROBED: "UNPROBED",
  STALE: "STALE",
});

/** Decide, for every registered tool, whether it runs, is skipped (with a reason) or is missing a probe. */
export function plan({ reference, live, probes, writes }) {
  const byTool = new Map(probes.map((probe) => [probe.tool, probe]));
  const rows = [];
  for (const tool of reference) {
    if (NEVER_RUN.has(tool)) {
      rows.push({ tool, status: STATUS.SKIPPED, reason: `never run: ${NEVER_RUN.get(tool)}` });
      continue;
    }
    if (DEFERRED.has(tool)) {
      rows.push({ tool, status: STATUS.SKIPPED, reason: DEFERRED.get(tool) });
      continue;
    }
    const probe = byTool.get(tool);
    if (!probe) {
      rows.push({ tool, status: STATUS.UNPROBED, reason: "no probe" });
      continue;
    }
    if (!live.has(tool)) {
      rows.push({ tool, status: STATUS.SKIPPED, reason: "not registered with the keys set here" });
      continue;
    }
    const verdict = gate({ probe, writes });
    rows.push(verdict.run ? { tool, probe } : { tool, status: STATUS.SKIPPED, reason: verdict.reason });
  }
  for (const probe of probes)
    if (!reference.has(probe.tool))
      rows.push({ tool: probe.tool, status: STATUS.STALE, reason: "probe names a tool that is not registered" });
  return rows;
}

export function withTimeout(ms, promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Replaces any secret-looking environment value (6+ characters) in a string. */
export function makeRedactor(env) {
  const secrets = Object.entries(env)
    .filter(([key, value]) => /KEY|TOKEN|SECRET|PASS|USER|ID$/i.test(key) && String(value ?? "").length >= 6)
    .map(([, value]) => String(value))
    .sort((a, b) => b.length - a.length);
  return (text) => secrets.reduce((out, secret) => out.split(secret).join("[redacted]"), String(text));
}

/** What went wrong, in words that carry no answer body: the code and a short message only. */
function describe(result, redact) {
  if (!result || typeof result !== "object") return "no result object";
  const bits = [`ok=${result.ok}`];
  if (result.code) bits.push(`code=${result.code}`);
  if (result.message) bits.push(`message=${String(result.message).slice(0, 100)}`);
  return redact(`unexpected answer: ${bits.join(" ")}`);
}

export async function runRow({ row, kit, timeoutMs = 30_000, redact = (text) => text }) {
  const { probe } = row;
  const limit = probe.timeoutMs ?? timeoutMs;
  const started = performance.now();
  const done = (status, note = "") => ({ tool: row.tool, status, ms: Math.round(performance.now() - started), note });
  let result;
  try {
    if (probe.setup) await probe.setup(kit);
    const args = typeof probe.args === "function" ? await probe.args(kit) : (probe.args ?? {});
    result = await withTimeout(limit, Promise.resolve(kit.executeTool(row.tool, structuredClone(args))));
  } catch (error) {
    return done(STATUS.FAIL, redact(`threw ${error?.name || "Error"}: ${String(error?.message).slice(0, 100)}`));
  }
  let passed = false;
  try {
    passed = Boolean(probe.expect(result));
  } catch {
    passed = false;
  }
  const notes = [];
  if (!passed) notes.push(describe(result, redact));
  for (const step of probe.cleanup ? probe.cleanup(result) : []) {
    const undone = await withTimeout(limit, Promise.resolve(kit.executeTool(step.tool, step.args))).catch(() => null);
    if (!undone || undone.ok === false) notes.push(`cleanup ${step.tool} failed`);
  }
  return done(passed ? STATUS.PASS : STATUS.FAIL, notes.join("; "));
}
```

- [ ] **Step 5: Run it to see it pass**

Run: `node --test tests/livecheckRun.test.js`
Expected: PASS (12 tests).

- [ ] **Step 6: Commit**

```bash
git add scripts/livecheck/run.js scripts/livecheck/expect.js scripts/livecheck/budget.js tests/livecheckRun.test.js
git commit -m "feat(livecheck): plan, run, time out and redact probes; count fetches per host

plan() makes UNPROBED and STALE explicit so a new tool cannot slip through unchecked. runRow() never copies an answer body into its note and passes every note through a redactor built from the environment's secrets. A per-host fetch ceiling keeps a repeated run inside free-tier quotas.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The report

**Files:**
- Create: `scripts/livecheck/report.js`
- Test: `tests/livecheckReport.test.js`

**Interfaces:**
- Consumes: `STATUS` from Task 3. A report row is `{ tool, module, tier, status, ms, note }` (`tier` is 1, 2, 3 or `null`).
- Produces:
  - `summarise(rows) => { PASS, FAIL, SKIPPED, UNPROBED, STALE }` counts (all five keys always present).
  - `exitCode(rows) => 0 | 1` (1 on any FAIL, UNPROBED or STALE).
  - `renderTable(rows) => string` (terminal).
  - `renderMarkdown({ rows, date, calls, writes, manual }) => string`.
  - `diffReports(previous, next) => { changed: [{ tool, from, to }], added: string[], removed: string[] }` where both arguments are row arrays.

- [ ] **Step 1: Write the failing test**

```js
// tests/livecheckReport.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { diffReports, exitCode, renderMarkdown, renderTable, summarise } from "../scripts/livecheck/report.js";

const rows = [
  { tool: "get_weather", module: "toolbelt.js", tier: 1, status: "PASS", ms: 210, note: "" },
  { tool: "web_search", module: "web.js", tier: 1, status: "FAIL", ms: 30000, note: "no answer within 30000 ms" },
  { tool: "post_message", module: "guestTools.js", tier: null, status: "SKIPPED", ms: 0, note: "never run: sends text to a chat or number" },
  { tool: "new_tool", module: "x.js", tier: null, status: "UNPROBED", ms: 0, note: "no probe" },
];

test("summarise counts every status, including zeros", () => {
  assert.deepEqual(summarise(rows), { PASS: 1, FAIL: 1, SKIPPED: 1, UNPROBED: 1, STALE: 0 });
});

test("exitCode is 1 for FAIL, UNPROBED or STALE and 0 otherwise, SKIPPED included", () => {
  assert.equal(exitCode(rows), 1);
  assert.equal(exitCode([rows[0], rows[2]]), 0);
  assert.equal(exitCode([{ ...rows[0], status: "STALE" }]), 1);
});

test("renderTable lists every row with its status", () => {
  const table = renderTable(rows);
  for (const row of rows) assert.ok(table.includes(row.tool) && table.includes(row.status), row.tool);
});

test("renderMarkdown has totals, call counts, a table and the caveat about axios", () => {
  const md = renderMarkdown({ rows, date: "2026-12-09", calls: { "api.example.com": 4 }, writes: false, manual: false });
  assert.match(md, /^# Livecheck 2026-12-09/m);
  assert.match(md, /PASS 1 .*FAIL 1/);
  assert.match(md, /api\.example\.com: 4/);
  assert.match(md, /\| get_weather \| toolbelt\.js \| 1 \| PASS \| 210 \|/);
  assert.match(md, /axios/);
});

test("diffReports lists status changes, new tools and removed tools", () => {
  const before = [{ tool: "a", status: "PASS" }, { tool: "b", status: "FAIL" }, { tool: "gone", status: "PASS" }];
  const after = [{ tool: "a", status: "FAIL" }, { tool: "b", status: "FAIL" }, { tool: "fresh", status: "PASS" }];
  assert.deepEqual(diffReports(before, after), {
    changed: [{ tool: "a", from: "PASS", to: "FAIL" }],
    added: ["fresh"],
    removed: ["gone"],
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/livecheckReport.test.js`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write `report.js`**

```js
// scripts/livecheck/report.js
const STATUSES = ["PASS", "FAIL", "SKIPPED", "UNPROBED", "STALE"];

export function summarise(rows) {
  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0]));
  for (const row of rows) counts[row.status] += 1;
  return counts;
}

export function exitCode(rows) {
  return rows.some((row) => ["FAIL", "UNPROBED", "STALE"].includes(row.status)) ? 1 : 0;
}

export function renderTable(rows) {
  const width = Math.max(4, ...rows.map((row) => row.tool.length));
  return rows
    .map((row) => `${row.tool.padEnd(width)}  ${row.status.padEnd(8)}  ${String(row.ms).padStart(6)} ms  ${row.note || ""}`.trimEnd())
    .join("\n");
}

export function renderMarkdown({ rows, date, calls = {}, writes = false, manual = false }) {
  const totals = summarise(rows);
  const line = STATUSES.map((status) => `${status} ${totals[status]}`).join(" · ");
  const callLines = Object.entries(calls)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([host, count]) => `- ${host}: ${count}`);
  const body = rows.map(
    (row) => `| ${row.tool} | ${row.module ?? ""} | ${row.tier ?? ""} | ${row.status} | ${row.ms} | ${String(row.note || "").replace(/\|/g, "/")} |`,
  );
  return [
    `# Livecheck ${date}`,
    "",
    `Tier 1 read-only: always. Tier 2 writes: ${writes ? "on" : "off"}. Tier 3 manual: ${manual ? "walked" : "not walked"}.`,
    "",
    `**Totals:** ${line}`,
    "",
    "## Calls per host",
    "",
    callLines.length ? callLines.join("\n") : "- none",
    "",
    "Counts cover `fetch` only; tools that use axios are not counted.",
    "",
    "## Results",
    "",
    "| tool | module | tier | status | ms | note |",
    "|---|---|---|---|---|---|",
    ...body,
    "",
  ].join("\n");
}

export function diffReports(previous, next) {
  const before = new Map(previous.map((row) => [row.tool, row.status]));
  const after = new Map(next.map((row) => [row.tool, row.status]));
  const changed = [];
  for (const [tool, to] of after) if (before.has(tool) && before.get(tool) !== to) changed.push({ tool, from: before.get(tool), to });
  return {
    changed,
    added: [...after.keys()].filter((tool) => !before.has(tool)),
    removed: [...before.keys()].filter((tool) => !after.has(tool)),
  };
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `node --test tests/livecheckReport.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/livecheck/report.js tests/livecheckReport.test.js
git commit -m "feat(livecheck): report as a table, markdown and a run-to-run diff

Exit is non-zero on any FAIL, UNPROBED or STALE so a forgotten tool is loud; SKIPPED stays visible in the table but does not fail the run, since a missing key is not a bug.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: The CLI and the probe index (empty)

**Files:**
- Create: `scripts/livecheck.js`, `scripts/livecheck/probes/index.js`
- Test: `tests/livecheckCli.test.js`

**Interfaces:**
- Consumes: Tasks 1 to 4.
- Produces:
  - `main(argv, io) => Promise<number>` exit code. `io = { env, log, now, ask, probes }` (all optional; defaults `process.env`, `console.log`, `Date`, readline, the real probe list). Tests pass `probes: []` so they never touch the network.
  - Flags: `--writes`, `--manual`, `--only a,b`, `--list-unprobed`, `--describe <tool>`, `--db-copy <file>`, `--out <dir>` (default `docs/audit`), `--timeout <ms>` (default 30000), `--max-per-host <n>` (default 40), `--no-report`.
  - `scripts/livecheck/probes/index.js` exports `probes` (array). Tasks 6 and 7 fill it.

- [ ] **Step 1: Write the failing test**

```js
// tests/livecheckCli.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../scripts/livecheck.js";

function capture() {
  const lines = [];
  return { lines, log: (text = "") => lines.push(String(text)) };
}

test("--list-unprobed names every tool that has no probe and exits non-zero", async () => {
  const io = capture();
  const code = await main(["--list-unprobed"], { env: {}, log: io.log, probes: [] });
  assert.equal(code, 1);
  const text = io.lines.join("\n");
  assert.match(text, /UNPROBED/);
  assert.match(text, /get_weather/);
});

test("--describe prints one tool's definition and exits 0", async () => {
  const io = capture();
  const code = await main(["--describe", "get_weather"], { env: {}, log: io.log });
  assert.equal(code, 0);
  assert.match(io.lines.join("\n"), /"name": "get_weather"/);
});

test("--describe of an unknown tool exits 2", async () => {
  const io = capture();
  assert.equal(await main(["--describe", "no_such_tool"], { env: {}, log: io.log }), 2);
});

test("a run with no probes still writes a report, marks every tool UNPROBED or SKIPPED, and exits 1", async () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "livecheck-out-"));
  try {
    const io = capture();
    const code = await main(["--out", out, "--only", "get_weather"], { env: {}, log: io.log, probes: [], now: () => new Date("2026-12-09T10:00:00Z") });
    assert.equal(code, 1);
    const files = readdirSync(out).sort();
    assert.deepEqual(files, ["livecheck-2026-12-09.json", "livecheck-2026-12-09.md"]);
    const json = JSON.parse(readFileSync(path.join(out, "livecheck-2026-12-09.json"), "utf8"));
    assert.equal(json.rows.length, 1);
    assert.equal(json.rows[0].tool, "get_weather");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("--writes is off by default: tier 2 text says so in the report header", async () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "livecheck-out-"));
  try {
    await main(["--out", out, "--only", "get_weather"], { env: {}, log: () => {}, probes: [], now: () => new Date("2026-12-09T10:00:00Z") });
    assert.match(readFileSync(path.join(out, "livecheck-2026-12-09.md"), "utf8"), /Tier 2 writes: off/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/livecheckCli.test.js`
Expected: FAIL, cannot find module `../scripts/livecheck.js`.

- [ ] **Step 3: Write the probe index**

```js
// scripts/livecheck/probes/index.js
import { tier1 } from "./tier1.js";
import { tier2 } from "./tier2.js";

export const probes = [...tier1, ...tier2];
```

Create both files as empty arrays for now so the CLI loads (Tasks 6 and 7 fill them):

```js
// scripts/livecheck/probes/tier1.js
export const tier1 = [];
```

```js
// scripts/livecheck/probes/tier2.js
export const tier2 = [];
```

- [ ] **Step 4: Write the CLI**

```js
// scripts/livecheck.js
import { parseArgs } from "node:util";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { configDotenv } from "dotenv";
import { ALL_KEYS, BASE_ENV, PUBLIC_LOOKUP, buildToolRegistry } from "../lib/spectra/toolRegistry.js";
import { STATUS, makeRedactor, plan, runRow } from "./livecheck/run.js";
import { diffReports, exitCode, renderMarkdown, renderTable, summarise } from "./livecheck/report.js";
import { installFetchBudget } from "./livecheck/budget.js";
import { probes } from "./livecheck/probes/index.js";

const OPTIONS = {
  writes: { type: "boolean", default: false },
  manual: { type: "boolean", default: false },
  only: { type: "string" },
  "list-unprobed": { type: "boolean", default: false },
  describe: { type: "string" },
  "db-copy": { type: "string" },
  out: { type: "string", default: "docs/audit" },
  timeout: { type: "string", default: "30000" },
  "max-per-host": { type: "string", default: "40" },
  "no-report": { type: "boolean", default: false },
};

export async function main(argv = process.argv.slice(2), io = {}) {
  const log = io.log ?? console.log;
  const now = io.now ?? (() => new Date());
  const { values } = parseArgs({ args: argv, options: OPTIONS });
  const env = io.env ?? process.env;
  const probeList = io.probes ?? probes;

  // The reference registry knows every tool the code can offer (dummy keys, offline).
  const reference = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  const referenceNames = reference.names();
  const modules = new Map([...referenceNames].map((name) => [name, reference.moduleOf(name)]));
  const definitions = reference.definitions();
  reference.close();

  if (values.describe) {
    const found = definitions.find(({ definition }) => definition.function.name === values.describe);
    if (!found) {
      log(`No tool called ${values.describe}.`);
      return 2;
    }
    log(JSON.stringify(found.definition.function, null, 2));
    return 0;
  }

  const only = values.only ? new Set(values.only.split(",").map((name) => name.trim())) : null;
  const wanted = (names) => (only ? new Set([...names].filter((name) => only.has(name))) : names);

  const live = buildToolRegistry({ env: { ...env }, seedDb: values["db-copy"] || null });
  const budget = installFetchBudget({ maxPerHost: Number(values["max-per-host"]) });
  const redact = makeRedactor(env);
  const date = now().toISOString().slice(0, 10);
  let rows;
  try {
    const planned = plan({
      reference: wanted(referenceNames),
      live: live.names(),
      probes: only ? probeList.filter((probe) => only.has(probe.tool)) : probeList,
      writes: values.writes,
    });
    if (values["list-unprobed"]) {
      rows = planned.filter((row) => row.status === STATUS.UNPROBED || row.status === STATUS.STALE).map((row) => ({ tool: row.tool, status: row.status, ms: 0, note: row.reason }));
      for (const row of rows) log(`${row.status}  ${row.tool}`);
      log(`${rows.length} tools need a probe or a never-run entry.`);
      return rows.length ? 1 : 0;
    }
    rows = [];
    for (const row of planned) {
      const base = { tool: row.tool, module: modules.get(row.tool) ?? null, tier: row.probe?.tier ?? null };
      if (row.status) rows.push({ ...base, status: row.status, ms: 0, note: row.reason });
      else rows.push({ ...base, ...(await runRow({ row, kit: live, timeoutMs: Number(values.timeout), redact })) });
    }
  } finally {
    budget.restore();
    live.close();
  }

  log(renderTable(rows));
  const totals = summarise(rows);
  log(`\n${Object.entries(totals).map(([status, count]) => `${status} ${count}`).join(" · ")}`);

  if (!values["no-report"]) {
    mkdirSync(values.out, { recursive: true });
    const mdPath = path.join(values.out, `livecheck-${date}.md`);
    const jsonPath = path.join(values.out, `livecheck-${date}.json`);
    const previous = readdirSync(values.out)
      .filter((file) => /^livecheck-.*\.json$/.test(file) && file !== path.basename(jsonPath))
      .sort()
      .at(-1);
    let md = renderMarkdown({ rows, date, calls: budget.counts, writes: values.writes, manual: values.manual });
    if (previous) {
      const diff = diffReports(JSON.parse(readFileSync(path.join(values.out, previous), "utf8")).rows, rows);
      md += `\n## Changes since ${previous}\n\n${diff.changed.map((c) => `- ${c.tool}: ${c.from} to ${c.to}`).join("\n") || "- none"}\n- new: ${diff.added.join(", ") || "none"}\n- removed: ${diff.removed.join(", ") || "none"}\n`;
    }
    writeFileSync(mdPath, md);
    writeFileSync(jsonPath, JSON.stringify({ date, calls: budget.counts, rows }, null, 2));
    log(`Report: ${mdPath}`);
  }
  return exitCode(rows);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  configDotenv({ path: "./config.env", quiet: true });
  process.exitCode = await main();
}
```

- [ ] **Step 5: Run the CLI tests, then try it by hand**

Run: `node --test tests/livecheckCli.test.js`
Expected: PASS (5 tests).

Then: `node scripts/livecheck.js --list-unprobed --no-report`
Expected: a long list of UNPROBED tools ending in "N tools need a probe or a never-run entry." and exit code 1. Note the count; it should fall to zero by Task 8.

- [ ] **Step 6: Commit**

```bash
git add scripts/livecheck.js scripts/livecheck/probes tests/livecheckCli.test.js
git commit -m "feat(livecheck): the command, with --list-unprobed and --describe

Builds a reference registry (dummy keys, offline) for the full tool surface and a live one (real env, temp database) to run probes, then writes a markdown and JSON report with a diff against the last run. Probe lists are empty here; the next tasks fill them.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Tier 1 probes (read-only, live)

**Files:**
- Create: `scripts/livecheck/probes/tier1.js` (replace the empty array)
- Test: `tests/livecheckProbes.test.js`

**Interfaces:**
- Consumes: `okResult`, `hasText`, `cleanAnswer` from Task 3.
- Produces: `tier1: Probe[]`, each `{ tool, tier: 1, args, expect }`.

- [ ] **Step 1: Write the failing lint test**

```js
// tests/livecheckProbes.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { probes } from "../scripts/livecheck/probes/index.js";
import { DEFERRED, NEVER_RUN } from "../scripts/livecheck/safety.js";
import { classifyTool } from "../lib/spectra/autonomy.js";
import { ALL_KEYS, BASE_ENV, PUBLIC_LOOKUP, buildToolRegistry } from "../lib/spectra/toolRegistry.js";

test("every probe names a registered tool, once", () => {
  const kit = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  try {
    const names = kit.names();
    const seen = new Set();
    for (const probe of probes) {
      assert.ok(names.has(probe.tool), `${probe.tool} is not a registered tool`);
      assert.equal(seen.has(probe.tool), false, `${probe.tool} has two probes`);
      seen.add(probe.tool);
    }
    for (const tool of [...NEVER_RUN.keys(), ...DEFERRED.keys()]) assert.ok(names.has(tool), `${tool} on a skip list is not registered`);
  } finally {
    kit.close();
  }
});

test("no probe names a never-run or deferred tool", () => {
  for (const probe of probes) {
    assert.equal(NEVER_RUN.has(probe.tool), false, probe.tool);
    assert.equal(DEFERRED.has(probe.tool), false, probe.tool);
  }
});

test("tier 1 probes are all read-class; tier 2 never reaches a person, a push or a login", () => {
  for (const probe of probes) {
    const { actionClass } = classifyTool(probe.tool);
    if (probe.tier === 1)
      assert.ok(["read", "internal"].includes(actionClass), `${probe.tool} is ${actionClass} but sits in tier 1`);
    else
      assert.ok(
        !["send_message", "send_email", "payment", "git_push", "browser_action_with_login"].includes(actionClass),
        `${probe.tool} is ${actionClass} and must never run`,
      );
  }
});

test("every probe has the fields the runner needs", () => {
  for (const probe of probes) {
    assert.ok([1, 2].includes(probe.tier), probe.tool);
    assert.equal(typeof probe.expect, "function", probe.tool);
    assert.ok(probe.args !== undefined, probe.tool);
  }
});
```

- [ ] **Step 2: Run it (it passes with an empty list, so add the probes first and watch it guard them)**

Run: `node --test tests/livecheckProbes.test.js`
Expected: PASS on an empty list. It starts failing on any wrong entry added next.

- [ ] **Step 3: Write the tier 1 probes**

```js
// scripts/livecheck/probes/tier1.js
import { cleanAnswer, hasText, okResult } from "../expect.js";

/** Read-only calls against real services. Shape checks only: content such as prices changes. */
const read = (tool, args = {}, expect = okResult) => ({ tool, tier: 1, args, expect });

export const tier1 = [
  // Web
  read("web_search", { query: "node.js release schedule", count: 3 }),
  read("fetch_url", { url: "https://example.com" }, hasText(/Example Domain/)),
  read("search_images", { query: "Lagos skyline", count: 1 }),
  // Toolbelt
  read("get_weather", { city: "Lagos" }, hasText(/°C/)),
  read("find_place", { query: "Eiffel Tower" }),
  read("get_route", { from: "Lagos", to: "Ibadan" }),
  read("convert_currency", { amount: 10, from: "USD", to: "NGN" }),
  read("crypto_price", { coins: ["bitcoin"] }),
  read("check_site", { url: "https://example.com" }),
  read("read_pdf", { url: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf" }),
  read("read_feed", { url: "https://hnrss.org/frontpage", limit: 3 }),
  read("reddit_posts", { subreddit: "worldnews", limit: 3 }),
  read("youtube_channel", { channel: "@Google", limit: 2 }),
  read("mastodon_posts", { tag: "nodejs", limit: 3 }),
  read("bluesky_posts", { query: "nodejs", limit: 3 }),
  read("agenda", { days: 1 }, cleanAnswer),
  // Knowledge
  read("wikipedia", { query: "Lagos" }),
  read("define_word", { word: "ephemeral" }),
  read("hacker_news", { query: "node", limit: 3 }),
  read("arxiv_search", { query: "language models", limit: 2 }),
  read("find_book", { query: "Things Fall Apart", limit: 2 }),
  read("world_news", { query: "economy", limit: 3 }),
  read("news_headlines", { country: "ng", limit: 3 }),
  read("github_repo", { repo: "nodejs/node" }),
  read("npm_package", { name: "zod" }),
  // Her own state, read from the temp database (an empty answer is a pass; a crash is not)
  read("usage_status"),
  read("lookup_toolbook", { query: "weather" }),
  read("read_statuses", { hours: 1, limit: 1 }, cleanAnswer),
  read("show_status", {}, cleanAnswer),
  read("list_tasks"),
  read("list_runs"),
  read("list_routines"),
  read("list_watchers"),
  read("list_agents"),
  read("list_groups", {}, cleanAnswer),
  read("list_guests", {}, cleanAnswer),
  read("list_guest_messages", {}, cleanAnswer),
  read("guest_thread", { person: "nobody-livecheck" }, cleanAnswer),
  read("read_chat", {}, cleanAnswer),
  read("run_status", { id: 1 }, cleanAnswer),
  read("settings_list"),
  read("settings_get", { key: "LIVECHECK_NO_SUCH_KEY" }, cleanAnswer),
  // Integrations (absent without their key, so SKIPPED rather than failed)
  read("read_email", { limit: 1 }, cleanAnswer),
  read("inbox_unread", {}, cleanAnswer),
  read("inbox_recent", { limit: 3 }, cleanAnswer),
  read("search_mail", { query: "livecheck" }, cleanAnswer),
  read("calendar_events", { days: 1 }, cleanAnswer),
  read("todo_list", { limit: 3 }, cleanAnswer),
  read("notion_search", { query: "livecheck" }, cleanAnswer),
  read("notion_page", { id: "livecheck-no-such-page" }, cleanAnswer),
  read("stock_quote", { symbol: "AAPL" }),
  read("stock_history", { symbol: "AAPL", days: 5 }),
  read("competition_fixtures", { competition: "PL", days: 3 }),
  read("football_table", { competition: "PL" }),
  read("football_live"),
  read("football_odds", { team: "Arsenal" }, cleanAnswer),
  read("now_playing", {}, cleanAnswer),
  read("ocr_read", { url: "https://example.com/livecheck.png" }, cleanAnswer),
  read("uptime_status"),
  read("football_fixtures", { limit: 3 }),
  read("football_results", { limit: 3 }),
  read("betting_preview"),
  read("betting_analyse", {}, cleanAnswer),
  read("betting_slip", {}, cleanAnswer),
  read("betting_live", {}, cleanAnswer),
  read("betting_bets", { limit: 3 }),
  // Browser service (absent unless SPECTRA_BROWSER_URL and its token are set)
  read("browse_page", { url: "https://example.com" }, hasText(/Example Domain/)),
  read("browse_screenshot", {}, cleanAnswer),
];
```

- [ ] **Step 4: Run the lint test**

Run: `node --test tests/livecheckProbes.test.js`
Expected: PASS. If a tool named above is not `read`-class in `classifyTool` the lint says which; move that probe to `tier2.js` (Task 7) or fix the name.

- [ ] **Step 5: Run tier 1 for real on this PC and look at the result**

Run: `node scripts/livecheck.js --no-report`
Expected: a table. Tools that need a key you have not set here are SKIPPED "not registered with the keys set here". Read each FAIL note. This is exploratory; do not fix tools in this task. A FAIL caused by a probe's own mistake (wrong argument name, an `expect` that is too strict) is fixed here by changing the probe; a FAIL caused by a tool is recorded for Task 9.

- [ ] **Step 6: Commit**

```bash
git add scripts/livecheck/probes/tier1.js tests/livecheckProbes.test.js
git commit -m "feat(livecheck): tier 1 probes for the read-only tools, with a lint that keeps them safe

Each probe checks the shape of a real answer, not its content. A lint test fails if a tier 1 probe names a tool that is not read-class, if any probe names a never-run tool, or if a probe names a tool that no longer exists.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Tier 2 probes (writes into a scratch area, with undo)

**Files:**
- Create: `scripts/livecheck/probes/tier2.js` (replace the empty array)
- Modify: `tests/livecheckProbes.test.js` (no change needed; the lint already covers tier 2)

**Interfaces:**
- Consumes: `okResult`, `cleanAnswer`, `gotFile`, `hasText` from Task 3; the kit's `workspace` from Task 1.
- Produces: `tier2: Probe[]`. Undo pairs use `cleanup: (result) => [{ tool, args }]`, which also exercises the undo tool itself.

- [ ] **Step 1: Write the tier 2 probes**

```js
// scripts/livecheck/probes/tier2.js
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cleanAnswer, gotFile, okResult } from "../expect.js";

/**
 * Tools that change state. They run against a temp database and a temp workspace that are
 * deleted at the end, so nothing here can reach live data. Anything that delivers to a chat
 * is on the never-run list, not here.
 */
const write = (tool, args, expect = okResult, extra = {}) => ({ tool, tier: 2, args, expect, ...extra });
const undoWith = (tool, argsFrom) => (result) => (result?.ok ? [{ tool, args: argsFrom(result) }] : []);

function seedRepo(kit) {
  const dir = path.join(kit.workspace, "livecheck-repo");
  if (existsSync(path.join(dir, ".git"))) return;
  mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init");
  git("config", "user.email", "livecheck@example.invalid");
  git("config", "user.name", "livecheck");
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-m", "seed");
  writeFileSync(path.join(dir, "a.txt"), "two\n");
}

export const tier2 = [
  // Memory, goals, reminders: each is undone by its own undo tool, which tests that tool too.
  write("remember", { content: "livecheck marker memory" }, okResult, {
    cleanup: () => [{ tool: "forget_memory", args: { match: "livecheck marker memory" } }],
  }),
  write("add_goal", { title: "livecheck goal" }, okResult, { cleanup: undoWith("drop_goal", (r) => ({ id: r.id })) }),
  write("add_reminder", { text: "livecheck reminder", due_local: "2099-01-01T09:00" }, okResult, {
    cleanup: undoWith("cancel_reminder", (r) => ({ id: r.id })),
  }),
  write("add_event", { title: "livecheck event", start_local: "2099-01-01T09:00" }),
  write("add_win", { text: "livecheck win" }),
  write("update_profile", { fact: "livecheck profile fact" }),
  write("set_instruction", { text: "livecheck instruction" }, okResult, { cleanup: undoWith("clear_instruction", (r) => ({ id: r.id })) }),
  write("remember_lesson", { kind: "worked", text: "livecheck lesson" }, okResult, { cleanup: undoWith("drop_lesson", (r) => ({ id: r.id })) }),
  write("remember_person_fact", { person: "Livecheck Person", fact: "likes tests" }, cleanAnswer),
  write("note_choice", { choice: "livecheck choice" }),
  write("set_emotion", { label: "happy", intensity: 0.5 }),
  write("set_mood", { mood: "calm", intensity: 3 }),
  write("draft_message", { recipient: "Livecheck", text: "hello from the live check" }),
  write("schedule_task", { title: "livecheck task", instruction: "do nothing", timing: "once", when_local: "2099-01-01T09:00", output: "silent" }, okResult, {
    cleanup: undoWith("manage_task", (r) => ({ id: r.id, action: "cancel" })),
  }),

  // Files built locally.
  write("make_pdf", { title: "livecheck", pages: [{ html: "<h1>Livecheck</h1><p>It works.</p>" }] }, gotFile("pdf")),
  write("make_picture", { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>', format: "png" }, okResult),

  // One paid call each, at most.
  write("generate_image", { prompt: "a small red square on white", aspect: "square" }, okResult, { timeoutMs: 90_000 }),
  write("compose_music", { prompt: "a two second soft chime", length: "short" }, okResult, { timeoutMs: 120_000 }),

  // Shell and git, in the scratch workspace only. The shell command is fixed and harmless.
  write("run_command", { command: "echo livecheck" }, (r) => r?.ok === true && JSON.stringify(r).includes("livecheck")),
  write("git_clone", { url: "https://github.com/octocat/Hello-World.git", folder: "livecheck-clone" }, okResult, { timeoutMs: 60_000 }),
  write("git_status", { repo: "livecheck-repo" }, okResult, { setup: seedRepo }),
  write("git_diff", { repo: "livecheck-repo" }, okResult, { setup: seedRepo }),
  write("git_branch", { repo: "livecheck-repo", name: "livecheck-branch" }, cleanAnswer, { setup: seedRepo }),
  write("git_commit", { repo: "livecheck-repo", message: "livecheck commit" }, cleanAnswer, { setup: seedRepo }),

  write("research_brief", { topic: "what the node:test runner is" }, cleanAnswer, { timeoutMs: 90_000 }),
];
```

- [ ] **Step 2: Run the lint test, then tier 2 for real**

Run: `node --test tests/livecheckProbes.test.js`
Expected: PASS.

Run: `node scripts/livecheck.js --writes --no-report`
Expected: tier 2 rows appear with PASS or FAIL. As in Task 6, fix a probe's own mistake (a wrong argument, an `undoWith` that reads `r.id` when the result names it differently) here; record tool faults for Task 9. Confirm no files appear in the repo: `git status --short` must show only your own edits.

- [ ] **Step 3: Commit**

```bash
git add scripts/livecheck/probes/tier2.js
git commit -m "feat(livecheck): tier 2 probes that write into a temp database and workspace

Each write is paired with its own undo tool where one exists, so the undo path is tested too. Shell runs one fixed echo and git works on a repo created in the scratch workspace; nothing touches live data and nothing is delivered to a chat.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Finish the residual tools, then tier 3 (the guided walk)

**Files:**
- Modify: `scripts/livecheck/probes/tier2.js`, `scripts/livecheck/probes/tier1.js`, `scripts/livecheck/safety.js` (only as the loop below dictates)
- Create: `scripts/livecheck/manual.js`
- Modify: `scripts/livecheck.js` (wire `--manual`)
- Test: `tests/livecheckManual.test.js`

**Interfaces:**
- Consumes: Task 5's `main`, Task 4's `renderMarkdown`.
- Produces:
  - `parseChecklists({ ownerChecks, phoneReadme }) => Step[]` where `Step = { id, source, group, step, expected, mustRefuse }`.
  - `walk({ steps, ask, log }) => Promise<Row[]>`; a row is `{ tool: "manual:<id>", module: source, tier: 3, status, ms: 0, note }`.

#### Part A: close out every UNPROBED tool

- [ ] **Step 1: List what is left**

Run: `node scripts/livecheck.js --list-unprobed --no-report`
Expected: the residual tools (from planning: `make_slides`, `create_agent`, `drop_agent`, `add_watcher`, `remove_watcher`, `settings_propose`, `betting_log`, `betting_settle`, `clear_behaviour_rule`, `set_behaviour_rule`, `clear_instruction`, `forget_memory`, `complete_goal`, `drop_goal`, `cancel_reminder`, `drop_lesson`, `manage_task`, `lookup_toolbook` and any others the command prints).

- [ ] **Step 2: For each, read its schema and decide**

For every tool printed, run `node scripts/livecheck.js --describe <tool>` and choose exactly one:
1. **Undo partner** of a tier 2 probe already written (for example `drop_goal`, `cancel_reminder`, `forget_memory`, `clear_instruction`, `drop_lesson`, `manage_task`): add a standalone tier 2 probe with a clean-refusal check, `write("drop_goal", { id: 999999 }, cleanAnswer)`, so the tool is probed directly with an id that does not exist.
2. **Safe to write against the temp DB:** add a tier 2 probe with arguments built from the `--describe` output, using `okResult` if you can build a valid call and `cleanAnswer` if you can only build a refusal.
3. **Reaches a person, spends autonomously or is paid:** add it to `NEVER_RUN` in `safety.js` with a one-sentence reason, and add its name to the list in the first safety test only if it falls in a category that test already names.
4. **Belongs to a later sub-project:** add it to `DEFERRED` as `"sub-project N: why"`.

- [ ] **Step 3: Repeat until the list is empty**

Run: `node scripts/livecheck.js --list-unprobed --no-report`
Expected: `0 tools need a probe or a never-run entry.` and exit code 0.

- [ ] **Step 4: Run the guard tests and commit**

Run: `node --test tests/livecheckSafety.test.js tests/livecheckProbes.test.js tests/livecheckRun.test.js`
Expected: PASS.

```bash
git add scripts/livecheck tests/livecheckSafety.test.js
git commit -m "feat(livecheck): every registered tool now has a probe, a never-run reason or a deferral

--list-unprobed is empty, so a tool added later fails the run until someone decides what to do with it.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

#### Part B: tier 3, the guided walk

- [ ] **Step 5: Write the failing test**

```js
// tests/livecheckManual.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChecklists, walk } from "../scripts/livecheck/manual.js";

const owner = `# Checks only the owner can run

## 1. WhatsApp delivery of each kind

| # | say | expected on the phone | expected in audit log |
|---|---|---|---|
| 1.1 | "Make me a 2 page PDF" | One PDF, 2 pages | \`document_attachment_sent\` |
| 1.2 | "Make 3 slides on X" | One .pptx | \`document_attachment_sent\` |
`;
const phone = `## Checklist for the phone

### Pairing

- [ ] Installs and opens without a crash.
- [ ] **(must refuse)** A file over 15 MB is refused before anything is sent.
`;

test("parseChecklists reads the owner table and the phone checklist", () => {
  const steps = parseChecklists({ ownerChecks: owner, phoneReadme: phone });
  assert.deepEqual(
    steps.map((s) => s.id),
    ["owner-1.1", "owner-1.2", "phone-1", "phone-2"],
  );
  assert.equal(steps[0].step, '"Make me a 2 page PDF"');
  assert.equal(steps[0].expected, "One PDF, 2 pages");
  assert.equal(steps[0].group, "1. WhatsApp delivery of each kind");
  assert.equal(steps[3].mustRefuse, true);
  assert.equal(steps[2].group, "Pairing");
});

test("the real checklists parse into many steps with unique ids", () => {
  const steps = parseChecklists({
    ownerChecks: readFileSync("docs/audit/NEEDS-OWNER.md", "utf8"),
    phoneReadme: readFileSync("android/README.md", "utf8"),
  });
  assert.ok(steps.filter((s) => s.source === "owner").length >= 30);
  assert.ok(steps.filter((s) => s.source === "phone").length >= 30);
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length);
});

test("walk records pass, fail with a note, and skip", async () => {
  const steps = parseChecklists({ ownerChecks: owner, phoneReadme: phone }).slice(0, 3);
  const answers = ["p", "f", "s"];
  const notes = ["", "arrived twice"];
  const ask = async (question) => (/note/i.test(question) ? notes.shift() ?? "" : answers.shift());
  const rows = await walk({ steps, ask, log: () => {} });
  assert.deepEqual(rows.map((r) => r.status), ["PASS", "FAIL", "SKIPPED"]);
  assert.equal(rows[1].note, "arrived twice");
  assert.equal(rows[0].tool, "manual:owner-1.1");
  assert.equal(rows[0].tier, 3);
});
```

- [ ] **Step 6: Run it to see it fail**

Run: `node --test tests/livecheckManual.test.js`
Expected: FAIL, cannot find module.

- [ ] **Step 7: Write `manual.js`**

```js
// scripts/livecheck/manual.js
const clean = (text) => text.trim();

/** Steps from the owner-only table (rows start with a number like 1.1) and the phone checklist (- [ ] lines). */
export function parseChecklists({ ownerChecks, phoneReadme }) {
  const steps = [];
  let group = "";
  for (const line of ownerChecks.split(/\r?\n/)) {
    const heading = line.match(/^#{2,3}\s+(.*)$/);
    if (heading) {
      group = clean(heading[1]);
      continue;
    }
    if (!/^\|\s*\d+\.\d+\s*\|/.test(line)) continue;
    const cells = line.split("|").slice(1, -1).map(clean);
    steps.push({ id: `owner-${cells[0]}`, source: "owner", group, step: cells[1] ?? "", expected: cells[2] ?? "", mustRefuse: false });
  }
  group = "";
  let n = 0;
  let inChecklist = false;
  for (const line of phoneReadme.split(/\r?\n/)) {
    const heading = line.match(/^(#{2,3})\s+(.*)$/);
    if (heading) {
      if (/^Checklist for the phone/i.test(clean(heading[2]))) inChecklist = true;
      group = clean(heading[2]);
      continue;
    }
    const item = line.match(/^- \[ \]\s+(.*)$/);
    if (!inChecklist || !item) continue;
    n += 1;
    steps.push({
      id: `phone-${n}`,
      source: "phone",
      group,
      step: clean(item[1].replace(/\*\*\(must refuse\)\*\*\s*/, "")),
      expected: "",
      mustRefuse: /\*\*\(must refuse\)\*\*/.test(item[1]),
    });
  }
  return steps;
}

/** One step at a time: p = pass, f = fail (asks for a note), s = skip. */
export async function walk({ steps, ask, log }) {
  const rows = [];
  for (const [index, step] of steps.entries()) {
    log(`\n[${index + 1}/${steps.length}] ${step.id}  (${step.group})`);
    log(step.step);
    if (step.expected) log(`Expected: ${step.expected}`);
    if (step.mustRefuse) log("This one must be REFUSED. If it works, that is a fail.");
    const answer = String(await ask("p = pass, f = fail, s = skip: ")).trim().toLowerCase();
    const status = answer === "p" ? "PASS" : answer === "f" ? "FAIL" : "SKIPPED";
    const note = status === "FAIL" ? String(await ask("Note (what happened): ")).trim() : "";
    rows.push({ tool: `manual:${step.id}`, module: step.source, tier: 3, status, ms: 0, note });
  }
  return rows;
}
```

- [ ] **Step 8: Run it to see it pass**

Run: `node --test tests/livecheckManual.test.js`
Expected: PASS (3 tests). If the real-file test fails on counts, print `parseChecklists(...)` group by source and adjust the heading detection to the file's real headings; do not lower the thresholds without reading the files.

- [ ] **Step 9: Wire `--manual` into the CLI**

In `scripts/livecheck.js` add these imports at the top:

```js
import readline from "node:readline/promises";
import { parseChecklists, walk } from "./livecheck/manual.js";
```

Then, directly after the `for (const row of planned) { ... }` loop that fills `rows` (inside the `try`), add:

```js
    if (values.manual) {
      const steps = parseChecklists({
        ownerChecks: readFileSync("docs/audit/NEEDS-OWNER.md", "utf8"),
        phoneReadme: readFileSync("android/README.md", "utf8"),
      });
      const rl = io.ask ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        rows.push(...(await walk({ steps, ask: io.ask ?? ((question) => rl.question(question)), log })));
      } finally {
        rl?.close();
      }
    }
```

Add a test to `tests/livecheckCli.test.js`:

```js
test("--manual walks the checklists with the injected answers and records them", async () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "livecheck-out-"));
  try {
    const io = capture();
    await main(["--manual", "--out", out, "--only", "get_weather"], {
      env: {},
      log: io.log,
      probes: [],
      ask: async () => "s",
      now: () => new Date("2026-12-09T10:00:00Z"),
    });
    const json = JSON.parse(readFileSync(path.join(out, "livecheck-2026-12-09.json"), "utf8"));
    assert.ok(json.rows.some((row) => row.tool.startsWith("manual:owner-")));
    assert.ok(json.rows.some((row) => row.tool.startsWith("manual:phone-")));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
```

Run: `node --test tests/livecheckCli.test.js tests/livecheckManual.test.js`
Expected: PASS.

- [ ] **Step 10: Commit**

```bash
git add scripts/livecheck.js scripts/livecheck/manual.js tests/livecheckManual.test.js tests/livecheckCli.test.js
git commit -m "feat(livecheck): a guided walk through the owner and phone checklists

NEEDS-OWNER.md and the phone checklist in android/README.md are read as data, so the walk always matches the documents. Each step records pass, fail with a note, or skip, and must-refuse steps say so before asking.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: The first real report (local, then the VM)

**Files:**
- Create: `docs/audit/livecheck-<date>.md` and `.json` (generated)
- Modify: `docs/audit/tool-matrix.md` (replace the CODE-ONLY status of tools that now have a real result, with a pointer to the report)

**Interfaces:**
- Consumes: everything above.
- Produces: the committed first report, which lists every failure for triage.

- [ ] **Step 1: Run the full existing suite in three parts to prove nothing regressed**

```bash
node --test --test-reporter=tap $(ls tests/*.test.js | sed -n '1,50p') > ../livecheck-suite-1.tap
node --test --test-reporter=tap $(ls tests/*.test.js | sed -n '51,100p') > ../livecheck-suite-2.tap
node --test --test-reporter=tap $(ls tests/*.test.js | sed -n '101,200p') > ../livecheck-suite-3.tap
grep -c "^not ok" ../livecheck-suite-*.tap
```
Expected: `0` failures in each part. (The owner's untracked `unslop/` folder has known failing tests; it is not under `tests/` and is left alone.) Run each part with a 10-minute limit and in the background if the harness kills long commands.

- [ ] **Step 2: Local dry run of tiers 1 and 2**

```bash
node scripts/livecheck.js --writes --out docs/audit
```
Expected: a table, `Report: docs/audit/livecheck-<date>.md`, exit code 0 or 1. SKIPPED rows for keys not on this PC are normal.

- [ ] **Step 3: Check the report for leaked secrets**

```bash
while IFS='=' read -r k v; do v="${v%\"}"; v="${v#\"}"; [ "${#v}" -ge 8 ] && grep -qF -- "$v" docs/audit/livecheck-*.md docs/audit/livecheck-*.json && echo "LEAK: $k"; done < config.env
```
Expected: no output. If a line prints `LEAK: <name>`, stop: delete the two report files, find where that value reached a note, fix the redactor or the probe, and re-run Step 2. Print key names only, never values.

- [ ] **Step 4: Ask the owner before touching the VM**

Stop and ask: "The harness is ready. Running it on the VM needs its keys and a deploy of this branch. Deploy the branch to the VM and run tiers 1 and 2 there?" Do not deploy or SSH without a yes. If yes, follow `spectra-server-deploy`: copy the branch to a scratch checkout under `/tmp` on the VM (not `~/spectra-assistant`), run `node scripts/livecheck.js --writes --out /tmp/livecheck-out` there with `config.env` loaded from the live checkout read-only, copy only the resulting `.md` and `.json` back, and remove the scratch checkout. Use `ssh -i <key> -o BatchMode=yes` with the key path wrapped in a shell function, and write any server-side script to a file.

- [ ] **Step 5: Walk tier 3 with the owner**

Ask the owner for a time. Then run `node scripts/livecheck.js --manual --no-report --only get_weather` in the owner's terminal (use the `!` prefix so it is interactive) and, when the walk is done, run it once more without `--no-report` so the answers land in the report. Do not answer any step for the owner.

- [ ] **Step 6: Update the tool matrix**

For each tool the report shows as PASS that the matrix lists as CODE-ONLY, change its status cell to `VERIFIED (livecheck <date>)`. For each FAIL, add a row to a new "Open from livecheck" section at the end of `docs/audit/tool-matrix.md` with the report note. Do not fix any tool in this task.

- [ ] **Step 7: Commit the report and the matrix**

```bash
git add docs/audit/livecheck-*.md docs/audit/livecheck-*.json docs/audit/tool-matrix.md
git commit -m "docs(audit): first livecheck report and the tool matrix it settles

Real runs now stand behind the tools that were CODE-ONLY. Every FAIL is listed with its cause for triage; nothing was fixed in this change.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 8: Hand the failures to the owner**

Summarise in chat: counts per status, each FAIL with its note, anything SKIPPED for a missing key, and a recommended order to fix them. Ask which to fix first. Fixes become separate bounded changes.

---

## Self-review against the spec

**Spec coverage**
- Entry point and flags: Task 5 (`--tier` replaced by `--writes` and `--manual`, see Deviations).
- Shared registry refactor: Task 1.
- Probes with tier, args, expect, cleanup, UNPROBED and STALE: Tasks 3, 5, 6, 7, 8.
- Tier 1, 2, 3: Tasks 6, 7, 8. Tier 1b: explicitly out of this plan (Deviations).
- Safety rules enforced in code (never-run list, `--writes`, ceilings, redaction, no live DB): Tasks 2, 3, 5.
- Report (table, md, json, diff, exit codes): Tasks 4, 5.
- The harness's own tests: Tasks 1 to 8.
- Done criteria 1 (zero UNPROBED/STALE): Task 8 Part A. 2 (tier 1 on the VM): Task 9 Steps 2 and 4. 3 (tier 2 clean): Task 9. 4 (20 CODE-ONLY real results): Task 9 Step 6. 5 (tier 3 walked): Task 9 Step 5. 6 (suite passes): Task 1 Step 5 and Task 9 Step 1. 7 (report committed with failures): Task 9 Steps 7 and 8.

**Known soft spots to watch while executing**
- Tool results for `add_goal`, `add_reminder`, `set_instruction`, `remember_lesson` and `schedule_task` were assumed to carry an `id`; `undoWith` skips cleanup when it is missing, and Task 7 Step 2 is where that gets confirmed.
- Probe arguments for the integration tools in Task 6 follow each tool's schema as read during planning; real runs may show a stricter validation than the schema states.
- `fetch` counts exclude axios-based tools; the report says so.
