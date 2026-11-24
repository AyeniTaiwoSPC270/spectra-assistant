# Autonomy — Phase 1 and 1B

Phase 1 is the goal runner: a persisted state machine that plans a goal, works through
ordered steps with the existing tools, and only calls it done after a separate check
against the goal. Phase 1B is the advisory tool router: a cheap model narrows the tools
offered for one owner turn, and every failure leaves the turn exactly as it was before.

Nothing here weakens an existing gate. Shell, git, mail and MCP approvals are untouched;
guest restrictions, the `<untrusted>` rule, owner identity checks and provider lanes are
unchanged. A goal run simply never receives the tools that message people, spend money,
push code or start more work.

## Run state machine

States: `queued → running → done | failed | cancelled`, with `paused` and
`waiting_approval` as parking states. `waiting_approval` exists in the schema for Phase 3
and is not entered yet. `paused` can return to `queued` through an explicit resume; a
terminal state never leaves.

Each transition is a compare-and-set in SQLite and is written twice: to `run_events`
(the owner-facing story of the run) and to `audit_log` with `actor='system'` and
`event='run_state'`. Tool calls are counted, never logged with their output.

Tables (`lib/spectra/migrations/016_runs.sql`):

- `runs` — goal, autonomy, state, plan summary, rolling notes, result, failure reason,
  resolved budgets, usage counters, token counts, cost (and whether it is known),
  timestamps, deadline, heartbeat.
- `run_steps` — ordered plan: title, instruction, status, attempts, note, result,
  tool-call count.
- `run_events` — `planned`, `step_started`, `step_done`, `budget_hit`, `stuck_tool`,
  `stuck_steps`, `recovered`, `failed`, state changes.

On boot, a `running` row whose heartbeat is older than `SPECTRA_RUN_HEARTBEAT_MINUTES`
(default 2) is put back to `queued`, and its active step returns to `pending`. A run that
is inside its deadline resumes at the next unfinished step. A queued run past its
deadline is closed rather than started.

## Budgets

Every run stores its resolved limits at creation, so changing `.env` cannot widen a live
run. A run asks for *less* than the operator allows, never more.

| Limit | Default | Env |
|---|---|---|
| Steps | 25 | `SPECTRA_RUN_MAX_STEPS` |
| Model calls | 60 | `SPECTRA_RUN_MAX_MODEL_CALLS` |
| Tool calls | 75 | `SPECTRA_RUN_MAX_TOOL_CALLS` |
| Wall clock | 30 min | `SPECTRA_RUN_MAX_MINUTES` |
| Cost estimate | $0.50 | `SPECTRA_RUN_MAX_COST_USD` |
| Daily spend across runs | $5 | `SPECTRA_DAILY_RUN_SPEND_USD` |
| Concurrent runs | 2 | `SPECTRA_RUN_CONCURRENCY` |
| Progress message gap | 3 min | `SPECTRA_RUN_UPDATE_MINUTES` |
| Tick interval | 15 s | `SPECTRA_RUN_TICK_MS` |

Reaching a limit **pauses** the run with `failure_reason='budget: <CODE>'`; it does not
silently stop and does not mark the goal done. The owner can resume while the original
deadline has not passed.

Cost uses the provider's reported charge when OpenRouter returns one. Otherwise a price
table may be supplied as JSON dollars per million tokens:

```env
SPECTRA_MODEL_PRICES={"openai/gpt-4o-mini":{"in":0.15,"out":0.6}}
```

If neither exists, the run records `cost_known = 0` and the reported spend is a lower
bound, not a made-up number. The per-run call cap is then the real enforcement point.

## Stuck detection

- The same tool with the same arguments twice in a row is refused on the third attempt
  and the model is told to use what it has.
- Three consecutive steps that produce neither a result nor a usable note fail the run.
- The last round of a step is forced to answer without tools, so a step cannot end in
  silence.

## Verification

After every planned step is done, a separate model call reads the goal, the plan and each
step's note/result and must return `{goalMet, report, achieved, unverified}`. A malformed
verification fails the run; it never becomes a success. The final message says what was
achieved and what remains unverified.

## Phase 1B: the router

`lib/spectra/router.js` asks a model for one JSON decision:

```json
{
  "needsTools": true,
  "toolGroups": ["web"],
  "modelTier": "cheap",
  "mode": "goal",
  "risk": "low",
  "reason": "needs current prices",
  "confidence": 0.9
}
```

Routing is **opt-in**: it runs only when `SPECTRA_ROUTE_ROUTER` is set (or a router
route is configured in the dashboard), or when `SPECTRA_ROUTER=on` names the chat route
explicitly. A blank setting means no routing call at all, exactly as before.

The schema is strict. Unknown groups, invalid JSON, a timeout (`SPECTRA_ROUTER_TIMEOUT_MS`,
default 3 s), no configured route or any provider error returns `null`, which means the
turn keeps the full tool list it already had. `confidence` is optional; a floor is only
enforced when `SPECTRA_ROUTER_MIN_CONFIDENCE` is set.

The router can only remove tools from the list the modules built. `core` and
`memory_admin` are never hidden. A `goal` or `task` decision also gets the `tasks` group,
because those tools are how the mode is acted on. If the model asks for a tool that was
not offered, the turn is retried once with the full list and the widening is audited —
so a bad guess costs a call, not the request.

Trivial turns are not routed at all: slash commands, approval replies (`yes 12`),
acknowledgements and very short messages without a question. `SPECTRA_ROUTER=off`
disables routing entirely.

Audit rows: `router_decision`, `router_applied`, `router_fallback`, `router_widened`.
No message text is stored in these rows.

## Tools

`start_goal`, `list_runs`, `run_status`, `pause_run`, `resume_run`, `cancel_run` are owner
tools. The same actions are available without a model call as `/goal <what to achieve>`,
`/goal`, `/goal status|pause|resume|cancel <id>`, and in the dashboard's Missions page.

`SPECTRA_AUTONOMY_KILL=1` stops the runner from starting anything and pauses a starting
run. It is checked at the start of `tick()` and `runOnce()`.

## Not implemented yet (deliberately)

- Approval grants per run / action classes — Phase 3. Runs cannot call the tools that
  need one.
- Parallel workers inside a run and parallel independent runs beyond the concurrency
  limit — Phase 4.
- Routines/goals created from schedules — Phase 5.
- Critic/reranker and autonomy levels beyond the stored field — later phases.

## Tests

`tests/runs.test.js` covers the migration, budgets and clamps, creation refusal, the
happy path (plan → tool → steps → verification), unverified failure, budget pausing,
restart recovery, the kill switch, run tools and `/goal`, cost accounting, router
fail-open/strictness and group coverage. All use injected fakes and a temporary SQLite
database; no network.

`scripts/eval-router.js` scores router decisions against
`tests/fixtures/router-cases.json` with a real model. It is an operator script and is not
part of `node --test`.
