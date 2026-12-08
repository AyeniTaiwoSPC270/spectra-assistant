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

## Not yet

Diffs and approvals in the app, chat `/code` commands, repo memory, checkpoints and undo,
worktrees, hooks, skills, LSP. Each arrives in its own phase; the spec lists them.
