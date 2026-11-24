# Autonomy report — Phases 1–9

Branch: `autonomy/2026-11-24`. Pushed and deployed to the Oracle VM on 2026-11-24;
not merged into `main`.

## Result

Phases 1 through 9 are implemented. Phase 9 (reranking) applies because the repo already
had embeddings plus hybrid memory retrieval (`lib/spectra/embeddings.js`,
`retrieveMemories`).

| Phase | Built |
|---|---|
| 1 | Persistent plan→step→verify runner, budgets, restart recovery, stuck detection, `/goal`, dashboard runs |
| 1B | Opt-in, fail-open tool router, strict decision schema, one widening retry, audit counters, 60-case eval |
| 2 | Deadlines, per-run progress with rate limit, cost in the final report, `/stop`, Mission controls, per-action `run:<id>` audit |
| 3 | Four autonomy levels, action classes, per-run grants with caps/expiry, pending-action ledger, dashboard/chat approval, advisory critic |
| 4 | Shared proactive notifier with quiet hours + daily cap, morning brief, watchers, read-only inbox triage, follow-through, self-review hook |
| 5 | Pending→active routines, weekly or manual triggers, fixed-plan runs, reliability counts |
| 6 | `delegate_tasks` inside runs, inherited autonomy, no nested delegation, parent-budget accounting |
| 7 | Idempotent side effects, transient retry, resume-from-step, daily cap, concurrency, failure states |
| 8 | 40 new tests across runner/autonomy/proactivity/routines/reranker/API |
| 9 | Hosted or LLM reranker, candidate threshold, timeout/fail-open, shared cache, retrieval eval |

New files: `autonomy.js`, `critic.js`, `proactivity.js`, `routines.js`, `rerank.js`,
migrations `017_autonomy.sql`, `018_proactivity.sql`, `019_routines.sql`,
`scripts/eval-retrieval.js`, and six test files/fixtures.

## Verification actually run

- `node --test tests/*.test.js`: **684 tests, 683 pass, 0 fail, 1 skipped** on
  Windows. On the Ubuntu VM: **684 tests, 684 pass, 0 fail, 0 skipped**.
  Baseline before this work: **643 tests, 642 pass, 1 skipped**.
- Focused: `runs` 15/15, `autonomy` 11/11, `proactivity` 5/5, `routines` 5/5,
  `rerank` 4/4, `api` 12/12.
- `npx eslint lib/spectra tests scripts web/src`: only one pre-existing error, in
  `scripts/render-toolbook.js` (`no-control-regex`); every changed file is clean.
- `npm run build:web`: passed.
- `npm run smoke`: passed (72 plugins, mock ping 2 replies).
- `node scripts/eval-retrieval.js`: hybrid hit@5 **10/10 (100%)** on the 10-query fixture;
  reranker was not configured, so no reranked column is claimed.

One earlier full run had two failures: a fake-tool run fixture that used an unknown tool
name (now correctly treated as an external write) and a `sleep 30` shell timeout that
took 301 s under load. Both pass alone and in the final full run. The shell test remains
the most likely load-sensitive flake.

## What is code-only, not live-verified

No real model, transport, dashboard click, watcher fetch or routine schedule was
exercised. Every provider, clock, URL check and inbox is a fake in tests. The deploy
itself was verified: PM2 online, schema 19, new tables created, local API 200.

Not measured:

- Router accuracy on a real model. The 60-case fixture and script exist, but running it
  spends the owner's key and needs two chosen model IDs. Do not quote an accuracy figure
  until it is run.
- Reranker improvement. Hybrid is already 10/10 on the small fixture; the reranker must be
  evaluated on a larger labelled set before being enabled by default.
- Cost accuracy for Groq/unpriced routes; those totals are lower bounds.
- Real shell approval resumption from a paused run (unit paths are tested, transport is not).

## Live check on the server

1. Deploy the branch to a staging copy first. Confirm migrations 016–019 applied:
   `sqlite3 data/spectra.db "select version from schema_version order by version desc limit 1;"` → `19`.
2. Start with `SPECTRA_AUTONOMY_KILL=1`, open Missions. Confirm no run starts and the old
   dashboard still loads.
3. Remove the kill flag, restart, and run `/goal Check today's weather in Lagos.` Confirm
   plan, steps, progress, verified result and cost. Then `/stop`.
4. In a test group, start `/goal --allow send_message --max 1 Post "test" in <group>.`
   Confirm it pauses, the exact action appears, `/approve run <id>` lets it continue, and
   a second send is not possible.
5. Start a goal that wants `run_command`; confirm the shell module's own go-ahead is
   required, the run parks, and resuming works (`/goal resume <id>`, or the API/tool with
   `from_step` to retry a named step).
6. Configure a critic route and repeat step 4 with an unrelated action; confirm it asks
   again with the concern. Remove the route and confirm behaviour returns to normal.
7. Set `SPECTRA_MORNING_BRIEF=07:30`, add a web watcher to a page you control, and confirm
   one brief, one watcher message on change, none during quiet hours, and at most
   `SPECTRA_PROACTIVE_MAX_PER_DAY` messages.
8. Propose a routine, confirm it does not run before `/approve routine <id>`, then run it
   manually and check its success count.
9. Set `SPECTRA_RERANK_URL`/key on staging and run `node scripts/eval-retrieval.js`; leave
   reranking off unless hit@5 improves.
10. Restart mid-run and confirm the run resumes at the next pending step, not from scratch.

## Known limits and open risks

- **Shell/git/browser use their existing approval doors.** The run parks when the module
  asks; after the owner answers, the run must be resumed. The approval lives in the
  module's in-memory queue, so a restart loses a pending shell go-ahead. This is safer
  than double-asking, but not seamless.
- A shell action caught mid-execution is reported `OUTCOME_UNKNOWN`; the run does not
  retry it. That is deliberate, and it can block that step until resumed from a later step.
- Worker sub-budgets are enforced by the parent's model/tool counters plus the worker
  pool's task/round/deadline caps, not by a separately carved per-worker dollar ledger.
- Routine phrase triggers are stored but not auto-matched; only manual and weekly triggers
  are live.
- Morning brief has no weather line: no weather provider is wired into the brief, and
  inventing one would violate the no-fabrication rule.
- Inbox triage summarises and flags replies but does not create draft replies
  automatically; drafting remains an explicit request.
- Final reports include cost and the verified result, but files produced during a run are
  not attached to the final message automatically.
- Proactive outbox flushes on the scheduler tick; a process that is down does not deliver
  held messages until it restarts.
- The critic defaults to ask-first on any failure, which can add latency to every side
  effect when its route is unhealthy.
- Router savings are an estimate from removed tool schemas, not a measured token saving.
- Cost/day attribution uses `runs.created_at`; a run spanning local midnight counts wholly
  on its start day.
- `run_events.notes` can contain tool result text. Secrets are not intentionally written,
  but a tool that returns a secret in its result could put it in the run's notes/result.
- No cloud computer, no first-class connectors to Gmail/Calendar/Notion beyond the
  configured mail/MCP tools, and no autonomous payments. Compared with Claude Duet/Grok
  Bot she matches long-running work, plan/step progress, background watchers, routines,
  approval-gated side effects, parallel workers and an audit trail. She does not match
  their hosted connector catalogue or their cloud-hosted always-on execution surface.

## Safety properties kept

- Approval modules (`shell.js`, `git.js`, `mail.js`, `mcp.js`) were not weakened.
- A model cannot approve, grant, raise autonomy, start a run or create an active routine.
- Fetched content is never fed to the router/critic as instructions and cannot approve or
  change the goal.
- Payment, destructive shell, force-push and logged-in browser actions cannot be
  pre-approved.
- Budgets are hard, persisted per run, and reaching one pauses rather than claims success.
