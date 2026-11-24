# Autonomy report — Phase 1 + 1B

Branch: `autonomy/2026-11-24` (not merged, not deployed).

## What was built

| Area | File(s) |
|---|---|
| Run schema (016) | `lib/spectra/migrations/016_runs.sql` |
| Run data layer, budgets, accounting | `lib/spectra/runs.js` |
| Plan → step → verification runner | `lib/spectra/runner.js` |
| Owner tools | `lib/spectra/runTools.js` |
| Tool router + decision schema | `lib/spectra/router.js`, `lib/spectra/toolGroups.js` |
| Chat integration (narrowing, one widening retry, goal hint) | `lib/spectra/brain.js` |
| Wiring, `/goal`, dashboard API/UI | `lib/spectra/index.js`, `lib/spectra/commands.js`, `lib/spectra/api/server.js`, `web/src/pages/ConnectedPages.jsx` |
| Provider routes and real cost passthrough | `lib/spectra/providers/index.js`, `lib/spectra/providers/openrouter.js`, `lib/spectra/usage.js` |
| Tests and eval | `tests/runs.test.js`, `tests/fixtures/router-cases.json`, `scripts/eval-router.js` |
| Docs | `docs/AUTONOMY.md`, `.env.example`, `docs/TOOLBOOK.md`, `docs/OPERATIONS.md` |

## Verification actually run

- `node --test tests/runs.test.js` — 14/14 pass.
- `npx eslint lib tests scripts web/src` — only three pre-existing errors, in
  `lib/store.js` and `scripts/render-toolbook.js`; every changed/new file is clean.
- `node --test tests/*.test.js` — 657 tests, 656 pass, 0 fail, 1 skipped
  (baseline before this work: 643/642/1). One earlier full run had a single network
  failure in `tests/knowledge.test.js`; that file passes alone and passed in the final
  full run.
- `npm run build:web` — passed.
- `npm run smoke` — passed (72 plugins; mock ping got 2 replies).

No live goal run, router call, dashboard action or deployment was performed. Every model
and transport in the tests is a fake. The router eval script was not executed against a
real model because that spends the owner's key and needs their chosen model id.

## Safety properties kept

- Approval modules (`shell.js`, `git.js`, `mail.js`, `mcp.js`) are unmodified. Goal runs
  exclude every messaging/spend/push/scheduling tool rather than weakening approval.
- The router cannot add a tool, grant permission, change autonomy or start a run.
- Guest lane and untrusted-content rules are untouched. Only an owner turn or `/goal`
  creates a run.
- Budgets are hard and persisted; unknown cost is reported as unknown.
- Secrets and tool output are not written to `run_events` or router audit rows.

## Known limits / open risks

- The plan, step and verify calls all use the `step` route by default; the planner does
  not use the `strong` tier yet.
- Cost is only exact when the provider reports it. Groq routes and unpriced OpenRouter
  models rely on `SPECTRA_MODEL_PRICES`; otherwise the run's total is a lower bound.
- Daily spend is counted from `runs.created_at` and summed cost; a run that spans local
  midnight is attributed wholly to its start day.
- Reset/recovery is heartbeat-based. A run whose process is alive but hung longer than
  the heartbeat threshold can be recovered by a second tick; the compare-and-set prevents
  two concurrent claims of the same run, but does not kill the first process.
- The dashboard panel only lists the last day of finished runs and open runs.
- The router eval fixture is small (20 cases) and deliberately biased to the tool
  surface that exists today; re-run it whenever the prompt or model changes.
- `waiting_approval` and `pre_approved` are stored states only; Phase 3 must implement
  per-run grants before either is offered.
