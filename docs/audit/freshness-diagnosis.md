# Freshness diagnosis — Step 0

Branch: `fresh/2026-11-24`. Diagnosis only: no production behaviour was changed in this
step. Date of run: 2026-11-24.

## Baseline

- `npm test` runs `node --test` over the whole checkout and picks up the untracked
  `unslop/` package. That fails on `unslop/test/story.test.mjs` because `ffmpeg` is not
  installed here. This is unrelated to Spectra.
- The repo suite, `node --test tests/*.test.js`: **684 tests, 683 pass, 0 fail,
  1 skipped** (Windows-only symlink test), 127.9 s.
- `npm run smoke`: passed, 72 plugins.
- `npm run build:web`: passed.
- ESLint on `scripts/diagnose-freshness.js`: clean.

## Method

`scripts/diagnose-freshness.js` runs the real `chat()` owner path once per fixture, with:

- a fixed clock (2026-11-24 09:00 UTC, Africa/Lagos),
- a fake provider that records the exact messages array,
- a fake `web_search` that returns the fixture result,
- a fresh temporary SQLite database per case,
- no network, no real model, no production database.

`tests/fixtures/freshness-cases.json` has **62 questions**: 49 that should trigger a
check and 13 controls. Result dates are supplied in the fixture and kept on the fake
result on purpose: production `web.js` currently discards them, so this shows whether
the prompt ever sees a date.

Reproduce:

```bash
node scripts/diagnose-freshness.js
```

## Measured results

| Measure | Result |
|---|---|
| Regex true positives (should check) | 43/49 — **87.8%** |
| Regex false negatives | **6/49 — 12.2%** |
| Regex false positives (controls) | **2/13 — 15.4%** |
| Built query contains expected subject terms | 43/43 |
| Triggered queries containing the current year | **0/43** |
| Grounded results reached the model messages | 42/43 (the one empty result correctly did not) |
| Freshness block ordered before the user message | 42/42 cases that had a block |
| Today's date present in prompt | 43/43 |
| Knowledge-cutoff statement present | 43/43 |
| Source dates surfaced in the fresh block | **0/42** returns that carried a date |
| Empty-result failure note reached prompt | 1/1 injected empty case |
| Tool rounds, freshness turn | 4 model calls, 3 executed tool rounds |
| Tool rounds, ordinary chat | 4 model calls, 3 executed tool rounds |
| Stale memory age shown | **false** (probe) |
| Stale memory present in prompt | true (probe) |

### The 6 false negatives

1. `when is GTA VI coming out` — a release date with no change word.
2. `is Claude better than GPT for coding` — an indirect comparison about current models.
3. `is the iPhone 17 worth buying` — current price/quality judgement.
4. `what model should I use for coding` — recommendation tied to current releases.
5. `what is the population of Lagos` — revised estimate; no change word.
6. `when is the next Dune film coming out` — release date with no change word.

All six were searched by neither `looksTimeSensitive` nor any model second pass, because
there is no second pass. The queries the current builder would make are ordinary raw
phrases, e.g. `when is GTA VI coming out`; they are not exercised because the gate is
false.

### The 2 false positives

- `how do you feel today` — "today" fires, but it asks about her, not the world.
- `can you recommend a movie` — "recommend" fires, but it is an opinion request.

Both produced an empty-result failure note in the diagnosis, meaning a real turn would
spend a search and then tell the owner the check failed for a question that never needed
one.

### Query shape

Subject terms pass all 43 triggered cases, so `buildSearchQuery` is not mangling the
subject. It is also not a search strategy:

- 0/43 include the current year; the builder only strips filler and truncates.
- It uses the owner's full phrasing. Example: `when is GTA VI coming out` would remain
  `when is GTA VI coming out` if it triggered; `who won AFCON 2025` remains
  `who won AFCON 2025`.
- No model-created query exists to handle indirect phrasing the regex misses.

### Prompt placement

When a search returns rows, the fresh block is placed before the newest user message
and before the capability reminder. Today's date is in the fixed system prompt, and so
is `My training stopped some time before today.` All 43 triggered prompts had both. The
empty-result case got the failure note instead of a fresh block. Prompt placement is not
the failure.

However, the fresh block drops `date`, `published`, or any equivalent from every row:
0/42 dated returns exposed their date to the model. The answer cannot cite a source date
it was never given.

### Tool rounds

`MAX_TOOL_ROUNDS = 3` is a single constant. The probe gets the same 4 model calls / 3
executed tool rounds on a freshness question as on `tell me a joke`. A freshness turn
gets no extra room for search + fetch + cross-check.

### Stale memory

`retrieveMemories` returns `created_at` and `updated_at`, but `contextFor` maps memories
to only `{ id, content, tags }`. Age never enters the prompt. The probe inserted
"Bitcoin is worth 60,000 dollars" with timestamps 120 days old; it was in the prompt
with no "saved N months ago" marker, no `volatile` tag convention, and the fresh result
was also present. There is no rule that a stale memory depending on a volatile fact
triggers a search; the regex happened to trigger this one.

Memories are never deleted or rewritten by this path, which is correct. The defect is
presentation and missing dependability, not storage.

### Audit / usage measurement gap

`web.js` writes `audit_log` rows for `web_search` (success: query/count/results; failure:
outcome/code) and `fetch_url`. `groundTurn` writes **no audit row at all**. `brain.js`
returns `grounding` only in the in-memory result object; it is not persisted.

Therefore, from existing data it is impossible to distinguish:

- an automatic pre-answer search from a model-requested search,
- a freshness trigger that was skipped by the regex (no row),
- a successful pre-check with results from a check with nothing usable (both are
  `web_search results: 0` at best).

`usage.js` counts Apify runs, pictures and voice only; it has no search/freshness counter.
A later step needs a flags-only freshness audit event to measure trigger and outcome
without storing the message text.

## Failure causes and rates

| # | Cause | Offline measured rate | Status |
|---|---|---|---|
| 1 | Not triggered | **6/49 (12.2%)** | Measured, real defect |
| 2 | Triggered but bad query | **0/43 subject failures; 0/43 include the year** | Query subject is intact; no query strategy or current-year anchoring |
| 3 | Search returned nothing useful | **1/43 injected empty (2.3%)**; live search quality not measured | Empty path is handled with a note; live snippets/dates/unreachable pages are unmeasured |
| 4 | Results present but prompt did not make the model prefer them | **0/42 offline**; placement 42/42, date/cutoff 43/43 | Prompt text says results win and placement is correct; actual model compliance is **code-only**, not proven here |
| 5 | Tool rounds ran out | Freshness 4 model calls vs ordinary 4; no extra round | Structural: any freshness turn needing more than 3 executed rounds hits the same cap. Live frequency unmeasured |
| 6 | Stale saved memory used as a current fact | **1/1 probe has no age marker**; 100% of injected memories lose timestamps in `contextFor` | Structural and measured in the probe; frequency in real conversations unmeasured |

Cause 3 and cause 4 are not proven failures of live search or live model behaviour in
this step. They are diagnosed from code and from the offline prompt shape. The Step 7
live eval is what must measure them.

## What the source review adds

- `looksTimeSensitive` is a keyword gate with no semantic fallback. `how do you feel
  today` slips past `PERSONAL`, and `recommend a movie` fires a recommendation signal;
  neither has a semantic filter to stop it.
- `CURRENT_YEAR()` reads `new Date()` rather than the injected turn clock. The diagnostic
  clock is 2026 and the host clock is 2026, so the fixture is stable today, but the gate
  is not testable around New Year and is not tied to the turn's timezone.
- `groundTurn` makes one `web_search` call with `count: 5`, with a 6 s default budget.
  A 10 s HTTP timeout exists inside `web.js`, but the outer 6 s budget wins.
- `web.js` maps only title, URL, description and two extra snippets. It discards
  published dates even when the search provider returns them.
- `freshnessBlock` includes no date and caps no grounded-text length itself; five
  snippets plus extras are small today, but no page text is fetched on thin results.
- `freshnessFailureNote` works for timeouts/quota/empty once a check was attempted. It
  is never produced when the regex says no, which is exactly the 6 misses above.
- `MAX_TOOL_ROUNDS` is shared. There is no `MAX_FRESH_TOOL_ROUNDS`.
- There is no verifier, no route `SPECTRA_ROUTE_VERIFY`, and no verifier cost cap.
- `contextFor` drops memory timestamps, so Step 5 has nothing to surface today.

## Decisions for the fixing steps

- The keyword gate must remain the fast first pass; the six misses are the case for a
  constrained second pass, not for a larger regex alone.
- The two false positives should be fixed in the regex/chat filter, not by weakening
  the safety gate.
- Prompt placement is already correct; the missing pieces are source dates, query
  construction, failure auditing and freshness-specific room.
- Cause 4 cannot be closed by prompt wording alone; the optional verifier is the only
  way to measure unsupported claims after drafting.

## Open questions for the go-ahead

No feature above the brief is proposed. The fixing work followed Steps 1–7 as written;
cause 4 and live cause 3 remain code-only/needs-live-check unless keys and network are
used on the server.

## Final state

The fixes re-run this diagnosis at **49/49 triggers, 0 false negatives, 0 false
positives**, with source dates exposed in the prompt and the freshness round allowance
separated from ordinary chat. The before/after table, live-eval limitations and open
causes are in `docs/audit/freshness-fix-report.md`.
