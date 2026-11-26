# Freshness: from a message to a grounded answer

This is the owner-lane path for questions whose answer can change: prices, exchange
rates, versions, releases, scores, office holders, news, availability and recommendations
about current products. It was diagnosed in `docs/audit/freshness-diagnosis.md` and fixed
incrementally on `fresh/2026-11-24`.

## The path

1. **Fast regex gate.** `looksTimeSensitive()` in `lib/spectra/freshness.js` catches the
   common cases and rejects greetings, personal feelings, drafting, translation, URLs and
   `<untrusted>` text. It includes Nigerian English/Pidgin forms (`wetin`, `who be`,
   `how much dem`, `abeg check`, `still dey`, `don release`).
2. **Optional model second pass.** If the regex says no, the message is not chat,
   personal or a private task, and a freshness or router route exists, one constrained
   call asks whether knowledge may be out of date and for a short search query. It sees
   only the owner's message, never retrieved text. It is capped at
   `SPECTRA_FRESHNESS_TIMEOUT_MS` (3000 ms) and 160 output tokens. Invalid JSON, a
   timeout, a provider error or no route means **no extra search**, exactly as before.
3. **Stale memory trigger.** A retrieved memory tagged `volatile` and older than
   `SPECTRA_MEMORY_VOLATILE_DAYS` (90) forces the check even when the question has no
   change word. Memory presentation adds `saved 4 months ago`, `volatile: true`,
   `stale: true` and `may be out of date: re-check before stating`. Memories are never
   deleted or rewritten by this path.
4. **Search.** The query is the model's query when it supplied one, otherwise the existing
   filler-stripped owner query. A current-year anchor is added when absent. One
   `web_search` runs with `count: 5`, inside the `SPECTRA_FRESHNESS_MS` (6000 ms) budget.
   A missing key, quota, timeout, refusal or empty result becomes a plain failure note;
   it never becomes a guess.
5. **Date-aware ranking.** `date`, `published`, `page_age` and `age` are parsed (absolute,
   relative, today/yesterday). Dated results are preferred. Results older than the price
   (7 days), news (30 days) or general (365 days) horizon are dropped when newer results
   exist; when only old results exist, the newest few are kept with a stale warning.
   Undated results are demoted and marked as unverified.
6. **Page fallback.** If the snippets are thin (under 300 characters total) or the top two
   disagree on a year, up to two result pages are read with the existing
   `fetch_url` tool. That means the existing SSRF checks, redirect rules, body limit
   (`2 MiB`) and timeout still apply. Page text is capped by `SPECTRA_FRESH_PAGE_CHARS`
   (2000) and the whole grounded block by `SPECTRA_FRESH_GROUND_CHARS` (8000).
7. **Prompt.** Every owner prompt carries the local date/time, the training-cutoff
   statement, the rule that search results beat remembered facts, and the requirement to
   state a current fact with its source and source date or mark it unverified. Grounded
   results are inserted before the user's message inside `<untrusted>`. Result dates are
   shown to the model. The block says results win and warns when they are stale or
   undated. Any `</untrusted>` in retrieved text is stripped, so data cannot close the
   wrapper early.
8. **Tool rounds.** Ordinary chat keeps `MAX_TOOL_ROUNDS = 3`. A turn with grounded
   results gets `SPECTRA_FRESH_TOOL_ROUNDS` (default 5, clamped 1–8).
9. **Optional verifier.** With `SPECTRA_ROUTE_VERIFY` set (and `SPECTRA_VERIFY` not
   `off`), one cheap call checks the draft against retrieved text. Unsupported claims are
   marked with the verifier's short caveat, or a default unverified caveat. Any timeout,
   invalid JSON or provider failure sends the original draft with its existing caveats.
   It never runs when no route is configured, never runs twice, and its output is capped
   by `SPECTRA_VERIFY_MAX_TOKENS` (300).
10. **Audit.** `freshness_decision` records source (`regex`, `model`, `memory`), whether a
    check was needed, query length, model, latency, and on fallback only a code. It never
    records the message or query text. `freshness_verify` records verdict, model,
    latency, tokens and cost only. Successful/failed `web_search` and `fetch_url` rows
    stay owned by `web.js`.

The owner lane is the only lane with pre-answer grounding. Guests, the
`<untrusted>` boundary, owner checks, approval gates, shell/git/MCP rules and guest
restrictions are unchanged.

## Failure behaviour

| Situation | What the model receives |
|---|---|
| Regex miss and no route | No check; previous behaviour |
| Model pass invalid/slow/error | No check; previous behaviour, flags-only audit |
| No Brave key / quota / timeout | Failure note: she says she could not check |
| Empty results | `NO_RESULTS` failure note |
| Only old results | Results plus a warning that only older results were found |
| Undated results | Results plus an instruction not to call them current |
| Fetch fails | The snippets remain; the turn continues |
| Verifier fails | Original answer, no caveat added |
| Verifier unsupported | Original answer plus the verifier's caveat, or the default unverified caveat |

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `BRAVE_API_KEY` | empty | Search. No key means no feature, never a guess. |
| `SPECTRA_FRESHNESS` | on | `off` disables the regex gate, second pass, search and page reads. |
| `SPECTRA_FRESHNESS_MS` | `6000` | Whole pre-answer check budget. |
| `SPECTRA_ROUTE_FRESHNESS` | empty | Second-pass model route. Empty falls back to the router route; both empty means disabled. |
| `SPECTRA_ROUTE_ROUTER` | empty | Fallback cheap route for the second pass. |
| `SPECTRA_FRESHNESS_TIMEOUT_MS` | `3000` | Hard second-pass timeout. |
| `SPECTRA_FRESH_MAX_AGE_DAYS` | `365` | General result horizon. |
| `SPECTRA_FRESH_PRICE_MAX_AGE_DAYS` | `7` | Price/rate horizon. |
| `SPECTRA_FRESH_NEWS_MAX_AGE_DAYS` | `30` | News horizon. |
| `SPECTRA_FRESH_PAGE_CHARS` | `2000` | Per-page fallback cap. |
| `SPECTRA_FRESH_GROUND_CHARS` | `8000` | Per-turn grounded text cap. |
| `SPECTRA_FRESH_TOOL_ROUNDS` | `5` | Tool rounds only for grounded turns. |
| `SPECTRA_ROUTE_VERIFY` | empty | Optional verifier route. Empty disables it. |
| `SPECTRA_VERIFY` | empty | `off` disables the verifier. |
| `SPECTRA_VERIFY_TIMEOUT_MS` | `3000` | Verifier timeout. |
| `SPECTRA_VERIFY_MAX_TOKENS` | `300` | Verifier output cap. |
| `SPECTRA_MEMORY_VOLATILE_DAYS` | `90` | Stale threshold for `volatile` memories. |
| `WEB_FETCH_TIMEOUT_MS` | `10000` | Existing page-fetch timeout. |

## Turning parts off

- Everything: `SPECTRA_FRESHNESS=off`.
- Only the model second pass: leave `SPECTRA_ROUTE_FRESHNESS` and
  `SPECTRA_ROUTE_ROUTER` empty.
- Only page reads: set `SPECTRA_FRESH_PAGE_CHARS=50`; the code still uses the guarded
  tool, but there is almost no page text.
- Extra tool rounds: set `SPECTRA_FRESH_TOOL_ROUNDS=3`.
- Verifier: leave `SPECTRA_ROUTE_VERIFY` empty or set `SPECTRA_VERIFY=off`.
- Volatile-memory forcing: set `SPECTRA_MEMORY_VOLATILE_DAYS` high (for example `3650`)
  and/or remove the `volatile` tag; age is still shown on freshness-sensitive turns.

`SPECTRA_ROUTE_FRESHNESS` and `SPECTRA_ROUTE_VERIFY` are seeded into the provider route
table from the environment; an existing dashboard route wins, as for every other
`SPECTRA_ROUTE_*` task.

## Measurement

Offline:

```bash
node scripts/diagnose-freshness.js
node --test tests/freshness.test.js tests/verify.test.js tests/memoryExtract.test.js
```

Live (manual; network and keys, temporary database, web tools only):

```bash
node scripts/eval-freshness.js --live
SPECTRA_EVAL_LIMIT=10 node scripts/eval-freshness.js --live
```

The live script reports regex-only (before) versus final trigger rate, search count,
grounded answers, answers citing a dated source, answers flagged unverified, and answers
stating a current fact with neither a dated source nor a caveat. Citation checks are
regex heuristics and must be read row by row. `verifiedFacts` in the fixture are checked
only while their `verifiedOn` date is within `SPECTRA_EVAL_VERIFIED_DAYS` (30), so no
fact is treated as permanently true.

## Known limits

- The second pass is a model judgement, not a factual oracle; it can miss or over-trigger.
- A search result can still be wrong even when it is recent. Dates reduce staleness, not
  falsehood.
- The live eval was not run in this workspace because `BRAVE_API_KEY` is absent; its
  output must be recorded on the server or another keyed machine.
- The verifier marks unsupported claims; it does not rewrite the answer or do a second
  search. That keeps its extra cost to one call.
- Guest turns do not get freshness grounding.
