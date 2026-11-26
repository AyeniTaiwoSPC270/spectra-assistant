# Freshness fix — final report

Branch: `fresh/2026-11-24`. Not merged. Step 0 diagnosis was committed first at
`5808b68`; the fixes follow it one step per commit. No approval gate, `<untrusted>`
wrapper, owner check, guest restriction or shell/git/MCP rule was weakened.

## What was fixed

| Cause from Step 0 | Fix | Commit |
|---|---|---|
| 6/49 questions never triggered | Model second pass plus regex additions for release dates, product comparisons, model choice, population, and Pidgin/Nigerian forms; the two chat false positives removed | `52643b4` |
| Raw, undated queries and no recency control | Current-year query anchor, date parsing, price/news/general horizons, stale-only warning, guarded two-page fallback with size caps | `b294dda` |
| Prompt had results but weak source rules | Date/cutoff/source rule in every owner prompt; result dates in the block; results-before-memory rule; optional one-call verifier | `86435e3` |
| Freshness turns shared the 3-round ceiling | `SPECTRA_FRESH_TOOL_ROUNDS` (default 5) only when results are grounded | `18f7441` |
| Stale memories had no age and never forced a check | Age in freshness prompts, `volatile` tag convention, stale marker, forced check, extractor tagging | `d7e47aa` |
| Missing safety/edge tests | Untrusted input, URL gating, conflicting memory/result, wrapper-escape sanitising | `0ee2099` |

## Measured before and after

Both columns come from `node scripts/diagnose-freshness.js` with the same 62-question
fixture (49 should-check, 13 controls), fixed clock, injected search result and no network.
The "after" column was run on the final branch.

| Measure | Before | After |
|---|---|---|
| Regex false negatives | **6/49 (12.2%)** | **0/49 (0%)** |
| Regex false positives | **2/13 (15.4%)** | **0/13 (0%)** |
| Bad query subject terms | 0/43 | 0/49 |
| Source dates exposed to the model | **0/42** | **47/47** |
| Grounded results reached prompt | 42/43 | 47/49 (the two empty fixtures correctly got the failure note) |
| Fresh block before the user message | 42/42 with a block | 47/47 with a block |
| Today + cutoff in prompt | 43/43 | 49/49 |
| Empty-result failure note | 1/1 | 2/2 |
| Tool rounds, freshness vs ordinary | 4 vs 4 model calls | **6 vs 4** model calls (default freshness cap 5) |
| Stale memory age shown | false | **true** |

The final regex catches all 49 fixture triggers. That is a fixture result, not proof that
every real-world phrasing is covered; the optional model pass is the fallback for the
ones the fixture does not contain. The current-year anchor is added by the real path and
asserted in `tests/freshness.test.js`; the diagnosis's raw `query` column intentionally
still shows the bare `buildSearchQuery()` output so the before/after comparison is not
changed.

## Verified by running vs code-only

**Verified by tests**

- Regex patterns, controls, URLs and `<untrusted>` text.
- Model pass: valid JSON, invalid JSON, timeout, provider error, disabled route, no
  untrusted text, regex hits avoiding a model call, and a model query reaching the real
  `chat()` path.
- Dated ranking: fresh/old/undated, price horizon, stale-only warning, two-page fallback,
  per-page cap, one `<untrusted>` boundary.
- Prompt: date, cutoff, preference rule, source/date rule, result placement, conflicting
  remembered price versus result.
- Verifier: unsupported marking, invalid output, missing route, provider failure, maximum
  token request, and audit rows without question/answer text.
- Freshness tool rounds: configured higher cap for a grounded turn, ordinary turn stays
  at three.
- Memory: age label, stale marker, forced check, extractor adds `volatile` only to
  volatile-style facts.
- Full suite: **701 tests, 700 pass, 0 fail, 1 skipped** (the existing Windows symlink
  test). Baseline was 684 tests, 683 pass, 1 skipped.
- `npm run smoke`: passed, 72 plugins.
- `npm run build:web`: passed.
- ESLint over `lib/spectra tests scripts web/src`: only the pre-existing
  `scripts/render-toolbook.js` `no-control-regex` error.

**Not verified live**

- No live search: this machine has `OPENROUTER_API_KEY` but **no `BRAVE_API_KEY`**.
  `node scripts/eval-freshness.js` was run without `--live` and correctly refused to make
  network calls.
- No live model answer, source citation or verifier verdict was measured. `--live` needs a
  Brave key and a configured chat route; it uses a temporary database and only web tools.
- Provider date fields (`page_age`/`age`) were tested with a fixture, not against Brave.
- The model pass's real precision/recall is unknown; it is an advisory second pass.

## Cost per freshness turn

- Regex hit: **no extra model call**; one search (plus up to two page reads only when
  snippets are thin/conflicting).
- Regex miss with a freshness/router route: **one** model call, at most 160 output tokens,
  3 s timeout.
- Verifier enabled and results grounded: **at most one** additional model call, 300 output
  tokens default, 3 s timeout. No corrective second search.
- Grounded text is capped at 8,000 characters; page text at 2,000 per page; normal tool
  rounds remain 3 for chat and become 5 for grounded freshness turns.

No live token/cost measurement exists because the live eval was not run.

## Remaining open causes

1. Live search coverage and freshness are unknown until `eval-freshness.js --live` runs.
2. The model second pass may over-trigger paid searches or miss unusual phrasing; the
   fixture is a regression set, not a production sample.
3. The verifier can only mark claims; it does not repair them, and its agreement with a
   human has not been measured.
4. Undated search results are kept (demoted and warned) rather than dropped, because a
   missing date is not proof of age.
5. Guest turns still have no freshness grounding; the brief scoped this to the owner lane.
6. `CURRENT_YEAR` in the original regex still uses the host clock for its own pattern, not
   the injected turn clock. The real query anchor uses the turn clock; this is noted in
   the diagnosis and remains a small testability edge, not a user-facing gap today.

## Exact live check

On a machine or server with keys:

```bash
cd /path/to/spectra-assistant
git fetch origin fresh/2026-11-24
git checkout fresh/2026-11-24
cp config.env config.env.bak-freshness   # do not print it
# ensure BRAVE_API_KEY and a chat route are set
SPECTRA_EVAL_LIMIT=10 node scripts/eval-freshness.js --live
```

Read the row output, not only the summary. Then run the full suite and inspect
`audit_log` for `freshness_decision`, `freshness_verify`, `web_search` and
`provider_call_error` counts. Do not deploy this branch as part of the eval unless the
owner separately approves deployment.
