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

`SPECTRA_CODE_SERVER` and `SPECTRA_CODE_TOKEN` work instead of the flags. The argument is the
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

## Not yet

Hooks, skills, subagents, LSP and notebooks. Each arrives in its own phase; the spec lists them.
