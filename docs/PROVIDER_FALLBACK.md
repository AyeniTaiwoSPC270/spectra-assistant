# Provider fallback — options under discussion

Status: **partly done.** The two classification bugs below were fixed on 2026-11-21; the
model-chain choices are still open. Written 2026-11-14, updated 2026-11-21.

Fixed since: `INVALID_TOOL_ARGUMENTS`, `INVALID_PROVIDER_RESPONSE` and a delisted slug
(HTTP 404/400/422) are now retryable, so one malformed or empty reply from a free model
falls through to the next instead of ending the turn. The owner-facing text for those
failures no longer says it could not "safely" reply — nothing unsafe happened.

## Where we are

`lib/spectra/providers/index.js` already supports a per-task chain of models
(`provider_routes` table, seeded from `SPECTRA_ROUTE_*` in `config.env`) and walks
the chain when a model fails. Every route on the VM currently holds exactly one
entry, `nvidia/nemotron-3-ultra-550b-a55b:free`, for `chat`, `checkin`,
`summarize`, `docs` and `actions`. `initiative` borrows the chat route.

So the fallback machinery exists; the chain is just length one, meaning there is
no fallback today.

## Why it matters (production data, not theory)

`provider_call_error` grouped from the live audit log:

| Count | Error |
| ----- | ----- |
| 21 | `HTTP_429` (rate limited) |
| 8 | `HTTP_503` on `checkin` |
| 7 | `HTTP_503` on `chat` |
| 3 | `TIMEOUT` |
| 4 | `INVALID_PROVIDER_RESPONSE` / `INVALID_TOOL_ARGUMENTS` |
| 9 | `NO_API_KEY` (older runs, before the key was configured) |

Rate limits and upstream 5xx are ~70% of failures — exactly what a second model
absorbs.

## Two bugs in the failover, independent of which option we choose

1. **Non-retryable 4xx aborts the chain.** `retryable` is true only for 429 and
   `>= 500`. A 400/404 — a `:free` slug getting delisted or retired, which happens
   regularly — throws immediately instead of trying the next model. That is the
   day she goes silent until config is edited by hand.
2. **A bad completion aborts the chain too.** `INVALID_PROVIDER_RESPONSE` and
   `INVALID_TOOL_ARGUMENTS` are not retryable, so one empty or malformed reply
   from a free model ends the turn rather than falling through.

Both are small classification changes in `lib/spectra/providers/openrouter.js` and
`lib/spectra/providers/index.js`.

## The options

| Option | Cost | Effort | Protects against |
| ------ | ---- | ------ | ---------------- |
| **A. Second OpenRouter free model** (different family, e.g. `gpt-oss-120b:free`, Qwen) | free | config only (~2 min) | model delisted, single-model 503. Not free-pool 429 — free models share one quota pool. |
| **B. Different vendor** — Groq (key already present for transcription) or Z.ai GLM Flash | free tier | small adapter; the client is OpenRouter-shaped but OpenAI-compatible, so mostly a second base URL + key + model name | OpenRouter itself being down, plus the shared free-pool limit |
| **C. ~$5 of OpenRouter credit, paid model** | pennies per chat | one line — drop the `:free` suffix | rate limits entirely; paid traffic bypasses the free pool |

## Recommendation at time of writing

**A + C, plus the two classification fixes.** Cheap credit removes the 429s (most
of the errors) with almost no code; a second free model covers a retired slug.
Roughly 95% of the value for near-zero effort.

B is the only option that survives OpenRouter being fully down, but it is the most
work and carries a hidden cost: a fallback model must reproduce her persona *and*
emit valid tool calls. Most free models mangle the tool schema or break character,
so a bad fallback can be worse than an honest "I'm having trouble, give me a
minute." If B is chosen, test candidates first — same few prompts through each
candidate, checking that it calls `add_reminder` correctly and still sounds like
her.

## Open questions for the owner

1. Chain length: two models, or three? Proposal: two, with the ability to add a
   third without a deploy.
2. Which tasks get cover: `chat` and `checkin` matter (mid-conversation). `docs`
   and `summarize` can wait and retry — a slow degraded answer is worse than a
   queued one.
3. Should the owner be told when she is on the spare model? Proposal: log
   `provider_fallback` in the audit, never mention it in chat — she should not
   narrate her plumbing. Only if answer quality actually suffers should she say
   something, plainly.

## Related, not part of this

Rotations still outstanding: bot token, `APIFY_TOKEN`, `GROQ_API_KEY` (all pasted
in chat earlier). Bigger security exposure than any model outage.
