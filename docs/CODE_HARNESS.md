# Coding sessions

Spectra can work in a repository the way a coding agent does: read it, edit it, run its tests,
and tell you honestly whether the change was verified. Everything happens inside
`SPECTRA_WORKSPACE` on the server, under the same rules the shell tool already obeys.

## Starting

The commands below drive the server-bound harness, so they carry `--legacy` (or `--server <url> --token <t>`). Plain `spectra-code` is the standalone tool; see `docs/SPECTRA_CODE.md`.

```
node bin/spectra-code.js --legacy ~/work/spectra-assistant
node bin/spectra-code.js --legacy ~/work/repo --mode acceptEdits
node bin/spectra-code.js --legacy ~/work/repo --print "fix the failing add test"
node bin/spectra-code.js --legacy ~/work/repo --resume 12
```

`SPECTRA_ROUTE_CODE` must be set, or there is no model for coding. A blank route means
coding is off rather than quietly borrowing the chat models.

## Modes

| Mode | Edits | Commands |
| --- | --- | --- |
| `manual` | asks | asks for anything that is not a plain read or test |
| `acceptEdits` | allowed | asks as above |
| `plan` | refused | plain reads only; the answer is a plan |
| `auto` | allowed | plain commands run; anything on the shell ask-list (installs, `git push`, `rm -rf`) still asks |
| `dontAsk` | allowed | a question becomes a refusal |
| `bypassPermissions` | allowed | allowed except commands the shell never runs; needs `.spectra/bypass-ok` |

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

## Where sessions run

With the server running (`pm2 spectra`), coding sessions run **on the server**, in a folder under
`SPECTRA_WORKSPACE`. The chat, the app and a laptop are all clients of the same loop, so a session
started from one can be watched, answered and stopped from any of the others. At most two sessions
run at once, and one per repository. If the server restarts, a session that was mid-turn is closed as
`failed` rather than left holding the repository.

## From chat

`/code` works on WhatsApp, Telegram and the web chat, owner only, with no model involved.

| Command | Does |
| --- | --- |
| `/code` | The active session, its mode, its last three events and anything waiting on you |
| `/code <what to do>` | Starts a session in the remembered repository, in `manual` mode |
| `/code use <repo>` | Remembers a repository (a folder name under the workspace) |
| `/code sessions` | The five most recent |
| `/code diff` | The change against `HEAD`: files, lines added and removed, then the first 60 lines |
| `/code mode <mode>` | Applies from the next turn; refused while a turn is running |
| `/code stop` | Cancels the current turn |
| `/code approve <id>` / `/code reject <id>` | Answers an approval |

## From the app

Home has a **Code** button. It lists the repositories it finds under the workspace (branch, and whether
there are uncommitted changes) and recent sessions. Starting one asks for a goal and a mode. A session
screen shows its status, a mode chip (tap to cycle `Ask first`, `Edits allowed`, `Plan only`, `Auto`),
a Stop button, the checklist, what it did, a diff view and an approval card with Allow and Deny. The
app never offers `bypassPermissions`, and cannot start a session outside the workspace.

`Done, unverified` is shown in the attention colour with those words. It means files changed and no
passing test or build followed. It is never worded as success.

## From a laptop

```
node bin/spectra-code.js demo --server https://host --token <paired token> --print "fix the add test"
```

`SPECTRA_CODE_SERVER` and `SPECTRA_CODE_TOKEN` can stand in for `--server` and `--token`, but only when you also pass `--legacy` (or `--server`); on their own they no longer switch the launcher to this mode. The argument is the
repository's folder name on the server. In this mode the CLI opens no database and needs no model
route of its own: it starts the session, prints events as they happen, asks `[y/N]` for each approval
and reports how the session ended. Without `--server` it runs locally exactly as before.

## Approvals

An approval is a row in `code_approvals`, so it survives a process restart and can be answered from
another device. It is answered from chat, the app or the CLI, and if nobody answers within 30 minutes it
is refused and the loop is told so. A deny rule in `.spectra/code.json` is checked before an approval is
ever offered, so no answer can override one.

## What she knows at the start of a turn

The prompt is assembled from capped sections, so no one of them can crowd out the rest. Anything the
repository or a note supplied is quoted as `Repository data`, so a README that says "ignore your rules"
is content, not an instruction.

| Section | Cap (characters) | Where it comes from |
| --- | --- | --- |
| Role and rules | 600 | Fixed text, plus the mode and what it means |
| Instructions | 8 000 | `AGENTS.md`, else `CLAUDE.md`, else `.spectra/instructions.md` |
| Memory | 3 000 | Up to 8 notes for this repository, best match first |
| Repo map | 1 500 | Folder file counts, manifests and the commands they declare |
| Checklist | 1 500 | Her own todo list |
| Recent events | 2 000 | The last 12, one line each |

`/code context` prints each section's size against its cap, so prompt bloat is visible.

## `/code init`

Writes a draft `AGENTS.md` from what the repository declares: its name and description, the commands in
its manifests (`yarn test` only if `package.json` has a `test` script; `pytest` only if `pyproject.toml`
mentions it; `cargo test`; `go test ./...`) and a folder map. When nothing is declared it says the
commands were not detected rather than guessing. It refuses to overwrite an existing file unless you
pass `--force`.

## Memory

Notes are facts worth keeping about one repository: where something lives, why a workaround exists,
what broke last time. A session can add one with the `remember_note` tool (it cannot name another
repository), and you can use `/code remember <text>`, `/code memory [query]` and `/code forget <id>`.
A repository holds at most 200 notes of up to 2 000 characters, and a repeated note is not stored twice.
Notes are ranked by how many words they share with the task and how recently they were touched.
There are deliberately no embeddings: retrieval works with the network down and can be explained when
it picks the wrong note.

## Long sessions

Once about 40 events have built up since the last compaction, or the conversation passes roughly 24 000
tokens, older messages are replaced by one paragraph, written by the `code` model, that restates the task.
It keeps every file path, command and failure code, keeps anything that was denied marked as denied, and
leaves file bodies out. The last 12 messages stay in full, and the cut never separates a tool result from
the call that made it. If the summary cannot be written, the session carries on uncompacted.

## Undo

Before the first write of every turn, the harness takes a **checkpoint**: a commit object holding the
whole working tree (tracked and untracked, gitignored files left out) on a private ref
`refs/spectra/<session>/<n>`. It is built with a temporary index, so your real index, `HEAD` and branch are
not touched, and work you had staged stays staged. A turn that writes nothing takes none.

| Command | Does |
| --- | --- |
| `/code checkpoints` | The last five, newest first |
| `/code undo [n]` | Restores the nth most recent checkpoint (default 1) |

`/code undo` puts files back and deletes files that were created since; it does **not** move `HEAD`, rewrite a
commit or stage anything. It refuses while a turn is running, refuses in the middle of a merge, and only
accepts a checkpoint that belongs to the session. The event log keeps the mistake and the undo as a
`rollback` event, and the next prompt tells the model the change was undone so it does not repeat it.
A repository with no commits yet cannot be checkpointed; the log says `NO_COMMITS` and the write still goes ahead.

## The queue

Every command that installs, builds or tests, and any command on the shell's ask-list, goes through one FIFO
queue per server, so a second session waits instead of making the first one's timings a lie. A command that has
to wait records `POSITION_n` in the session's log. `/code queue` shows what is running and what is waiting,
and for how long.

## Worktrees

A parallel task gets its own git worktree under `.spectra/worktrees/<name>` on a branch named
`spectra/<session>-<unit>`. The folder is added to the repository's local git exclude, so it never appears in
`git status` or in a checkpoint. At most three exist at once. Task branches always start with `spectra/`, and a
protected branch (`main`, `master`, `trunk`, `develop`, `release`) is refused. A clean worktree is removed when
its task ends; a dirty one is kept.

## Batch mode

`/code batch <goal>` asks the `code` model to split a goal into at most four independent units, each naming the
files it will touch. Units that share a file are merged into one, because two agents in one file is a conflict
with extra steps. The units then run **one at a time**, each in its own worktree: the isolation is from your
working tree, not a way to use more of one CPU. After each unit its changes are committed on its branch and merged
into the checked-out branch, but only if that checkout is clean. A conflict is aborted, the paths are reported,
the unit's worktree is kept, and the units after it stay queued. `/code jobs` lists the units and their states.
If the server restarts mid-batch, the unit that was running is marked failed and the rest cancelled.

## Extensions

A repository can teach the harness through files under `.spectra/`. Nothing here is global, and nothing is
installed from elsewhere.

```
.spectra/
  code.json                    permissions, hooks, MCP read-only marks
  skills/<name>/SKILL.md       knowledge, loaded on demand
  commands/<name>.md           a prompt you run as /code <name>
  agents/<name>.md             a specialist with its own tool list
```

Files use a small frontmatter block (`name`, `description`, and `tools` or `model` for agents). A file with no
name or an invalid one is skipped with a warning; it never disables the rest. Names are lowercase letters,
digits and dashes, and a name is checked before any path is built from it.

### Hooks

A hook is a shell command run at an event: `preTool`, `preCommand` (both can block), `postEdit` and `onStop`.

```json
{ "hooks": {
  "postEdit":   [{ "command": "npx prettier --write ${FILES}", "timeoutSeconds": 60 }],
  "preCommand": [{ "command": "yarn lint", "blocking": true }] } }
```

- Only `${FILES}`, `${TOOL}` and `${SESSION}` are filled in, each shell-quoted. Any other `${NAME}` becomes an empty
  string, so a template cannot read `config.env` or the environment.
- A **blocking** hook that exits non-zero, times out, or cannot run stops the action (it fails closed) with its
  output as the reason (`HOOK_BLOCKED`). A non-blocking hook only adds its output, capped at 2 000 characters.
- A hook can say no. It can never say yes: it cannot allow what the mode denies, change the mode or change the tool list.
- If `postEdit` rewrote a file, the next edit to it is refused as `STALE_READ` until it is read again.
- A hook the shell would never run (`rm -rf /`) is refused. Every run is audited (`code_hook_ran`, `code_hook_blocked`).
- **Hooks are off until you turn them on**, per repository, with `/code hooks on` (or `SPECTRA_CODE_HOOKS=1`). A
  repository's own config cannot switch them on, because a cloned repository could otherwise run a command on you
  just by shipping one. A session in a repository with hooks that are off says so once in its log.

### Skills and commands

A **skill** is instructions. The model sees only names and one-line descriptions; it loads the text with `use_skill`,
which returns it wrapped as repository data and capped at 8 000 characters. `/code skill <name>` queues one for your
next goal instead. A **command** is a prompt you run with `/code <name> [details]`, with `$ARGUMENTS` replaced
by exactly what you typed. A repository can add commands but never shadow a built-in such as `stop` or `undo`, and
`/code commands` lists them. If a name is both a skill and a command, the command wins.

### Subagents

An agent file lists the tools it may have. `delegate_coding_agent` (or `/code agent <name> <goal>`) makes a worktree,
runs a normal session there with exactly those tools, and returns a short summary: what it said, how many files
changed, whether it was verified. It runs under the parent's mode, so it cannot be looser than the session that asked.
Without a `tools:` line an agent can only read. It can never be given the delegation tool: depth is one. Its cost is
recorded in `code_jobs`, and if it fails its worktree is kept.

### MCP

The MCP servers Spectra already has can be offered to a coding turn as `<server>__<tool>`. They are **off** until you
run `/code mcp on` for the repository (or set `SPECTRA_CODE_MCP=1`), because they are your servers, not the repository's.
In `manual` and `acceptEdits` they ask first. In `plan` they are denied unless `code.json` lists the server under
`mcp.readOnly`. A configured server that gave no tools is reported once per session rather than silently skipped.
The repository's `mcp.enabled` flag is ignored.

## Code intelligence

Symbol-level navigation through a language server: `lsp_definition`, `lsp_references`, `lsp_hover`, `lsp_symbols` and
`lsp_diagnostics`. All five only look, so `plan` mode may use them. Lines and columns are counted from 1 in the tools and
converted for the server, so the model and the server cannot disagree by one.

**It is off by default.** A TypeScript language server is 150 to 300 MB resident and competes with the bot for one core, so
turning it on is a decision: set `SPECTRA_CODE_LSP=1`. Then, for a repository, a server is used only when both halves are true:
the repository declares the language (`tsconfig.json` or a `package.json` mentioning `typescript`, `pyproject.toml`,
`go.mod`, `Cargo.toml`) and the server's program is on `PATH` (`typescript-language-server`, `pyright-langserver` or
`pylsp`, `gopls`, `rust-analyzer`). Nothing is ever installed. With no server the tools are not offered at all, because a
tool that always fails is worse than none, and `grep` still works.

- One server at a time, started on the first symbol request, closed after ten idle minutes and when the session ends.
- After an edit, if a server is already running, its diagnostics for that file (the first ten, errors first) are added to
  the edit's result as text. A type error is information, never a refusal, and an edit never starts a server.
- Requests time out after 10 seconds, a message over 8 MB is refused, and a server that dies is replaced on the next request.
- `/code lsp` reports whether it is on, which server, and whether it is running; `/code lsp restart` stops it.
- `code.json` can name a different program per language (`{"lsp": {"typescript": {"command": "...", "args": [...]}}}`). That
  override is honoured only where you have trusted the repository's config with `/code hooks on`, because a program named in a
  cloned repository would otherwise start just because language tools are on.

## Notebooks

`notebook_read`, `notebook_edit`, `notebook_insert` and `notebook_delete` work on `.ipynb` files as numbered cells, never
running them. Reading shows each cell's source and a one-line summary of each output (never the data, so no base64).
Editing replaces one cell's source and leaves every output, the execution count and the notebook's metadata exactly as they
were; the file keeps its own indentation and trailing newline. Clearing a cell's outputs is a separate, explicit
`clearOutputs: true`. A new cell gets an id when the others have one. Notebooks over 5 MB are refused rather than truncated,
a file that is not a notebook is refused as `NOT_A_NOTEBOOK`, and a refused edit writes nothing. Editing a notebook is a
write like any other: it asks in `manual`, is refused in `plan`, and is covered by the turn's checkpoint.

## Not yet

Installing language servers, code actions and rename through the server, several servers at once, and running notebook cells. These are left out on purpose; the specs list them.
