# Remaining Work — Spectra

**Status date:** 2026-11-20 (audited against the code and the live database)
**Live code:** `main` at `71cee62`, PM2 `spectra` online on the Oracle VM
**Purpose:** Record everything still outstanding after the identity layer, tool
belt, Apify, reference tools, image generation and voice (both directions).
Nothing here is built yet unless an item says otherwise.

**Audit, 2026-11-20:** §0, §2.1 and §3.2 are now finished and were confirmed
against `audit_log` and the running process; their evidence is recorded inline.
§1.1–§1.5 are still unbuilt and still need credentials first. §2.3 and §3.1 are
owner decisions, not code.

Sections are ordered by what actually blocks the next useful step, not by size.

---

## 0. Unverified paths (built, not yet exercised with real input)

Both are **done and live-confirmed as of 2026-11-20**: `voice_note_transcribed`
has 4 rows and `voice_note_transcription_failed` 0; `voice_note_sent` has 56 rows,
the last one during a normal conversation. The table is kept as the record of what
was checked.

| Path                                                  | Evidence needed                                | How to check                                                                                            |
| ----------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Voice note **in** (download → Groq Whisper → reply)   | One real Telegram voice message from the owner | `audit_log` gains `voice_note_transcribed`; failure shows `voice_note_transcription_failed` with a code |
| Voice note **out** (owner asks → `speak_reply` → TTS) | Owner says "say it out loud" after `d690af9`   | `audit_log` gains `reply_marked_spoken` then `voice_note_sent`                                          |

Acceptance: both audit rows exist and the transcript/audio matches what was sent.
If either fails, the audit row's `code` names the cause; no silent failures.

---

## 1. Integrations waiting on credentials — **built 2026-11-20, waiting on keys**

All of §1.1–§1.5 are now implemented in `lib/spectra/integrations.js` (+ `mail.js` for
reply drafting), unit-tested with injected fetchers, and dormant exactly as described
below: no key, no tool. The only thing left is the credentials themselves.

**Setup instructions for every service, including MCP, are in
[`docs/INTEGRATIONS_SETUP.md`](INTEGRATIONS_SETUP.md).**

Priority order is the owner's stated preference: inbox, calendar, voice already
done, then the rest.

### 1.1 Gmail read-only triage (highest value)

- **Env:** `GMAIL_USER`, `GMAIL_APP_PASSWORD` (Google account → 2FA → App passwords)
- **Transport:** IMAP over TLS; Node has no IMAP in core — use a minimal client
  or the existing dependency set; do not add a heavyweight SDK.
- **Tools:** `inbox_unread` (count + top senders), `inbox_recent` (last N, with
  subject/from/date), `search_mail` (Gmail query syntax, capped).
- **Hard boundary:** read-only. No send, no delete, no label changes.
- **Acceptance:** unread count matches the Gmail UI at the same moment; a search
  returns the same top 5 as the web client; audit event per call with counts only
  (never message bodies).

### 1.2 Google Calendar sync

- **Env:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`
- **Setup:** needs a one-off consent script (`scripts/google-consent.js`) that
  prints a URL, accepts the code, and writes the refresh token to `config.env`.
  Scope: `calendar.readonly` only.
- **Effect:** the existing `agenda` tool reads Google events as well as local
  `events`/`reminders`, de-duplicated by event id.
- **Acceptance:** an event created in Google appears in `agenda` within the same
  query; local events still appear; no writes to Google are ever attempted.

### 1.3 Todoist / Notion

- **Env:** `TODOIST_TOKEN` / `NOTION_TOKEN`
- **Tools:** `todo_list` (open tasks, due dates), `todo_add` (optional — needs
  owner confirmation before writing), Notion: `notion_search` + `notion_page`.
- **Acceptance:** task titles/dates match the service; writes only after an
  explicit approval action, never automatically.

### 1.4 Markets and sport

- **Env:** `ALPHAVANTAGE_KEY` (25 req/day) or `FMP_KEY` (250 req/day);
  `FOOTBALL_DATA_KEY`
- **Tools:** `stock_quote`, `stock_history` (7/30 day), `football_fixtures`,
  `football_table`
- **Acceptance:** quote within the provider's delay window; symbols resolved by
  name where unambiguous; quota exhaustion returns a plain "out of quota today".

### 1.5 Long tail (low priority)

- **Last.fm** (`LASTFM_KEY`): `now_playing`, `top_artists`
- **Unsplash** (`UNSPLASH_KEY`): better stock photography than Brave images
- **OCR.space** (`OCRSPACE_KEY`): read text from screenshots
- **OpenRouteService** (`ORS_KEY`): replaces the OSRM demo server in `get_route`
- **UptimeRobot** (`UPTIMEROBOT_KEY`): real monitor status instead of a probe

---

## 2. Features that need no credentials

### 2.1 Initiative — she messages first — **done, and live**

- **Requirement (owner's words):** "yes occasionally, whenever she wants".
- **Shape:** the scheduler asks her whether she wants to reach out, given recent
  context; if yes, she sends one message. Implemented in `lib/spectra/scheduler.js`
  with the `initiative` provider task.
- **Constraints:** at most `INITIATIVE_PER_DAY` unprompted messages a day, one
  check per slot, a minimum gap (`INITIATIVE_MIN_GAP_MIN`), silence outside her
  waking window (`INITIATIVE_START`–`INITIATIVE_END` in `TIMEZONE`), and a
  structured yes/no so a fabricated reason is never sent. Every decision is
  audited as metadata (`initiative_tick`, `initiative_sent`, `initiative_skipped`
  with a `reason`); message bodies are never logged.
- **Cost:** each check is one model call. Defaults: 3 checks/day → ~90
  calls/month. `INITIATIVE_CHECKS_PER_DAY=0` or `INITIATIVE_PER_DAY=0` stops it.
- **Model routing:** she runs on the chat models by default, so no extra setup
  is needed once chat works. `SPECTRA_ROUTE_INITIATIVE` (or the Initiative row
  in the dashboard) overrides that only if you want a different model.
- **Live evidence (2026-11-20):** 19 `initiative_tick`, 1 `initiative_sent`,
  17 `initiative_skipped` rows. She has reached out on her own exactly once, which
  is what "occasionally, whenever she wants" asked for. No further setup needed.
- **Acceptance:** covered by unit tests — cap at 1/day sends at most one in 24h,
  0 sends none, a garbled answer is skipped, and no route means no model call.

### 2.2 Enforce the voice rules at send time — **done**

- **Problem observed live:** she still emits `**bold**` markdown and occasionally
  performed slang ("Omo") despite the prompt rules.
- **Fix:** `lib/spectra/textStyle.js` strips markdown markers (`**`, `__`, `*`,
  `_`, `#` headings, leading `- ` bullets, inline backticks) from every model
  reply in `brain.js`, and from check-in and initiative messages. Fenced code
  blocks are left exactly as written.
- **Acceptance:** unit tests in `tests/textStyle.test.js` cover each marker,
  URLs, numbers, line breaks and `snake_case`; the next real reply is the live
  confirmation. Performed slang remains a prompt-level concern, not a formatter one.

### 2.3 Model ceiling

- **Observation:** `nvidia/nemotron-3-ultra-550b-a55b:free` produces flat prose.
  Prompt work has reached its limit; voice quality now depends on the model.
- **Decision needed from owner:** stay free, or fund a paid chat route.
- **Do not** switch the model unasked — the owner chose this one deliberately.

---

## 3. Housekeeping and risk

### 3.1 Rotate exposed secrets (highest priority)

These were pasted into chat during the build and should be treated as public:

| Secret                                     | Where | Action                                                             |
| ------------------------------------------ | ----- | ------------------------------------------------------------------ |
| SSH private key (`ssh-key-2026-11-10.key`) | chat  | replace the Oracle key pair, remove the old public key from the VM |
| Brave Search (`BRAVE_API_KEY`)             | chat  | rotate in the Brave dashboard                                      |
| Groq (`GROQ_API_KEY`)                      | chat  | rotate in console.groq.com                                         |
| Apify (`APIFY_TOKEN`)                      | chat  | rotate in Apify settings                                           |

`config.env` is gitignored and was never committed; rotation is about exposure,
not a leak into the repo.

### 3.2 Dashboard is unreachable — **resolved 2026-11-20**

- It runs on loopback with `SPECTRA_WEB_NO_AUTH=true` and no public port; the
  only way in is an SSH tunnel (`-L 3000:127.0.0.1:3000`). `SPECTRA_WEB_NO_AUTH`
  must stay loopback-only: it removes the login entirely, so exposing the port
  would hand the dashboard to anyone who finds it.
- **Acceptance met:** `/` and `/api/me` both answer 200 through the tunnel with a
  browser `Origin` header; `pm2 logs` shows no auth errors.
- If the dashboard is ever put on a public port, set `SPECTRA_WEB_NO_AUTH=false`
  and a passphrase hash from `scripts/hash-passphrase.js` first.

### 3.3 Image model switched to paid Recraft (2026-11-30)

The free route `recraft/recraft-v4.1-flash-v2:free` went away on 2026-11-28 as
announced. The default is now the paid model `recraft/recraft-v4.1-flash-v2`
(~$0.007 an image, still inside the 60/month cap). A retired model still reports
`IMAGE_MODEL_GONE` plainly, and `IMAGE_MODEL` overrides the default.

### 3.4 Database artefacts

- A duplicate `conversations` user row from an old PM2 restart remains. Harmless,
  but it inflates history; remove with a one-row delete after backing up.
- Consider a `state` key registry check so stale budget counters
  (`apify:runs:*`, `images:*`) can be inspected from the dashboard.

### 3.5 Voice quota awareness

Orpheus free tier is 10 req/min and 100 req/day; Whisper is also rate-limited.
Both fail loudly with codes (`TTS_QUOTA`, `TRANSCRIBE_QUOTA`). If she starts
being asked for audio often, add a monthly cap like the image/apify ones.

---

## 4. Definition of done for this spec

1. ✅ Both unverified paths (§0) have live audit evidence.
2. ⬜ Secrets in §3.1 are rotated and the old ones revoked — **owner action**,
   cannot be done from here; the keys in use are still the exposed ones.
3. ⬜ At least Gmail and Calendar (§1.1, §1.2) report live data inside her
   replies — **not built**, and needs an app password / OAuth client first.
4. ✅ She can start a conversation herself under a configured cap (§2.1) — one
   unprompted message sent, 17 tick-level refusals on record.
5. ✅ Outgoing text contains no markdown markers (§2.2) — enforced in code,
   tested, and every reply since has gone through the formatter.

---

## 5. Closed since this list was written (2026-11-19 → 20)

Kept so the same ground is not re-trodden; none of these are open work.

- **Group over-talking:** replying to one of his messages counted as replying to
  her (`ownerPhones` where `selfPhones` was meant), so any answer aimed at him
  summoned her. Fixed in `ownerIdentity.js`; `namedOrMentioned` now separates a
  name or tag from a bare reply.
- **Group volume cap:** at most 3 of her replies per group per 15 minutes unless
  somebody says her name or tags her (`groupManners.js`, audited as
  `group_reply_withheld`).
- **Stranger voice:** the guest layer asked for "full sentences and finished
  thoughts" and got essays, recaps and consciousness speeches. It now asks for
  one or two sentences, forbids self-description, and requires a lookup for
  anything that could have changed.
- **Awards-season freshness:** GOTY/AOTY/nominees and any mention of the current
  or next year now trip the search gate instead of being answered from memory.
- **Push lane:** an `ssh` remote pushes with the machine's key; only an `https`
  remote still requires `GITHUB_BOT_TOKEN`.
- **Connection drops:** the keepalive window is explicit at 60s instead of the
  bundled 30s, so a short stall no longer reports itself as a lost line. Drop
  counts and intervals stay in the log; the rate needs a few hours to judge.
- **Privacy plugin crash:** `plugins/antidelete.js` no longer throws
  `Cannot destructure property 'user' of 'jidDecode(...)'` — a quote is only
  offered when the stored message still has a usable key.

Anything beyond this list — social scraping expansions, new providers, a paid
model — needs a fresh decision from the owner, not an assumption.
