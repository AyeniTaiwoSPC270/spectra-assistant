# Spectra audit: report

Branch `audit/2026-12-01`, from `main` at `c8771e9`, run 2026-12-01/02. Nothing merged or pushed. Companion files: `baseline.md`, `tool-inventory.md`, `tool-matrix.md`, `threat-model.md`, `NEEDS-OWNER.md`.

## Verdict

Every finding that code can fix is fixed on this branch. Each fix has a test that failed before it and passes after; where the before-state was an outage-class bug, the existing tests caught it first.

At baseline the serious problems were plain ones:
- A stranger could make the owner's number message anyone.
- A regex-only shell gate passed 24 of 46 bypasses, and every command saw every API key.
- Six fetch paths could be pointed inside the machine, and the browser followed redirects anywhere.
- The passwordless desktop viewer listened on the network.
- Goal runs and owner-turn workers could act on injected text, including rewriting her rules and memory.
- A PDF she made was never sent.
- The new Anthropic route would have refused every owner turn.

**Three things remain open, none of them fixable by me from here:**
1. **The two major dependency upgrades.** sharp 0.35 and simple-git 4 are needed for most of the remaining advisories. The permission system blocked them, in line with the brief's "no major bumps". They are your call.
2. **An old session id in local git history.** It needs rotating, and the branch is yours to delete.
3. **Telegram retries.** They have no idempotency key, so a rare duplicate on Telegram is possible. Accepted and documented.

**Two fixes only take effect after a step on the server:**
- **The shell user (SHELL-SBX)** needs a Linux user and a sudoers rule (`OPERATIONS.md`).
- **Live checks.** Real WhatsApp, Telegram, Chromium, keys and phones are all in `NEEDS-OWNER.md`.

## Counts

| | before | after |
|---|---|---|
| Tests (`node --test tests/*.test.js`, Git Bash) | 800 run: 798 pass, **1 fail**, 1 skip | **862 run: 861 pass, 0 fail**, 1 skip (Windows symlink) |
| Same suite with every DNS lookup disabled | not run (toolbelt tests needed live DNS) | 857 pass, 0 fail (before the last 4 tests were added) |
| Lint | **573 errors** | 0 |
| Web build / smoke / incident replay | pass / pass / 10 of 10 | pass / pass / 20 of 20 |
| `yarn audit` | 67 advisories (4 critical, 42 high) | 48 (3 critical, 32 high); the rest need major bumps |
| Tools (147) | — | 11 VERIFIED, 47 FIXED, 69 VERIFIED-EXISTING, 20 CODE-ONLY, **0 known BROKEN** |
| Findings (46, plus 1 informational) | | **43 fixed, 3 open** (DEP-1 partial, HIST-1, TG-1) |

## Findings

Fixed means a commit on this branch with a test that failed before it.

| id | sev | area | where (at time of finding) | description | status |
|---|---|---|---|---|---|
| INV-1 | critical | guests | `brain.js:104`, `guestTools.js:484`, `index.js:2083` | Guests and unknown strangers had the owner's `post_message` (any number, groups, 10 targets) | FIXED `8b775df` |
| SEC-1 | high | shell | `shell.js:24-71` | Regex-only gate; 24 of 46 bypasses ran unattended | FIXED `0d2c875` |
| SEC-2 | high | shell | `shell.js:144` | Child processes inherited every key | FIXED `0d2c875` |
| SEC-4 | high | SSRF | `toolbelt.js:432` | Redirects followed after the first check | FIXED `032be0c` |
| SEC-5 | high | SSRF | `imageBytes.js:42` | Image fetch had no address check | FIXED `032be0c` |
| SEC-6 | high | SSRF | `audio.js:109` | `send_audio` read any inside URL out as audio | FIXED `032be0c` |
| SEC-7 | high | autonomy | `autonomy.js:90-108` | Runs could rewrite rules, persona and memory unasked | FIXED `05bf1f2` |
| SEC-8 | high | browser | `browserService.js:130` | Chromium followed redirects and links anywhere | FIXED `50738ac` |
| SEC-9 | high | desktop | `desktopService.js:95` | noVNC on all interfaces in front of `x11vnc -nopw` | FIXED `c00bf69` |
| SCHEMA-1 | high | providers | `actions.js:137` | `forget_memory` schema refused by Anthropic, killing every turn on that route | FIXED `4296465` |
| INV-2 | high | delivery | `index.js:877` | `make_pdf` never delivered | FIXED `6b64c68` |
| KI-1 | high | stop | `stopIntent.js` | Real stop phrases reached the model | FIXED `fed16c4` |
| KI-2 | high | replies | `index.js:587` | No outbox for owner replies | FIXED `41eef40` |
| PI-1 | high | injection | brain owner loop | After outside content, a turn could send, change rules or run commands | FIXED `4dac2fb` |
| PI-2 | high | injection | `brain.js:1268` | Owner-turn workers ran every tool ungated | FIXED `4dac2fb` |
| SHELL-SBX | high | shell | deployment | Approved commands could read `config.env` | FIXED in code `9889ca1`; takes effect once you create the shell user (`OPERATIONS.md`) |
| DEP-1 | high | deps | `package.json` | 67 advisories | PARTIAL `80a27d0`: 67 → 48. sharp 0.35 and simple-git 4 are left for you (major bumps were blocked) |
| PROV-1 | medium | providers | `providers/index.js:162` | 429/5xx bodies stored in `audit_log` | FIXED `559ef85` |
| SEC-3 | medium | git | `git.js:299` | Push approval didn't show the remote | FIXED `ba643bf` |
| SEC-10 | medium | dashboard | `api/server.js:1947` | Sign-in-free dashboard would serve on a public host | FIXED `151f8e0` |
| INV-3 | medium | delivery | `index.js:475` | Background worker files dropped | FIXED `6b64c68` |
| ARGS-1 | medium | tools | `taskTools.js`, `runTools.js` | Raw ZodError; no guided retry | FIXED `4296465` |
| INV-7 | medium | autonomy | `autonomy.js:51` | 36 reads classed as writes | FIXED `4296465` |
| INV-5 | medium | browser | `browser.js` | `browse_act` unasked in the owner lane | FIXED by PI-1: held after any page read; a direct request from him still runs |
| KI-3 | medium | time | `scheduler.js:36`, `brain.js:176` | Model did date sums from epoch ms | FIXED `99bfd67` |
| KI-5 | medium | groups | `groupPrivacy.js:40` | No code enforcement of "no personal details" | FIXED `bd6c406` (number and email). Mockery and impersonation stay prompt-level: no pattern separates them from speech |
| KI-6 | medium | freshness | `freshness.js:329` | "Last match" dated by page, not match | FIXED `bbca4c9` |
| KI-7 | medium | memory | `memoryExtract.js:153` | Unreadable answer lost a batch | FIXED `c9fca04` |
| KI-8 | medium | delivery | none | WhatsApp receipts never read | FIXED `41eef40` |
| GIT-1 | medium | git | `git.js:180` | GitHub token in `.git/config` **and in every clone's `audit_log` row** | FIXED `9490a83` |
| INV-6 | medium | cost | `brain.js:542` | Guests spent the image budget | FIXED `c01db70` |
| SSRF-R | medium | SSRF | `web.js` | DNS rebinding between check and connect | FIXED `02223c2` (Chromium is covered by SEC-8 per request, not pinned) |
| OUTBOX-MEDIA | medium | delivery | `index.js` | Failed images, documents and audio were not retried | FIXED `ae411cc` |
| PERF-1 | medium | db | `audit_log` | No index; 74 ms full scan per turn at 300k rows | FIXED `8fec43b` (0.05 ms) |
| STOP-2 | low | stop | `stopIntent.js:99` | "abeg stop?" obeyed | FIXED `fed16c4` |
| INV-4 | low | runs | `runner.js:72` | Deny list named a non-existent tool | FIXED `4296465` |
| LINT-1 | low | tooling | `eslint.config.js` | Build output linted | FIXED `63a196c` |
| DOS-1 | low | media | `media.js` | Zip bomb in a docx/pptx | FIXED `2f1d1a3` |
| UX-1 | low | replies | `brain.js` | Duplicated confirmation line | FIXED `b765383` |
| MEM-1 | low | memory | `memoryExtract.js` | Promised back-off not implemented | FIXED `2fb4f58` |
| ENV-1 | low | config | `.env.example` | 54 undocumented variables | FIXED `1631519` |
| PI-3 | low | injection | `brain.js` | MCP reads wrongly held by the PI-1 hold | FIXED `f1d716d` |
| AUD-1 | low | audio-service | `main.py` | Upload kept client extension (ffmpeg playlist read) | FIXED `9660bcf` (helper checked with plain Python; pytest needs the service's requirements) |
| TEST-NET | low | tests | toolbelt, knowledge | Tests needed live DNS; knowledge followed redirects unchecked | FIXED `828782e` |
| HIST-1 | low | secrets | history `7af5291` | Legacy Mellow `SESSION_ID` in local branch `backup/audit-0.1` | OPEN: rotate it; deleting that branch is your decision |
| TG-1 | low | replies | `ownerOutbox.js` | Telegram has no idempotency key, so a retried send after an ambiguous timeout can duplicate | ACCEPTED: WhatsApp retries reuse the message id; Telegram cannot |
| ID-1 | info | identity | `ownerIdentity.js:14` | LID digits and phone digits share one comparison space | A collision needs a 13-digit LID equal to his number; no change |

## What is VERIFIED vs CODE-ONLY

**VERIFIED (ran):**
- Every tool's schema, bad-argument handling, uniqueness, key gating, and five upstream faults.
- Delivery of PDF, pptx, PNG and worker docx, including after a failed text send.
- Text and media outbox: retry with the same id, crash sweep, expiry, stop cancel, receipts.
- Guest limits and strangers.
- Stop phrases.
- Times in check-ins, initiative and chat context.
- Tagged voice notes.
- The PI-1 hold, the PI-2 worker gate, and the MCP exemption.
- 46 shell bypasses.
- The SSRF matrix, the rebinding refusal, and one real GET to example.com through the pinned socket.
- The browser route guard (fake Playwright).
- `self_change` gating.
- The dashboard bind refusal.
- Git: local bare repo, token handling via a fake shell.
- Zip bomb.
- The audit-log index query plan.
- The whole suite with DNS off.
- `yarn audit`.

**CODE-ONLY:**
- Real WhatsApp/Telegram behaviour, including whether WhatsApp dedupes a reused message id.
- Live Chromium; noVNC/Xvfb (Linux only).
- The `sudo` shell user (needs a Linux server).
- yt-dlp, mail, calendar and keyed integrations against real services; MCP servers; real providers.
- The audio service's pytest suite (dependencies not installed here).

All of these are in `NEEDS-OWNER.md`.

## What I read, skimmed, and did not open

**Read closely:** brain, index, guestTools, shell, git, autonomy, runner, agents, memoryExtract, scheduler, freshness, groupPrivacy, stopIntent, web, toolbelt (fetch), imageBytes, audio (fetch), browserService, desktopService, api/server (middleware, auth, routes, listen), providers/index and anthropic, sendQueue, db, backup (keys), mcp (design, API), mail (send path), ownerIdentity, `plugins/spectra.js`, the handlers owner check, `audio-service` (bind, upload, subprocess).

**Skimmed:** media, knowledge (fetch), taskTools, runTools, mellowTools, transports/whatsapp, routines, proactivity, actions, commands (call sites), `web/src` (XSS sinks, storage, dynamic links only).

**Not opened:** integrations and betting internals (covered by the fault matrix, not read), tts, vision, transcribe internals, memory/embeddings/rerank/summary/consolidate, router/critic/verify, group context/participation/manners, settings, guestAccess (via tests only), telegram transport, reconnect/stability, the 84 legacy plugins beyond `spectra.js`, and the Baileys patch diff. The dead-code pass (Phase 2.7) went only as far as the env-var audit.

## Follow-ups (yours to decide; none started)

| # | follow-up |
|---|---|
| F-1 | Upgrade sharp to 0.35 and simple-git to 4.x on a test instance, then run the suite (they carry most of the remaining critical/high advisories) |
| F-2 | Create the shell user per `OPERATIONS.md` and set `SPECTRA_SHELL_USER` |
| F-3 | Rotate the old Mellow session id; delete branch `backup/audit-0.1` if you no longer need it |
| F-4 | Run every check in `NEEDS-OWNER.md`, especially 1.12 (WhatsApp dedupe of a resent id) |
| F-5 | Decide a retention period for `audit_log` (it is kept forever) |
| F-6 | Review the unopened modules listed above |
