# WhatsApp test pairing notes

- Development and acceptance testing must use a spare/test WhatsApp number. Do not link the owner's real number during development.
- Session bootstrap through `SESSION_ID`/GitHub Gist has been removed. Baileys stores linked-device credentials locally under `session/` using `useMultiFileAuthState`.
- On the first run, start the bot locally and follow the QR displayed by Baileys in the terminal using WhatsApp → Linked devices → Link a device. Do not copy the QR or session files into chat, tickets, or source control.
- `session/` is ignored by Git. Keep the test session local and protected. If a session is exposed, unlink that device in WhatsApp and relink it.
- The actual JID/LID forms have not been observed in a live test session; record them here only after Phase 1 testing on the spare number.
