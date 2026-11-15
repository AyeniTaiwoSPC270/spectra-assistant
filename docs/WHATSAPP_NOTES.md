# WhatsApp test pairing notes

- Development and acceptance testing must use a spare/test WhatsApp number. Do not link the owner's real number during development.
- Session bootstrap through `SESSION_ID`/GitHub Gist has been removed. Baileys stores linked-device credentials locally under `session/` using `useMultiFileAuthState`.
- On the first run, start the bot locally and follow the QR displayed by Baileys in the terminal using WhatsApp → Linked devices → Link a device. Do not copy the QR or session files into chat, tickets, or source control.
- `session/` is ignored by Git. Keep the test session local and protected. If a session is exposed, unlink that device in WhatsApp and relink it.
- Observed on the live link of 2026-11-15 (second number `2349135302482`):
  JID `2349135302482@s.whatsapp.net` on self-chat, device form `2349135302482:3@s.whatsapp.net`,
  LID `29584456204522:3@lid`. Sender JIDs arrive in both forms, so matching the owner must
  resolve LID to the phone number rather than compare strings.

## Pairing procedure (2026-11-15)

- Pair from a terminal, not from `pm2 logs`: `node scripts/whatsapp-pair.js`. The bot
  itself no longer shows a QR, and refuses to boot with `WHATSAPP_ENABLED` on and no
  `session/creds.json`.
- The script prints the linked JID and LID forms on success.
- Typing the number in PowerShell does not work: `~` and `VAR=value` belong to the VM's
  shell, so the command must run over `ssh … "cd ~/spectra-assistant && …"` or from the
  VM prompt itself.
- What blocked linking for three attempts, in case it recurs:
  - Baileys announces a WhatsApp Web version. Its bundled default lags the real one, and
    a stale version makes the phone accept the code and then refuse the link with no
    server-side reason. `lib/spectra/waWebVersion.js` fetches the current one.
  - `requestPairingCode` never completed on this account (tried four times, fresh
    sessions); the QR path did, so a QR is the route to try first.
  - 515 is success, not failure: WhatsApp closes the socket to force a reconnect with the
    credentials it just issued. Exiting there leaves `creds.json` half-written.
  - That half-written session answers the next attempt with 401, so the script clears an
    unfinished session instead of resuming it.
  - QR linking leaves `creds.registered` false — Baileys only sets it in the code flow.
    `creds.me` is what proves the device is attached.
- Back up `session/` once (see `docs/OPERATIONS.md` §11). It is gitignored, never pasted
  into chat or tickets, and re-linking means unlink-then-delete-then-pair.

## Live acceptance checklist (run in this order after pairing)

The code is built and deployed; these are the checks that need the real device.
Run them once, on the second number, and record the result next to each.

1. **Text path** — send a self-chat message, confirm the reply arrives on WhatsApp
   and `conversations` gains rows with `transport = 'whatsapp'`.
2. **Loop guard first** — exchange five messages back to back. Her replies must not
   trigger further replies. This is the highest-risk path; check it before anything else.
3. **Failover** — stop the WhatsApp socket (or kill connectivity), send a message, and
   confirm the reply lands on Telegram with a `transport_failover` audit row.
4. **Proactive routing** — set a reminder from WhatsApp, confirm it comes back on
   WhatsApp, and check the `proactive_channel` row says `last_used`.
5. **Pictures** — ask for an image and for a searched picture; both must arrive as
   pictures, with `image_sent`, never as a link.
6. **Voice note in** — send a voice note, confirm the transcript matches and
   `voice_note_transcribed` exists; then send silence and expect an honest line plus
   `voice_note_transcription_failed`.
7. **Voice note out** — say "reply with voice notes until I tell you to stop" and
   confirm the reply is a playable voice-note bubble (`audio/ogg; codecs=opus`), with
   `voice_note_sent`. If it arrives as a plain file, check `voice_note_degraded`.
8. **Documents and audio** — ask for a document and for an audio file; both must arrive
   intact with `document_attachment_sent` and `audio_sent`.
9. **Shared brain** — continue the same conversation across both channels; no
   re-introduction, same memories, one `conversations` table.

After check 1, record the observed `JID` and `LID` forms above, replacing the
"not observed" line.
