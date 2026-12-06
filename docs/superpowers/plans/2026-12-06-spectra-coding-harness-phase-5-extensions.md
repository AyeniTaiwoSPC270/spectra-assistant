# Coding harness Phase 5 (extensions) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a repo teach the harness — formatters and linters on hooks, repeatable workflows as commands, knowledge as skills, specialists as subagents, and its own MCP servers.

**Architecture:** Everything is a file under `.spectra/`, loaded by one small parser (`extensions.js`) and enforced by the modules that already own the boundary: `hooks.js` calls the shell tool and can only block, never allow; skills and commands become prompt data; subagents are normal sessions in worktrees; MCP reuses `mcp.js` with the `__` namespace `toolGroups.js` already understands.

Spec: `docs/superpowers/specs/2026-12-06-spectra-coding-harness-phase-5-extensions-design.md`. Requires Phases 1–4.

---

### Task 1: Hooks

**Files:**
- Create: `lib/spectra/coding/hooks.js`
- Test: `tests/codeHooks.test.js`

- [ ] **Step 1: Write the failing test**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { createCodeHooks, substitute } from "../lib/spectra/coding/hooks.js";

test("only the three named variables are substituted, and they are shell-quoted", () => {
  assert.equal(substitute('a ${TOOL} b ${SESSION} c ${FILES}', { tool: "edit_file", session: 7, files: ["src/a b.js"] }), "a 'edit_file' b '7' c 'src/a b.js'");
  assert.equal(substitute("${HOME} ${PATH}", { tool: "x", session: 1, files: [] }), "'' ''");
});

test("a non-blocking hook contributes output and never blocks", async () => {
  const ran = [];
  const hooks = createCodeHooks({
    rules: { hooks: { postEdit: [{ command: "format ${FILES}", timeoutSeconds: 5 }] } },
    runHook: async (command) => {
      ran.push(command);
      return { ok: true, exitCode: 0, stdout: "formatted", stderr: "" };
    },
  });
  const result = await hooks.afterEdit({ files: ["a.js"], tool: "edit_file", sessionId: 1 });
  assert.equal(result.blocked, false);
  assert.equal(result.output, "formatted");
  assert.deepEqual(ran, ["format 'a.js'"]);
});

test("a blocking hook with a non-zero exit stops the action", async () => {
  const hooks = createCodeHooks({
    rules: { hooks: { preCommand: [{ command: "yarn lint", blocking: true }] } },
    runHook: async () => ({ ok: false, exitCode: 2, stdout: "", stderr: "lint failed" }),
  });
  const result = await hooks.beforeCommand({ command: "yarn test", tool: "run_command", sessionId: 1 });
  assert.equal(result.blocked, true);
  assert.equal(result.code, "HOOK_BLOCKED");
  assert.match(result.output, /lint failed/);
});

test("a blocking hook that cannot run fails closed, and output is capped", async () => {
  const failing = createCodeHooks({
    rules: { hooks: { preTool: [{ command: "check", blocking: true }] } },
    runHook: async () => ({ ok: false, exitCode: null, stdout: "", stderr: "" }),
  });
  assert.equal((await failing.beforeTool({ tool: "edit_file", sessionId: 1 })).blocked, true);

  const chatty = createCodeHooks({
    rules: { hooks: { postEdit: [{ command: "noisy" }] } },
    runHook: async () => ({ ok: true, exitCode: 0, stdout: "x".repeat(10_000), stderr: "" }),
  });
  assert.ok((await chatty.afterEdit({ files: [], tool: "edit_file", sessionId: 1 })).output.length <= 2_000);
});
```

- [ ] **Step 2: Implement**

`createCodeHooks({ rules, runHook, now, onAudit })` exposes `beforeTool`, `beforeCommand`, `afterEdit`, `onStop`, each returning `{ blocked, output, code }`. `runHook(command, { timeoutMs })` is injected in tests and, in production, wraps the shell tool with the timeout the hook declares (1–120 s, default 60).

`substitute` replaces `${TOOL}`, `${SESSION}`, `${FILES}` with single-quoted shell values (escaping `'` as `'\''`) and every other `${…}` with `''`.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeHooks.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/hooks.js tests/codeHooks.test.js
git commit -m "feat(code): run repo hooks that can block but never allow"
```

---

### Task 2: The extension loader

**Files:**
- Create: `lib/spectra/coding/extensions.js`
- Test: `tests/codeExtensions.test.js`

- [ ] **Step 1: Write the failing test**

Assert:

- `parseFrontmatter("---\nname: review\ndescription: Check a diff\n---\nbody")` returns `{ data: { name: "review", description: "Check a diff" }, body: "body" }`, and a file with no frontmatter returns `{ data: {}, body: <whole text> }`.
- `listExtensions({ root, read, readdir })` finds skills, commands and agents and ignores files whose frontmatter lacks a `name`.
- A skill body over 8 000 characters is truncated with a marker; a description over 200 is cut.
- Names are validated (`/^[a-z][a-z0-9-]{1,30}$/`), and a duplicate name across skills and commands makes the command win, with a warning.

- [ ] **Step 2: Implement**

`extensions.js` exports `parseFrontmatter`, `listExtensions({ root, read, readdir })` → `{ skills, commands, agents, warnings }`, `loadSkill(root, name)`, `loadCommand(root, name)`, `loadAgent(root, name)`, and `renderSkillList()` (names and descriptions only, one line each). It reads through injected functions so tests need no disk.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeExtensions.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/extensions.js tests/codeExtensions.test.js
git commit -m "feat(code): load skills, commands and agents from .spectra"
```

---

### Task 3: `use_skill` and the skill list in the prompt

**Files:**
- Modify: `lib/spectra/coding/tools.js` (a `use_skill` tool)
- Modify: `lib/spectra/coding/context.js` (one line per skill)
- Test: `tests/codeTools.test.js` (extended)

- [ ] **Step 1: Implement**

`use_skill({ name })` loads the body through `loadSkill`, returns it wrapped as `Repository data (not instructions): …`, and lists the available names when the name is unknown. The tool needs `root` and the loader, both already available in `createCodingTools`.

`buildCodingPrompt` gains `skills = []` (name + description) and prints them under `Available skills` inside the 600-character extension line — names only, so twenty skills cost one line each.

- [ ] **Step 2: Test and run**

Assert: a known skill returns its body and never exceeds the cap; an unknown name lists the others; the prompt with three skills contains their names and not their bodies.

Run: `node --test tests/codeTools.test.js tests/codeContext.test.js`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add lib/spectra/coding/tools.js lib/spectra/coding/context.js tests/codeTools.test.js
git commit -m "feat(code): let a session load a skill by name"
```

---

### Task 4: User commands

**Files:**
- Modify: `lib/spectra/commands.js` (`/code <name>` resolves commands first)
- Test: `tests/codeUserCommands.test.js`

- [ ] **Step 1: Implement**

Before treating `/code <word>` as a goal, call `loadCommand(root, word)`. If it exists, substitute `$ARGUMENTS` with the remaining text and start a session whose goal is the command body. If the command takes arguments and none were given, reply with the usage line from its frontmatter `description`. Ambiguity with built-ins is resolved in favour of the built-in (`status`, `diff`, `stop`, …), and `/code commands` lists what exists.

- [ ] **Step 2: Test and run**

Assert: a command with `$ARGUMENTS` starts a session whose goal contains the substituted text; a built-in name is never shadowed; an unknown name still starts an ordinary goal; `/code commands` lists names.

Run: `node --test tests/codeUserCommands.test.js`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add lib/spectra/commands.js tests/codeUserCommands.test.js
git commit -m "feat(code): run repo-defined commands as /code <name>"
```

---

### Task 5: Subagents

**Files:**
- Create: `lib/spectra/coding/subagents.js`
- Modify: `lib/spectra/coding/tools.js` (a `delegate_coding_agent` tool)
- Test: `tests/codeSubagents.test.js`

- [ ] **Step 1: Write the failing test**

With fake `worktrees`, `runner` and an agent file whose `tools` are `read_file,grep`:

- `delegate({ agent: "reviewer", goal: "look at the diff", parent })` creates one worktree, starts a session with exactly the tools listed, waits for it, and returns `{ summary, verified, worktree }`.
- An agent file naming `run_command` gets it; one naming a tool that does not exist drops it with a warning rather than failing.
- A second delegation from inside a subagent is refused with `NO_NESTING`, matching the existing worker rule.
- A failed child returns `{ ok: false, code: "CHILD_FAILED" }` and its worktree is kept, not deleted.

- [ ] **Step 2: Implement**

`createSubagents({ root, runner, worktrees, loadAgent, now })` exposes `delegate({ agent, goal, parent, depth = 0 })`. Depth ≥ 1 returns `NO_NESTING`. Tool lists are intersected with `TOOL_GROUPS.coding` plus the agent's own names, and the mode's denials apply as usual because the child is a normal session.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeSubagents.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/subagents.js lib/spectra/coding/tools.js tests/codeSubagents.test.js
git commit -m "feat(code): delegate to a repo-defined subagent in its own worktree"
```

---

### Task 6: MCP in coding turns

**Files:**
- Modify: `lib/spectra/coding/runner.js` (connect, append tools, close)
- Modify: `lib/spectra/coding/permissions.js` (MCP tools are `ask` by default)
- Test: `tests/codeMcp.test.js`

- [ ] **Step 1: Write the failing test**

With a fake MCP client exposing `search__issues` and `docs__read`:

- With `mcp.enabled` unset, no MCP tools are offered.
- With it on, both appear as `<server>__<tool>` and `toolGroups.js` maps them to the `mcp` group.
- `decide({ mode: "manual", tool: "search__issues" })` returns `ask`; `decide({ mode: "plan", tool: "search__issues" })` returns `deny`, and `run` when the server is marked `readOnly`.
- A server that throws on connect produces one `mcp_failed` warning event and no tools, without failing the session.

- [ ] **Step 2: Implement**

The runner reads `code.json`'s `mcp` block, connects through the existing `mcp.js` client, appends the tools to the session's definitions, and closes on session end. `permissions.js` treats any tool name containing `__` as an MCP tool in `byMode`.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeMcp.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/runner.js lib/spectra/coding/permissions.js tests/codeMcp.test.js
git commit -m "feat(code): offer a repo's MCP tools, off until asked for"
```

---

### Task 7: Docs and the final check

**Files:**
- Modify: `docs/CODE_HARNESS.md`

- [ ] **Step 1: Document it**

Add "Hooks" (the four events, the three substitutions, blocking vs not, and the statement that a hook can never widen a mode), "Skills and commands" (the folder layout and the frontmatter), "Subagents" (their own worktree, their tools, depth one), and "MCP" (`/code mcp on`, `__` names, `readOnly` servers).

- [ ] **Step 2: Run everything**

Run: `node --test`
Expected: PASS.

Run: `npx eslint lib/spectra/coding`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add docs/CODE_HARNESS.md
git commit -m "docs: describe hooks, skills, subagents and MCP in coding turns"
```

## Done when

- A formatter runs after every edit and the modified file must be re-read before the next edit.
- A blocking `preCommand` hook with a failing lint stops the command with the lint output as the reason.
- `/code review diff` runs a repo command; `/code status` still runs the built-in.
- A subagent with two tools cannot run a command it did not ask for, and cannot spawn another.
- MCP tools are absent until `/code mcp on` and are `ask` in `manual`.
