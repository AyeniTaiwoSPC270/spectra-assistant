# Coding harness Phase 2: surfaces

Status: proposed 2026-12-06. Builds on `2026-12-06-spectra-coding-harness-design.md` and Phase 1 (`docs/superpowers/plans/2026-12-06-spectra-coding-harness-phase-1.md`).

Phase 1 ends with a terminal CLI that owns the loop in-process. Phase 2 moves the loop to the server so one session can be watched, approved and stopped from the phone, from chat, or from a laptop — without three copies of the harness.

## Decisions

| Question | Decision |
| --- | --- |
| Who runs the coding loop | The server (`pm2 spectra`). The CLI, the app and chat are clients; none of them touches files directly when talking to the server. |
| Where a session runs | Inside `SPECTRA_WORKSPACE`, in the repo folder the session names. Same jail and same shell as Phase 1. |
| How progress reaches a client | The existing `/api/events` SSE stream with `code_*` event types, plus `GET /events?afterSeq` so a reconnecting client catches up exactly. |
| How an approval is answered | A row in `code_approvals`, decided from chat, the app or the CLI. Unanswered after 30 minutes it is denied, and the loop is told so. |
| How many runs at once | One active run per session, at most two active sessions overall, and one heavy command at a time across all of them (the Phase 4 queue, introduced here because surfaces make concurrency reachable). |
| Chat surface | `/code …` owner-only commands handled in `handleDirectCommand`, so it works on WhatsApp, Telegram and the web chat. |
| CLI in remote mode | `spectra-code --server https://host --token …` drives a server session. Local mode (Phase 1) still works and still needs no server. |
| Android | A Code section with session list, live log, diff sheet, approval card and mode chip, following the `Gateway → Models → Repository → ui/<feature>` pattern already used by Work, Feed and Control. |
| What the app cannot do | Start a session in an arbitrary path. It offers the repos it finds under `SPECTRA_WORKSPACE` and nothing else. |

## Data

Migration 041, additive and self-contained:

- `code_approvals(id INTEGER PK, session_id INTEGER, call_id TEXT, tool TEXT, args_sha TEXT, args_json TEXT, label TEXT, status TEXT, created_at INTEGER, expires_at INTEGER, decided_at INTEGER, decided_by TEXT)`. `status` is `pending`, `approved`, `denied` or `expired`. Partial index on `status = 'pending'` for the listing.
- `code_sessions` gains `origin TEXT NOT NULL DEFAULT 'cli'` (values `cli`, `app`, `chat`) and `repo_path TEXT`, because a server run must remember the absolute folder it was given while the display name stays short.

Reuse, unchanged: `code_events`, `code_todos`, `audit_log`.

## The session runner

A new `lib/spectra/coding/runner.js`, owned by the server runtime:

- `start({ repoPath, mode, goal, origin })` opens the session (Phase 1 `createCodeSessions`), resolves the `code` route, builds the prompt with `context.js`, and runs `loop.run` in the background with a cancellable `AbortController`.
- `stop(sessionId)` sets the controller's flag; the loop sees `isCancelled()` and finishes honestly with `status: "cancelled"`.
- `setMode(sessionId, mode)` is refused while a turn is running — changing the rules mid-turn is how a mode stops meaning anything. It applies from the next turn.
- Approvals: the loop's `approve` callback writes a `code_approvals` row, emits `code_approval` and waits on a promise. `decide()` resolves it. The promise also races a 30-minute timer; on timeout the row becomes `expired` and the callback returns false.
- Every emitted event carries `{ type, ts, sessionId, seq }`, and the same payload is already in `code_events`, so the SSE stream is a convenience and never the only record.
- The runner is created once and lives on the runtime object next to `chatText`, so `/api/code/*` and the chat command share it.

On restart, a session left `active` is closed as `failed` with a `code_session_recovered` audit row: a loop that died with the process cannot be resumed mid-turn, and pretending otherwise would leave a repo locked by a phantom session.

## Server API

All routes require the existing app auth (bearer token, or open under no-auth installs) and `requireCsrf` on writes.

| Route | Does |
| --- | --- |
| `GET /api/code/repos` | Repos under `SPECTRA_WORKSPACE`: name, path, branch, dirty flag, last session. |
| `GET /api/code/sessions?limit` | Recent sessions, newest first, with status, mode, verify state and cost. |
| `POST /api/code/sessions` `{repo, mode, goal}` | Opens and starts a run. 202 `{sessionId}`. 400 `SESSION_ACTIVE` if that repo already has one, 404 `NO_SUCH_REPO` if the folder is not a repo under the workspace, 409 `NO_CODE_ROUTE` if `SPECTRA_ROUTE_CODE` is empty. |
| `GET /api/code/sessions/:id` | Session row, todos, last 50 events, pending approval if any. |
| `GET /api/code/sessions/:id/events?afterSeq` | Events after a sequence number, for catch-up and for clients that cannot hold an SSE connection. |
| `GET /api/code/sessions/:id/diff` | Unified diff of the repo against `HEAD`, capped at 400 lines, with `{ truncated, files, added, removed }`. |
| `POST /api/code/sessions/:id/mode` `{mode}` | Switch mode for the next turn. 409 `TURN_RUNNING` while one is in flight. |
| `POST /api/code/sessions/:id/stop` | Cancel the current turn. 202. |
| `GET /api/code/approvals?status=pending` | Pending approvals across sessions. |
| `POST /api/code/approvals/:id` `{allow}` | Decide one. 409 `ALREADY_DECIDED`, 410 `EXPIRED`. |

Reads are cheap queries; the diff shells out to `git diff` through the existing git tool, never through a raw command built from user input.

## Chat: `/code`

Handled in `handleDirectCommand`, owner-only, no model involved:

| Command | Does |
| --- | --- |
| `/code` | Short status: active session, mode, pending approval, last three events. |
| `/code <goal>` | Starts a session in the remembered repo with the current chat mode. |
| `/code use <repo>` | Remembers the repo for this chat (one row in `state`). |
| `/code sessions` | The five most recent. |
| `/code diff` | The diff stat, or the first 60 lines of the patch. |
| `/code mode <m>` | Switch mode. Refused mid-turn, with the reason. |
| `/code stop` | Cancel. |
| `/code approve <id>` / `/code reject <id>` | Decide an approval. |

Every reply is short and plain, because a phone notification is where most of these will be read.

## Android: the Code section

- `data/CodeModels.kt` — `RepoSummary`, `CodeSession`, `CodeEvent`, `Approval`, `CodeDiff`.
- `data/CodeGateway.kt` — the endpoints above, next to the other gateways, using the same `SpectraApi` client and token store.
- `data/CodeRepository.kt` — polling state holder: loads sessions, subscribes to `/api/events` for `code_*`, reconnects with `afterSeq`.
- `ui/code/CodeListScreen.kt` — repos and recent sessions, a start sheet with the goal text and a mode chip.
- `ui/code/CodeSessionScreen.kt` — mode chip, stop button, live log grouped by step, checklist, diff sheet, approval card with Allow / Deny while one is pending.
- Navigation: a Code entry on Home and a route in `UiGraph`.
- The screen shows `unverified` in a distinct colour and never words it as success.

## CLI, remote mode

`spectra-code --server <url> --token <token>`, or `SPECTRA_CODE_SERVER` / `SPECTRA_CODE_TOKEN` in the environment.

- The same binary, the same local commands, but `/diff`, `/approve`, `/mode` and the turn itself go over the API.
- Approvals arrive as SSE events and are answered with the same `[y/N]` prompt.
- Local mode stays the default when no server is configured, so nothing about Phase 1 changes for someone using it on the VM directly.

## Left out

Worktrees, background batches, batch splitting and the visible command queue (Phase 4). Repo memory and `/code init` (Phase 3). Hooks, skills, subagents, MCP in coding turns (Phase 5). LSP and notebooks (Phase 6). Multi-repo sessions. Push notifications while the app is closed.
