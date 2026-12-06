# Spectra as a coding harness

Status: approved by the owner on 2026-12-06. Phase 1 is specified here in implementable detail; phases 2–6 are named in "Build order" and each gets its own spec when its turn comes.

Spectra already has a shell with approval gates, git tools, a router with per-task routes, MCP, teammates, multi-step runs and a verifier. This makes her a coding agent rather than building a second one: the harness is a tool set, a permission engine, a loop and a session store layered onto what exists.

## Decisions

| Question | Decision |
| --- | --- |
| Where does it edit files | The Oracle VM, inside `SPECTRA_WORKSPACE` (default `~/work`), same jail as `run_command`. |
| Surfaces | A `spectra code` CLI (installable, usable on the VM and locally against the VM), `/code` commands in chat, and a Code section in the Android app. One brain, three skins. |
| Which model | A dedicated `code` provider route, seeded Anthropic-first with the free fallbacks behind it, switchable with `/model code`. Never tied to `chat`. |
| Who chooses the permission mode | The owner, per session, switchable mid-session; the same six modes Claude Code uses. |
| v1 tool surface | `read_file`, `write_file`, `edit_file`, `apply_patch`, `glob`, `grep`, `todo_write`, plus the existing `run_command` and `git_*`. |
| Extensions | Hooks, skills, user-defined `/commands`, subagent definitions in files, MCP inside coding turns. |
| Undo | Per-turn checkpoints with `/code undo`, reverting code and conversation together. |
| Parallelism | One primary session per repo; worktrees for parallel tasks; background sessions; batch splitting. |
| Safety rails | Deny rules in repo config, enforced in every mode. Audit rows for every coding tool call. Clean-tree and dedicated-shell-user rails were declined; both stay available as config. |

## Hardware reality

The VM is 1 vCPU, 5.8 GiB RAM (4.7 available), 31 GB free. Model calls are I/O-bound and overlap freely; builds, installs and test suites are not. Therefore:

- Only one heavy command (anything not classified `run` by `shell.classify`, plus any `npm/yarn/pnpm test`) runs at a time, through one process-wide lock. Others queue, and the queue depth is visible in `/code status`.
- Every command keeps a `timeout_seconds` ceiling (120 default, 600 max, unchanged).
- LSP and notebook support are Phase 6 precisely because a language server is a resident process the core cannot spare yet.

## Architecture

```
lib/spectra/coding/
  session.js      open, resume, close; the event log; status
  tools.js        read_file, write_file, edit_file, glob, grep, todo_write
  patch.js        parse and apply multi-file patches atomically
  permissions.js  the six modes, repo rule file, precedence
  loop.js         the turn loop, caps, cancellation, verification gate
  context.js      prompt assembly (Phase 3 fills it in detail)
  cli.js          the REPL the bin wraps
bin/spectra-code.js
migrations/040_code.sql
```

Wiring: `session.js` and `loop.js` take `{ db, env, now, provider, shell, git, fetchImpl }` like every other module here, so the whole harness is testable without a network or a real repo.

## Data

Migration 040, self-contained (no foreign keys, `IF NOT EXISTS`):

- `code_sessions(id INTEGER PK, repo TEXT, worktree TEXT, mode TEXT, model TEXT, goal TEXT, status TEXT, verify_state TEXT, cost_usd REAL, started_at INTEGER, updated_at INTEGER, ended_at INTEGER)`. `status` is `active`, `paused`, `done`, `cancelled` or `failed`. `verify_state` is `none`, `unverified` or `verified`. Only one `active` row may exist per `(repo, worktree)`.
- `code_events(id INTEGER PK, session_id INTEGER, seq INTEGER, kind TEXT, tool TEXT, verdict TEXT, args_sha TEXT, args_json TEXT, result_code TEXT, diff_stat TEXT, ts INTEGER)`. `kind` is `message`, `tool_call`, `tool_result`, `approval`, `checkpoint`, `note`. `args_json` is truncated to 8 000 characters and never holds file contents — the arguments are recorded as size and hash for writes, exactly like the shell tool records commands.
- `code_todos(id INTEGER PK, session_id INTEGER, seq INTEGER, text TEXT, state TEXT, updated_at INTEGER)`. `state` is `pending`, `active` or `done`.

`code_sessions` carries a partial unique index, `ON code_sessions(repo, worktree) WHERE status = 'active'`, so the database itself enforces one live session per repo rather than the code remembering to.

Not created yet: `code_memory` (Phase 3), `code_checkpoints` (Phase 4). Each arrives with the migration that uses it.

## Provider route

`SPECTRA_ROUTE_CODE` seeds `provider_routes(task='code')` through the existing `seedProviderRoutes` (`INSERT OR IGNORE`, so an existing row wins). Default value:

```
anthropic:claude-haiku-5-5,nvidia/nemotron-3-ultra-550b-a55b:free,groq:openai/gpt-oss-120b,recursive/flint-v1.0:free
```

Coding turns resolve through the same `createProvider().generate` path as everything else, with `task: "code"`. A separate route means a free model can never silently take over chat, and coding can be moved to a stronger model without touching anything else.

## Tools

All paths are relative to the session's repo root; absolute paths and `..` are rejected with `OUTSIDE_REPO`. Every tool returns `{ ok, ... }` or `{ ok: false, code, message }` with the message written for the model to act on, not for a log.

| Tool | Arguments | Behaviour and limits |
| --- | --- | --- |
| `read_file` | `path`, `offset?`, `limit?` | Numbered lines, 2 000-line cap with a truncation note (the same shape as `read_files` in this repo). Binary files refused with `BINARY_FILE`. |
| `write_file` | `path`, `content` | Creates or overwrites. 2 MiB cap, `FILE_TOO_LARGE` above it. Refuses to overwrite a file changed since the session last read it (`STALE_READ`) unless `force` is true. |
| `edit_file` | `path`, `oldString`, `newString`, `replaceAll?` | `oldString` must match exactly once — `NOT_FOUND` with the closest line, or `MULTIPLE_MATCHES` with the count and line numbers — unless `replaceAll`. This is the OpenCode/Claude Code contract and it is what makes edits reviewable. |
| `apply_patch` | `patchText` | `*** Add File`, `*** Update File`, `*** Delete File` sections. Applied to memory, validated, then written together: all files or none, with a rollback on any failure (`PATCH_FAILED`, nothing changed). 20 files and 512 KiB per patch. |
| `glob` | `pattern`, `path?` | Sorted by modification time, 200 results. Uses `git ls-files -co --exclude-standard` in a git repo so `.gitignore` is honoured exactly, with a bounded filesystem walk as fallback. |
| `grep` | `pattern`, `path?`, `glob?`, `maxResults?` | Ripgrep from PATH when present, otherwise a bounded Node scan over tracked files. 100 matches, 30-second ceiling, binary and `.git` skipped. |
| `todo_write` | `todos: [{ text, state }]` | Replaces the session's list, written to `code_todos` and emitted as an event so the CLI and the app both show it. At most 30 items. |

`STALE_READ` needs read tracking to mean anything: each session keeps an in-memory map of `path → sha256` filled by `read_file`, `glob` results and successful writes. A write whose file no longer matches that hash is refused, so the model cannot blindly clobber an edit someone else just made.

`apply_patch` and `edit_file` are the only file-writing tools; neither `write_file` nor `apply_patch` can touch `.git/`, `.spectra/` internals, or the secret paths `shell.js` already refuses to read.

**Tool group `coding`.** These eight tools are added to `toolGroups.js` as a new group offered only when the turn's task is `code`. The router can narrow a turn's tool list but never widen it, so a chat, group or check-in turn can never call `apply_patch` on a repository — the same guarantee that keeps guest turns out of `run_command` today.

Tool failures stay in the conversation as observations. A failed test is information the model acts on, not the end of the turn — only infrastructure failures (cancellation, a dead provider) end a turn.

## Permissions

Six modes, matching Claude Code's names so the mental model transfers:

| Mode | Reads | Writes (`write_file`, `edit_file`, `apply_patch`) | Commands |
| --- | --- | --- | --- |
| `manual` | free | ask | `shell.classify` decides |
| `acceptEdits` | free | free | `shell.classify` decides |
| `plan` | free | denied | reads only; the turn ends with a plan |
| `auto` | free | free | everything except `never` and the ask-list runs free |
| `dontAsk` | free | free | an ask becomes a denial instead of a prompt |
| `bypassPermissions` | free | free | everything but `never` and deny rules |

`plan` is not just "don't write": the loop is told to produce a plan, and no tool that writes is offered at all, so the model cannot burn turns discovering it is blocked.

**Precedence, highest first:** repo `deny` → global `deny` → repo `ask` → repo `allow` → mode default. Deny beats every mode including `bypassPermissions`. `bypassPermissions` additionally requires `.spectra/bypass-ok` in the repo root or `SPECTRA_CODE_BYPASS=1` in the environment; without it the session starts in `auto` and says so.

**Repo rules**, `.spectra/code.json`:

```json
{
  "permissions": {
    "deny":  [{ "tool": "run_command", "match": "pm2 *" }],
    "allow": [{ "tool": "run_command", "match": "yarn test*" }],
    "ask":   [{ "tool": "edit_file", "path": "config.env" }]
  }
}
```

`match` is a glob against the command line; `path` is a glob against the tool's path. An unreadable or invalid file is ignored with a warning event rather than failing the session — a broken config must not silently grant everything, so an invalid file means **no** allow rules apply, only the mode defaults.

`never` rules from `shell.js` keep applying unchanged, and deny rules are checked before an approval is even offered, so an approval can never override a deny.

## The loop

1. Build the system prompt: her identity and the coding role, the repo's instruction file if present, the current todo list, a short repo map, and the last few events. Phase 3 owns the details of this assembly; Phase 1 ships the simple version (identity, instruction file, todo, last 10 events).
2. Call the `code` route with the mode's tool set.
3. Execute each tool call in order, through the permission engine, writing a `code_events` row per call and per result.
4. Append the observations, update the todo list if the model changed it, and call again.
5. Stop when the model returns no tool calls, or when a cap trips — max iterations (60 default, `SPECTRA_CODE_MAX_ITERATIONS`), cost cap (`SPECTRA_CODE_COST_CAP_USD`, default 2.00), or wall clock (20 minutes). A tripped cap closes the turn honestly: what was done, what was not.
6. **Verification gate.** If files changed during the session and no test or build has passed since the last write, the final answer is labelled `unverified` and the model gets one more turn to run the project's checks. It is never reported as done without evidence, which is `verify.js`'s rule applied to coding.

Cancellation reuses the owner stop path already wired on every transport, so "stop" works mid-session from chat and from the CLI.

## Audit

Every session and every call writes to the existing audit table through `audit(db, now, event, detail)` from `actions.js`:

- `code_session_opened` `{ repo, mode, model }`
- `code_tool_call` `{ session, tool, verdict, code? }` (arguments as a hash and size, never contents)
- `code_patch_applied` `{ session, files, added, removed }`
- `code_session_closed` `{ session, status, verify_state, cost_usd }`

## CLI

`bin/spectra-code.js`, declared in `package.json` under `bin` as `spectra-code` plus a `yarn link`-able name.

```
spectra-code [path] [--mode manual|acceptEdits|plan|auto|dontAsk|bypassPermissions]
                   [--model <route>] [--resume <id>] [--print "task"]
```

- Interactive: a prompt showing the repo, branch, mode and unverified marker; `Shift+Tab`-style cycling by typing `/mode`; local commands `/mode`, `/diff`, `/tests`, `/todo`, `/undo`, `/status`, `/quit`.
- `--print` runs one task and exits, printing the final answer and the diff stat — the hook CI or a script would use.
- Phase 1 runs against a local repo only. Phase 2 adds `SPECTRA_SERVER` + token so the same binary drives the VM from the laptop.
- Diffs print unified, in colour when the terminal supports it, and capped at 400 lines with a count of what was cut.

## Build order

1. **Core and minimal CLI** — this document: migration 040, tools, permissions, loop, `code` route, `bin/spectra-code.js`.
2. **Surfaces** — `/code` commands in chat, `/api/code/*`, the Android Code section (sessions, live diffs, approve/reject, mode switch), and `SPECTRA_SERVER` mode for the CLI.
3. **Context and memory** — instruction file plus `/code init`, repo memory with embeddings, compaction and `/code context`, persistent todo in the prompt.
4. **Undo and parallelism** — per-turn checkpoints and `/code undo`, worktrees per task, background sessions, batch splitting, the heavy-command queue made visible.
5. **Extensions** — hooks, skills, user-defined commands, subagent files, MCP tools in coding turns.
6. **LSP and notebooks** — language server bridge, notebook cell editing.

## Verification

- Unit tests per module, no network: permission matrix (every mode × read/write/command × deny rules), `edit_file` match semantics, `apply_patch` atomicity including a mid-patch failure leaving the tree untouched, path escapes (`..`, absolute, symlink out), caps.
- One integration test against a temporary git repo: open a session, edit, patch, run a failing test, edit again, run a passing test, assert `verify_state = verified` and that the audit rows exist.
- A loop test with a scripted fake provider asserting caps, cancellation and that a failed tool stays in the conversation.
- Existing suite must stay green: `node --test tests/` and eslint clean.

## Left out

Subagent orchestration beyond what `agentTeam.js` already does; issue-tracker and PR workflows; cloud/remote sessions; multi-repo sessions; a second copy of the UI in the CLI beyond diffs and approvals. Phase 2 owns the app surfaces; nothing here designs them.
