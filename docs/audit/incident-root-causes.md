# Incident root causes — 23–27 Nov 2026

Scope: the failure clusters in `docs/audit/spectra-failure-log-2026-11-23.md`, traced to the code
that produced them. No message text, names or numbers from the owner's conversations appear here;
fixtures are described by shape only.

Baseline before any change: `node --test tests/*.test.js` → **729 tests, 728 pass, 1 skip, 0 fail**
(168.8s). Baseline lint/build are recorded in `docs/INCIDENT_FIXES.md`.

Evidence column: **code** = confirmed by reading the path; **data** = confirmed against the live
database/logs read-only; **test** = a failing test reproduces it.

## The six questions

### (a) Which path emits each canned sentence, and when

| Sentence | Path | Condition |
|---|---|---|
| "That one needed more steps than I take in a single turn…" | `lib/spectra/brain.js:1179` | Owner lane, `round === toolRoundLimit` and none of `lastFailure`, no final text, `lastToolNote`, `lastConfirmation` produced anything. `toolRoundLimit` is 3 (`brain.js:44`) or 5/8 when the turn was grounded (`brain.js:1129-1131`). |
| "…That is as far as this turn got — ask again…" | `lib/spectra/brain.js:1174` | Same exhausted branch, but a tool returned a `message`; only its first line is reused (`firstLine`). |
| "I'm circling on that one — the same answer twice changes nothing…" | `lib/spectra/brain.js:1191-1196` | Exhausted turn whose produced sentence equals the previous assistant row verbatim. |
| "That tool was called with arguments I cannot use." | `lib/spectra/betting.js:1721`, `lib/spectra/integrations.js:911` | Zod `safeParse` failure on tool arguments; the internal sentence is returned as the tool result, so the model can repeat it to the owner. |
| "The model answered with nothing…" / "took too long…" / "request limit…" | `lib/spectra/replyError.js:11-29` | Only when `chat()` throws — i.e. `providers/index.js` exhausted **every** model in the chain (`providers/index.js:343-382`). Per-model failures never reach this file. |
| "I'm not going to get to that right now." | `brain.js:512` (guest), `brain.js:622` (owner-in-group) | The guest and group lanes have their own round loops with the same exhausted shape but different wording. |

Round budget is spent on any tool call, including a repeated identical call, and there is no
duplicate-call detection in the owner loop (`brain.js:1146-1215`). A plain lookup that makes one
failing call and then re-tries it burns the budget with nothing to show — which is how a one-lookup
trivia question ended on the bail sentence.

**Confidence: high (code + data).**

### (b) Why "Stop it" went through the model instead of a deterministic handler

- Command parsing exists only for Telegram **and** only when the text starts with `/`:
  `lib/spectra/index.js:1558` — `origin === "telegram" && !ownerInput.untrusted && text.startsWith("/")`.
  On WhatsApp there is no command path at all, so "Stop it" / "/stop" both go to the model.
- Even on Telegram, "stop it" without the slash is a normal chat turn.
- The only stop implementation is the `/stop` command (`lib/spectra/commands.js:257-266`) and
  `/goal cancel <id>`; neither is reachable from natural language.
- The model *can* call `cancel_run` (`lib/spectra/runTools.js:108`), but that is model-dependent:
  in the incident the model chose `start_goal`/other tools, then ran out of rounds and bailed.
- Cancellation itself is real between tool calls (`runner.js:548`, `runner.js:705`), so once a run
  is cancelled it stops; the failure was that nothing turned the owner's words into a cancel.

**Confidence: high (code + data: 11 posts/one bail, no `runs_stopped` audit row on 24 Nov).**

### (c) Why a TIMEOUT send left no reply and no retry

- `sendQueue.js:10-14` defines `AMBIGUOUS` (timeout/ack/no-response) and
  `retryMakesNoDuplicate()` refuses to retry those, deliberately, to avoid duplicates.
- The reply itself is sent from `index.js:1684`; the failure branch `index.js:1688-1693` calls
  `describeReplyFailure` and then `.catch(() => {})` on the send — a failed failure-notice is
  swallowed.
- Nothing persists the outgoing message before sending, so a dropped reply is unknowable except
  by reading `pm2` logs. There is no outbox and no startup sweep.
- The banner request is the visible case: the model turn produced no text (TIMEOUT at 20:54) and
  the queue declined to retry; no row, no notice, no follow-up.

**Confidence: high (code + data: `Spectra reply failed (TIMEOUT)` at 20:54, no assistant row).**

### (d) Why EMPTY_COMPLETION and 413 are not routed around

- They *are* classified as retryable and the chain does advance to the next model
  (`providers/index.js:350-380`), and an empty completion is correctly treated as a failure
  (`providers/index.js:358-365`).
- But `PROVIDER_MAX_RETRIES` defaults to **0** (`providers/index.js:158`), so there is no
  same-route retry with jitter; and a failed model is cooled down for 120s
  (`providers/index.js:150-156`), which removes it from the chain entirely for two minutes.
- With a 2–3 model chain (see `.env.example` routes), two bad free models exhaust the turn. The
  fallback exists but has no depth, no ordering by observed health, and no "last resort" route.
- 413: Groq is skipped when the fitted prompt cannot get under 7,200 tokens
  (`providers/index.js:300-306`), classified `REQUEST_TOO_LARGE` and moved past — correct, but if
  every chat route is Groq the turn dies instead of trimming harder or routing to a larger model.
- 132 provider errors in five days is the expected background rate of this configuration.

**Confidence: high (code + data: per-model error rows).**

### (e) Whether group replies can read owner-lane memory

**No — the group lane is already isolated.** `chatAsOwnerGroup` (`brain.js:564-660`) builds its
context only from `buildGroupContext(...)` and the persona; it never calls `retrieveMemories`,
`getProfile`, mail, calendar or private chats. `filterGroupOutput` (`groupPrivacy.js`) additionally
redacts secrets, paths and verbatim profile memory lines.

That means the incident's personal details (height, complexion, sleep habits) did **not** arrive
through a group-memory code path. Two candidate sources remain and neither is proven:

1. The model invented plausible details under the "praise me" instruction.
2. The details already existed in that group's own history / her group summary.

**Confidence in the isolation: high (code). Confidence in the source of the specific details: low —
needs a live check with a throwaway group.** What *is* confirmed is the containment failure:
no per-request cap on `post_message` (each of up to 3 rounds can fire several calls), so one
instruction produced 11 posts.

### (f) Why the 24 Nov daily cap caused a five-hour blackout

- Groq's 429 is classified `RATE_LIMITED` (`providers/groq.js:71-75`) with status 429, and
  `replyError.js:11-13` turns **any** 429 into "hit the model's request limit for today, resets at
  midnight UTC" — a per-minute limit reported as a daily wall.
- There is no usage ledger per route, no reserve for owner chat and no queue: once the chain
  throws, the turn ends with that sentence. Every later "?" repeats it.
- Background work (summaries, initiative, check-ins) draws from the same routes with no reserved
  slice, so it can starve chat.
- `PROVIDER_TOTAL_TIMEOUT_MS` bounds each attempt, so a capped route costs the turn rather than
  hanging it — but nothing shifts traffic before exhaustion.

**Confidence: high (code + data: repeated 429 lines 12:56–18:03, no recovery until providers
recovered).**

## Cluster table

| # | Incident | Root cause (file:line) | Evidence | Confidence |
|---|---|---|---|---|
| 1 | 11 × canned bail | round budget exhaustion with no continuation; one fixed sentence (`brain.js:1179`); duplicate/failing tool calls burn rounds (`brain.js:1146-1215`) | code + data | high |
| 2 | 6 × "as far as this turn got" | same branch, reusing `firstLine(lastToolNote)` (`brain.js:1174`) | code + data | high |
| 3 | stop ignored | no natural-language stop; no WhatsApp command path (`index.js:1558`); only `/stop` on Telegram (`commands.js:257`) | code + data | high |
| 4 | banner dropped | ambiguous-send no-retry (`sendQueue.js:10-14`), failure notice swallowed (`index.js:1688-1693`), no outbox | code + data | high |
| 5 | wrong scorers + false sources | no post-answer source check on a non-grounded turn; `verifyGroundedAnswer` runs only when `grounded.checked` (`brain.js:1200-1216`) | code + data | high |
| 6 | correction → bail | challenge is treated as a new ordinary turn; no re-search/compare path; `looksLikeCorrection` only writes a lesson (`lessons.js`) | code + data | medium-high |
| 7 | "last match" wrong fixture | answer came from search snippets with no date ordering / self-contradiction cross-check; freshness handles currency, not "most recent completed" | code | medium |
| 8 | 413 on Groq | fit-to-7200 then skip (`providers/index.js:300-306`); no per-provider size setting beyond the constant | code | high |
| 9 | EMPTY_COMPLETION chains | retryable but `PROVIDER_MAX_RETRIES=0` (`providers/index.js:158`) and 120s cooldown (`:150-156`) | code + data | high |
| 10 | 5h cap blackout | 429 → daily-cap sentence (`replyError.js:11`), no ledger/reserve/queue | code + data | high |
| 11 | summaries lost | summary job logs `conversation_summary_failed` and does not keep the window (see `lib/spectra/memoryExtract.js` / rolling summary path) | data + code | medium |
| 12 | 5 failed runs, no notice | `fail()` does notify (`runner.js:844-856`), so the notice either failed to send or the run died before `fail()`; `runOnce` is fire-and-forget (`runner.js:731`). Needs a test that asserts notify is called on each failure code. | code + data | medium |
| 13 | duplicate Nigeria goal | no dedupe by goal text or origin channel before `start_goal` | code | medium-high |
| 14 | 11 group posts / impersonation | no cap on `post_message` calls per turn; group prompt has no third-person rule (`brain.js:330-355`); persona is shared | code + data | high |
| 15 | no group stop | same as #3; group lane has no mute/stop state | code + data | high |
| 16 | "anytime" refused 2×, 3 reminders | `add_reminder` requires `due_local` (`actions.js:142`); dedupe key is text+±120s (`actions.js:466-490`) so variants slip through; no default time | code + data | high |
| 17 | check-in "in about an hour" | proactive text is model-written; no code-computed relative time (see `proactivity.js:222-232`) | code + data | medium-high |
| 18 | markdown table in WhatsApp | `textStyle.stripMarkdown` has no table rule | code + data | high |
| 19 | voice note no transcript | transcribe path not reached for a tagged note (see `lib/spectra/transcribe.js` call sites in `index.js`) | data + code | medium |
| 20 | images generated, bail reply | `deliverImageActions` runs after the text send (`index.js:1678`); a failed text send ends the turn before delivery | code + data | medium-high |
| 21 | status saves UNSUPPORTED | `statusKind` returns null for sticker/location/poll/etc. (`statuses.js:19-27`), then `statuses.js:104` | code + data | high |
| 22 | flat replies escalated abuse | persona has no de-escalation rule; no "one honest line, then quiet" behaviour | code + data | medium |
| 23 | 161 Telegram poll failures | transport polling has no backoff on 502/fetch-failed (`lib/spectra/transports/telegram.js`) | data + code | medium |

## Order of work

1. Fix 1 — never silent, never a canned bail.
2. Fix 2 — deterministic stop.
3. Fix 3 — provider survival.
4. Fix 4 — group containment.
5. Fix 5 — facts, sources, corrections.
6. Fix 6 — run visibility.
7. Fix 7 — media.
8. Fix 8 — small bugs.
9. Fix 9 — observability.

Each fix gets its own commit and test; `yarn lint`, `yarn test`, `yarn build:web` and `yarn smoke`
run before the next one.
