# Incident fixes — 23–27 November 2026

What was changed in response to the production failures documented in
[`audit/incident-root-causes.md`](audit/incident-root-causes.md). The supporting failure log
(`audit/spectra-failure-log-2026-11-23.md`) quotes real owner messages and stays out of the
repository. Branch: `fix/incidents-2026-11-27`. Row numbers below are the cluster table in
the audit.

Status words: **VERIFIED** means a test exercises the behaviour and the full suite passed
locally. **CODE-ONLY** means the code path is in place but nothing ran it against WhatsApp,
Telegram or a provider — those need a live check after deploy.

| Fix | Incidents | Change | Verified |
|---|---|---|---|
| 1 | 1, 2, 10 | A duplicate or throwing tool call no longer burns a round; a turn that runs out of rounds answers from what it already has instead of a canned line; 429/timeout/empty are described honestly; `SPECTRA_REPLY_WATCHDOG_MS` closes a turn that runs too long. | VERIFIED |
| 2 | 3, 15 | Deterministic stop/resume, before any model call, on WhatsApp and Telegram: `lib/spectra/stopIntent.js`, `ownerStop.js`, `stopAllRuns` in `runs.js`. Group stop mutes the conversation; resume only when something was stopped; a late reply from a stopped turn is dropped. | VERIFIED (classification) / CODE-ONLY (WhatsApp delivery) |
| 3 | 9 | One same-model retry only for an empty completion (with a nudge); 429/5xx/timeout hands the turn to the next model. Cooldown 0 for empty/413/invalid, `Retry-After` for 429 (5–120s), `PROVIDER_COOLDOWN_MS` otherwise. | VERIFIED |
| 4 | 14 | `SPECTRA_GROUP_POSTS_PER_TURN` (default 2) caps group posts; a duplicate posted text is refused (`GROUP_POST_LIMIT`); third-person/no-impersonation prompt lines; an exhausted group turn asks the model with tools removed. | VERIFIED |
| 5 | 5, 6 | Links she did not see are removed from the reply and audited (`fabricated_source_removed`); a correction forces a grounded turn and a plain "I was wrong" line. `lib/spectra/sources.js`. | VERIFIED |
| 6 | 12 | A failed run notice is retried once (`SPECTRA_RUN_NOTICE_RETRY_MS`, default 1500ms) then written as `run_notice_failed`; a crashed `runOnce` fails and reports the run. | VERIFIED |
| 7 | 20, 21 | Sticker, location and poll statuses are saved (with their text); a failed reply send no longer aborts document/image/media/voice delivery and is audited as `reply_send_failed`. | VERIFIED (statuses, audit) / CODE-ONLY (media after a failed text send) |
| 8 | 13, 16, 18, 22 | Reminder dedupe ignores punctuation and matches within ten minutes; markdown tables become plain lines; `start_goal` joins a still-open run on the same goal; de-escalation line in the fixed identity layer. | VERIFIED |
| 9 | 23 | A Telegram polling outage reports the first failure, the same cause every tenth attempt, and one `TELEGRAM_POLL_RECOVERED`; backoff still doubles to a minute. | VERIFIED |

## Tests added or corrected

- `tests/stopIntent.test.js` — stop/resume classification, negation, questions, ordinary speech.
- `tests/groupContainment.test.js` — post cap, duplicate refusal, no tools on an exhausted turn.
- `tests/sources.test.js` — allowed vs invented links, sentence kept, correction grounding.
- `tests/replyWatchdog.test.js` — a turn with no answer is closed once, late answers dropped.
- `tests/provider.test.js`, `tests/vision.test.js` — empty retry, 429 hand-off, cooldown rules.
- `tests/runs.test.js` — notice retry, crashed run, duplicate goal joins the open run.
- `tests/statuses.test.js` — sticker/location/poll saved, only the sticker downloads bytes.
- `tests/textStyle.test.js` — markdown table becomes plain lines.
- `tests/telegram.test.js` — outage reported once, at the tenth attempt, then recovery.
- `tests/brain.test.js`, `tests/freshness.test.js`, `tests/replyError.test.js` — canned sentences
  removed, honest failure wording. Two old tests that asserted a "daily cap" 429 and the
  midnight-UTC reset were corrected: they described the false wording, not real behaviour.

## Checks run

`node --test tests/*.test.js` — 755 tests, 754 pass, 1 skipped (ffmpeg-dependent, unrelated),
0 fail. `npx eslint lib/spectra scripts/replay-incidents.js tests` — clean; a whole-repo lint
still reports three pre-existing errors in `lib/store.js` and `scripts/render-toolbook.js`,
which this branch does not touch. `npm --prefix web run build` and `node scripts/smoke.js`
both pass. Bare `yarn test` is not usable here: it discovers the untracked `unslop/`
project, whose test needs ffmpeg.

## Replay

`node scripts/replay-incidents.js` replays ten anonymised incident shapes through the
deterministic code (stop classification, status kinds, link filtering, table stripping).
It prints PASS/FAIL per case and exits non-zero on a regression; it needs no database,
provider or network.

## Configuration added

Documented in `.env.example` and `docs/OPERATIONS.md`:

- `SPECTRA_REPLY_WATCHDOG_MS` (default 90000)
- `SPECTRA_GROUP_POSTS_PER_TURN` (default 2)
- `SPECTRA_RUN_NOTICE_RETRY_MS` (default 1500)

## Open risks (still live-only or unfinished)

- WhatsApp delivery is not observable server-side; "sent" in the database does not prove
  delivery. Fix 7's media-after-failed-text path and Fix 2's stop on WhatsApp are
  code-verified, not live-verified.
- There is still no outbox: a send that times out is not retried later, only reported. The
  banner (#4) and any dropped notice remain possible during a transport outage.
- 413 trimming on Groq is unchanged; a very long prompt can still be skipped.
- Tagged voice-note transcription (#19) is untouched and needs a live check.
- Proactive relative times (#17) are still model-written; the check-in wording is not
  code-computed.
- "Last match" (#7) still depends on search snippets; no result-date cross-check was added.
- Memory extraction losing a batch (#11) is unchanged.
- The prompt-level group rules (#14) and de-escalation line (#22) are instructions, not
  guarantees; only the post cap and link filter are enforced in code.
