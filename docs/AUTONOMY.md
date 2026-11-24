# Autonomy

Spectra can take a goal, plan it, work in the background, pause for permission, report
progress, repeat a routine, and stop at a hard budget. This document describes the
behaviour that exists, how to turn each part on, and what is deliberately still missing.

The safety rules are unchanged: shell, git, mail and MCP approvals; guest restrictions;
`<untrusted>` handling; owner identity. Autonomy works through those gates, never around
them. A helper model (router, critic, reranker) can add friction or remove tools, never
permission.

## Runs

States: `queued → running → done | failed | cancelled`, with `paused` and
`waiting_approval` as parking states. Every transition is a compare-and-set in SQLite and
is written to `run_events` and `audit_log`.

Tables (migrations 016–019): `runs`, `run_steps`, `run_events`, `run_grants`,
`run_actions`, `watchers`, `proactive_log`, `proactive_outbox`, `routines`. `runs.routine_id`
links a routine's execution history.

The loop is plan → next step → tool(s) → record → repeat, then a separate verification
call. Verification must return `{goalMet, report, achieved, unverified}`; a malformed
answer fails the run rather than becoming a success. Context per step is the goal, plan,
short rolling notes and the latest results, never the whole transcript.

On boot, `running` rows older than `SPECTRA_RUN_HEARTBEAT_MINUTES` return to `queued`; an
active step goes back to pending. A queued run past its deadline is closed, not started.

## Budgets

| Limit | Default | Env |
|---|---|---|
| Steps | 25 | `SPECTRA_RUN_MAX_STEPS` |
| Model calls | 60 | `SPECTRA_RUN_MAX_MODEL_CALLS` |
| Tool calls | 75 | `SPECTRA_RUN_MAX_TOOL_CALLS` |
| Wall clock | 30 min | `SPECTRA_RUN_MAX_MINUTES` |
| Cost estimate | $0.50 | `SPECTRA_RUN_MAX_COST_USD` |
| Daily spend | $5 | `SPECTRA_DAILY_RUN_SPEND_USD` |
| Concurrent runs | 2 | `SPECTRA_RUN_CONCURRENCY` |
| Progress gap | 3 min | `SPECTRA_RUN_UPDATE_MINUTES` |
| Tick | 15 s | `SPECTRA_RUN_TICK_MS` |

Limits are stored on the run at creation. Reaching one **pauses** the run with
`budget: <CODE>`; it keeps its deadline, so pausing is not extra time. `/stop` cancels all
open runs; `SPECTRA_AUTONOMY_KILL=1` stops new ones.

Cost uses OpenRouter's reported charge; otherwise `SPECTRA_MODEL_PRICES` (dollars per
million tokens, e.g. `{"openai/gpt-4o-mini":{"in":0.15,"out":0.6}}`); otherwise the total
is marked unknown and treated as a lower bound.

## Autonomy levels and approvals

| Level | May do |
|---|---|
| `observe` | Read-only and her own bookkeeping. No external side effect. |
| `draft` | Also write local files/documents and create drafts that still wait for approval. Cannot send. |
| `act_with_approval` | Default. Drafting is allowed; every real side effect becomes a pending `run_actions` row and pauses the run. |
| `pre_approved` | Only action classes granted by the owner for that run, with a cap and expiry. First action in each class is always shown for confirmation. |

Action classes: `read`, `internal`, `draft`, `write_local_files`, `send_message`,
`send_email`, `calendar_write`, `shell_command`, `git_push`,
`browser_action_with_login`, `payment`, `external_mcp_write`.

`payment`, `shell_command`, `git_push` and `browser_action_with_login` are never
auto-approved. Destructive commands (force-push, `rm -rf`, dropping tables) are detected
and always ask. A grant is written only by the owner (dashboard/API or an owner command),
never by a model.

Pending actions are approved with `/approve run <id>`, refused with `/reject run <id>`, or
from the Missions page. Approval resets the interrupted step to pending and queues the
run; the approved row makes that retry execute instead of asking. Refusal is durable and
the run stays paused. Each action has an idempotency key: a replayed step reuses the
recorded outcome, and an action caught mid-execution is reported `OUTCOME_UNKNOWN` rather
than run twice.

`/grants <run-id>` shows the classes, caps, expiry and whether the first use is confirmed.

### Critic

`SPECTRA_ROUTE_CRITIC` enables a small advisory model that compares the proposed action
with the goal and step. A mismatch, any concern, invalid output, a timeout or a failure
downgrades the action to ask-first and shows the concern. It can never approve, grant or
skip an approval. It sees the action text and goal, not fetched content.

## The router

`SPECTRA_ROUTE_ROUTER` opts in; blank means no routing call and the old full tool list.
It returns a strict decision (`needsTools`, `toolGroups`, `modelTier`, `mode`, `risk`,
`reason`, optional `confidence`). Failures return `null` and keep the full list. It can
only remove tools; `core` and `memory_admin` are always kept, and goal/task modes also
keep the tasks group. A request for an unoffered tool gets one widening retry, audited.
Slash commands, approval replies and short acknowledgements are not routed.

Decisions, fallbacks, widenings, latency and the router's own cost are audited. The
Missions page shows today's counts and an estimate of tool-schema tokens avoided.

## Proactivity

All unprompted messages except approvals share `SPECTRA_PROACTIVE_MAX_PER_DAY` (5) and
the quiet window (`SPECTRA_QUIET_START`/`END`, default 22:00–07:00). Held messages go to
`proactive_outbox`; a restart cannot talk twice because `proactive_log` counts what was
actually sent.

- **Morning brief** (`SPECTRA_MORNING_BRIEF=07:30`): events, reminders, open goals and
  open runs, from the database only. Off by default.
- **Watchers**: owner-added page or inbox checks. First check stores a baseline; a later
  change sends one line. A `condition` makes it speak only when that text appears.
  Fetched content is never fed back as instructions or used to start work.
- **Inbox triage** (`SPECTRA_INBOX_TRIAGE=08:00`): read-only summary once a day, through
  the summarize route. Never sends or drafts automatically. Off by default.
- **Follow-through**: one nudge for a paused/failed/waiting run, then silence.
- **Self-review**: the existing look-back runs when due; it only proposes lessons and
  never changes permissions or code.

## Routines

`create_routine` proposes a fixed step list, optionally weekly (`day`, `time`). A proposal
is `pending`; only `/approve routine <id>` activates it, `/reject routine <id>` deletes it.
A run executes the stored steps without a planning call and records success/failure per
routine. Side effects inside a routine use the same approval ledger and budgets. Weekly
routines fire once per local day within `SPECTRA_ROUTINE_CATCHUP_MIN` (180).

## Parallel work

A goal may call `delegate_tasks`. Workers run at most two at a time, inherit the parent's
autonomy, cannot delegate further, cannot start runs, and cannot take a side effect that
would need approval — they return `WORKER_APPROVAL_REQUIRED` and the main run asks. Worker
model calls and tool calls count against the parent's budget.

## Reliability

- Transient provider errors get one retry; other errors fail the step.
- Provider fallback is the existing lane behaviour.
- Approved side effects are idempotent per run/step/tool/arguments.
- Daily spend is checked before starting queued work; reaching it pauses the next run.
- A paused run can resume from a named step (`from_step`), keeping earlier results.
- Recovery is heartbeat-based and compare-and-set, so two ticks cannot claim one run.

## Reranking

Set `SPECTRA_RERANK_URL` + `SPECTRA_RERANK_KEY` (JSON `{query, documents}` →
`{results:[{index, relevance_score}]}`), or `SPECTRA_ROUTE_RERANK` for an LLM rerank.
Retrieval takes 25 hybrid candidates, reranks, and puts the top 8 in the prompt. With
fewer than 15 candidates, no config, an error or a timeout, the hybrid order is used.
Results are cached for five minutes. Default is off.

`node scripts/eval-retrieval.js` reports hit@5 with and without it. On the current
10-query fixture, hybrid retrieval scores 10/10, so the reranker must beat a perfect
baseline on a larger set before it earns a default-on.

## Commands

- `/goal <what>` starts a run; `/goal` lists; `/goal status|pause|resume|cancel <id>`.
- `/goal --observe|--draft <what>` sets a lower level. `/goal --allow send_message,calendar_write [--max N] <what>` is the owner-only way to create a pre-approved run with caps. Payment, shell, push and logged-in browser classes are refused.
- `/stop` cancels every open run.
- `/approve run <id>` / `/reject run <id>` decide a goal action.
- `/approve routine <id>` / `/reject routine <id>`; `/routines`; `/routine run|delete <id>`.
- `/grants <run-id>`, `/pending`.

## Tests and evaluation

`tests/runs.test.js` covers the runner, budgets, recovery and router.
`tests/autonomy.test.js` covers levels, approvals, idempotency, grants and the critic.
`tests/proactivity.test.js`, `tests/routines.test.js` and `tests/rerank.test.js` cover the
later phases. All use injected fakes and temporary SQLite; no network.

Operator scripts (real model calls, not tests): `scripts/eval-router.js <model-id>` and
`scripts/eval-retrieval.js`.

## Deliberately not built

- No cloud computer or app connectors of her own; she uses the owner's machine and the
  configured tools.
- No autonomous payments, and no unapproved force-push or destructive command.
- Pre-approved browser logins and shell commands are always ask-first.
- Routine phrases are stored for the owner's reference; automatic phrase matching is not
  implemented, only manual and weekly triggers.
