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

## Not yet

Repo memory, checkpoints and undo, worktrees, hooks, skills, LSP. Each arrives in its own phase; the spec lists them.
