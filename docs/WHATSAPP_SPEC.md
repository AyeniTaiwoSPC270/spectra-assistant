# WhatsApp — build spec

**Status date:** 2026-11-14
**Live code:** `main` at `9979aca`, PM2 `spectra` online on the Oracle VM
**Purpose:** Turn the existing, never-run WhatsApp transport into a second live
channel for the owner, at media parity with Telegram, without changing the
Mellow plugin layer.

**Status 2026-11-15:** §5.1, §5.2, §5.4, §5.5 and §5.6 are built and deployed with
tests; §5.3 and §5.7 need the live pairing and are listed as a checklist in
`docs/WHATSAPP_NOTES.md`. `WHATSAPP_ENABLED` is still `false`: the code is ready, the
device is not linked. Each item was one commit with its own tests, per the repo rules,
and the work was built in full before pairing, as decided (owner decision 6).

---

## 1. Verified starting point

WhatsApp is **not** a new feature. The socket, transport and delivery paths exist
and are unit-tested; none of them has ever met a real session.

Present today:

| Piece | File | State |
| ----- | ---- | ----- |
| Baileys socket, reconnect backoff, manual re-link detection | `index.js`, `lib/spectra/reconnect.js` | code, tested |
| Owner self-chat channel (`fromMe` in own chat only) | `lib/spectra/transports/whatsapp.js` | code, tested |
| Send queue with per-chat pacing, retries, loop guard | `lib/spectra/sendQueue.js` | code, tested |
| Reply routing to originating transport, failover both ways | `lib/spectra/index.js` | code, tested |
| Document / audio / voice-note out | `lib/spectra/index.js` | code, voice path untested live |

Absent today:

- `session/` does not exist on the VM; no device has ever been linked.
- `WHATSAPP_ENABLED=false` in `config.env`; every boot logs
  `WHATSAPP_ENABLED=false — starting Spectra with Telegram only`.
- `conversations` holds 530 rows, all `transport = 'telegram'`.
- `docs/WHATSAPP_NOTES.md` records that live JID/LID forms have not been observed.

Parity gaps, confirmed in code (not inferred):

| Direction | Telegram | WhatsApp today |
| --------- | -------- | -------------- |
| Text | works live | code only |
| Documents out | works | `sendDocument` present |
| Audio file out | verified live (msg 581) | `sendAudio` present |
| Voice note out | `sendVoice` | `sendAudio` with `ptt: true`, already written |
| **Pictures out** | `sendPhoto` | **falls back to sending the image URL as text** |
| **Voice note in** | download → Whisper → transcript | **message silently dropped** |

The two bold rows are the only real code to write (§5.4, §5.5).

---

## 2. Owner decisions

| # | Decision | Answer |
| - | -------- | ------ |
| 1 | Which number | A second number he owns — not the main number |
| 2 | What it is for | A second place to talk to her |
| 3 | Mellow group plugins | Kept exactly as they are |
| 4 | Media parity | Full parity with Telegram |
| 5 | Proactive messages and reminders | Follow the channel he last used |
| 6 | Build order | Build all items, then pair and test once |

Consequences that follow from the above, and are part of this spec:

- **One brain, one memory.** Both channels write to the same `conversations`
  table and read the same memories. No syncing, no per-channel copies. She must
  not treat the two as different relationships or greet him as a stranger on the
  second channel.
- **Plugins unchanged.** `lib/handlers.js`, `plugins/` and the command prefix
  stay untouched by this spec. The linked number behaves like a Mellow bot in
  groups; Spectra's owner path is layered on top of it. A future change to that
  is a separate owner decision, not a cleanup.
- **Her unprompted messages follow him.** Reminders and initiative go to the
  channel he last spoke on, so a reminder he set on WhatsApp comes back on
  WhatsApp. The honest caveat: "last used" is a heuristic — if he moves to
  Telegram for an hour and a reminder from yesterday fires, it still arrives on
  whichever channel was last, not the one he is looking at. When the chosen
  channel is disconnected it falls back to the other, and the audit records which
  channel was chosen and whether it fell back.

---

## 3. Boundaries

- **Owner only.** The Spectra channel is the owner's self-chat. Messages from
  other people never reach `chat()` — unchanged by this spec.
- **The second number stays non-critical.** No bank, OTP, family contact, or
  primary login may depend on it. Baileys is an unofficial client and a ban is
  the one risk that cannot be engineered away.
- **Session material never leaves the host.** `session/` is gitignored, never
  pasted into chat or tickets, backed up once on the VM after pairing. If it is
  ever exposed: unlink the device in WhatsApp, delete `session/`, re-pair.
- **No secrets in the repo.** QR codes and credentials stay on the VM.
- **Honest failures.** Every new path gets an audit code; nothing fails silently
  and nothing claims success it did not achieve.

---

## 4. Environment

| Var | Value | Note |
| --- | ----- | ---- |
| `WHATSAPP_ENABLED` | `true` | only set once `session/` exists |
| `SPECTRA_PRIMARY` | `telegram` | unchanged until the owner says otherwise |
| `ALWAYS_ONLINE` | unchanged (empty) | she should not appear permanently online |
| `ACTIVE_PRESENCE` | `false` | off by default; when on she reads as online while handling a message and away again after 90s quiet |
| `READ_RECEIPTS` | `false` | off by default; when on, messages she answers are marked read (blue ticks); private strangers get none |

The pairing script writes `session/`; the runtime only reads it. Enabling the
transport without a session must fail loudly at boot, not half-start.

---

## 5. Work items

### 5.1 Pairing script — `scripts/whatsapp-pair.js`

The bot runs headless under PM2, where a QR code prints as unreadable noise in
the logs. This script is the deliberate, separate pairing step.

- Starts its own socket with `useMultiFileAuthState("session")`, prints the QR as
  terminal text, waits for `connection === "open"`, prints the linked number's
  JID form, saves credentials, closes, exits 0.
- Times out with a non-zero exit and a plain message if no scan happens within
  the QR refresh window.
- Never touches the spectra DB, never sends a message, never logs credentials.
- **One new dependency:** `qrcode-terminal` (small, pure JS, no transitive deps).
  Rejected alternative: relying on Baileys' own terminal printing, which is what
  produced the unreadable output under `pm2 logs`.
- Usage documented in `docs/OPERATIONS.md`; `docs/WHATSAPP_NOTES.md` gains the
  observed JID/LID forms after the first live pairing.

**Acceptance:** from a clean VM with no `session/`, the script pairs the second
number in one run, `session/` contains credentials, exit code 0, nothing secret
in the output.

### 5.2 Proactive channel selection

Reminders and initiative currently resolve through `SPECTRA_PRIMARY`. They now
follow the owner's last-used channel.

- Persist one `state` key (`active:owner_channel`) written on every owner message,
  both directions, with the timestamp.
- `sendProactive` and the reminder/initiative senders prefer that channel, fall
  back to the other when it is disconnected or the send fails, then to the
  configured primary. Existing `transport_failover` audit covers the fallback;
  add `proactive_channel` with the chosen channel and reason.
- Never send the same message twice because both channels are live.
- A stale key (older than the current boot, or a channel never connected) is
  treated as "no preference" and resolves to the primary.

**Acceptance:** a reminder created while talking on Telegram arrives on Telegram;
the same reminder created after a WhatsApp exchange arrives on WhatsApp; with the
chosen channel disconnected it arrives on the other one, once, with an audit row.

### 5.3 Enable and prove the text path

- Set `WHATSAPP_ENABLED=true`, `pm2 restart spectra`, confirm the boot line
  changes and the socket reports open.
- Live checks, in order:
  1. A self-chat message gets a reply, and the reply arrives on WhatsApp.
  2. Her own reply does **not** trigger another reply — the loop guard holds for
     a five-message exchange. This is the highest-risk path in the whole spec.
  3. `pm2 stop` the socket / drop connectivity: the next reply still lands on
     Telegram with a `transport_failover` audit row.
  4. The same conversation continues across channels — memory and history shared,
     no re-introduction.
- Kill `WHATSAPP_ENABLED=true` with no `session/` and confirm a clear boot
  failure rather than a silent half-start.

**Acceptance:** all four checks pass, with audit rows for 2 and 3.

### 5.4 Pictures out — `sendImage`

- `lib/spectra/sendQueue.js`: `sendImage(to, file, options)` mirroring
  `sendDocument`, so it inherits pacing, retries and loop tracking.
- `lib/spectra/transports/whatsapp.js`: `sendImage` next to `sendAudio`.
- `lib/spectra/index.js`: `deliverImageActions` builds a sender for WhatsApp as
  well as Telegram; the URL-as-text fallback stops being the WhatsApp default.
- Reject non-images before sending (`file-type` is already a dependency) and
  audit `IMAGE_NOT_AN_IMAGE` rather than posting a broken attachment.

**Acceptance:** `search_images` and a generated image both arrive as real
pictures on WhatsApp; audit shows `image_sent`; no image URL is ever posted as
text on that channel.

### 5.5 Voice notes in — the silent drop

Today `textFromMessage` returns `""` for an audio message, so `handleIncoming`
returns `false` and the note vanishes with no reply and no audit row.

- Detect `audioMessage` in `incomingText` / transport: download the bytes through
  the socket, transcribe with the existing `createTranscriber`, feed the
  transcript into the same path Telegram uses.
- Audit `voice_note_transcribed` (seconds, chars, language) and
  `voice_note_transcription_failed` with a code — same events, same shape as the
  Telegram path.
- Honest user-facing lines on failure, matching Telegram's wording, never a
  silent no-reply.
- Size cap consistent with the Telegram path.

**Acceptance:** a real WhatsApp voice note gets a spoken-topic reply; the
transcript matches what was said; the audit rows exist; a non-audio attachment is
ignored without an error.

### 5.6 Voice notes out — format correctness

The `ptt: true` path exists, but TTS produces mp3 and WhatsApp voice notes want
ogg/opus.

- When ffmpeg is available (`/usr/bin/ffmpeg`, confirmed on the VM), convert to
  ogg/opus before sending so it renders as a voice-note bubble.
- If conversion fails or ffmpeg is missing, send it as a plain audio file and
  audit `voice_note_degraded` — never a silent attachment of the wrong kind.
- Temporary files cleaned up in all paths.

**Acceptance:** `speak_reply` arrives as a playable WhatsApp voice note; audit
shows `voice_note_sent` with the transport; no temp files left behind.

### 5.7 Confirm what already exists

Documents and audio files were written before the transport ever ran; verify
rather than rebuild.

**Acceptance:** a document and a real audio file (the archive.org path used for
message 581) both arrive intact on WhatsApp, with `document_attachment_sent` and
`audio_sent` audit rows.

---

## 6. Out of scope

- Replies to anyone other than the owner; group behaviour; any change to Mellow
  plugins, commands or permission gating.
- Making WhatsApp the primary channel (a separate decision; decision 5 covers
  proactive routing only).
- History sync from the phone.
- Status, stickers, reactions.

---

## 7. Risks

| Risk | Mitigation |
| ---- | ---------- |
| Self-chat reply loop burns model quota | every media path unit-tested while `WHATSAPP_ENABLED=false`; §5.3 check 2 run first in the first live session; existing id-keyed loop guard |
| Number banned by Meta | second, non-critical number; first live session on a throwaway-scale scope |
| Session loss forces re-pairing | one backup of `session/` on the VM; `docs/WHATSAPP_NOTES.md` procedure |
| Two channels double-notify the owner | decision 5 applied once, in §5.2, for reminders and initiative |
| Plugins acting on her own messages | verified in §5.3 check 2, not assumed |
| Wrong-format voice note | §5.6 explicit degraded path with audit |

---

## 8. Definition of done

1. `session/` exists on the VM for the second number; the bot boots with
   `WHATSAPP_ENABLED=true` and no manual intervention.
2. Text, pictures, documents, audio files and voice notes all work in both
   directions on WhatsApp, verified live with audit rows.
3. Failover to Telegram works with `transport_failover` recorded, and proactive
   messages follow the last-used channel (§5.2).
4. No loop, no silent drop, no link-instead-of-file anywhere.
5. `node --test` and eslint clean at every commit; each item is its own commit,
   pushed and deployed with the live check recorded.
