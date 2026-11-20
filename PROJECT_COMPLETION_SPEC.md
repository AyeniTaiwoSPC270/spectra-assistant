# Spectra Assistant — Project Completion Specification

**Status date:** 2026-11-10  
**Target GitHub repository:** `spectra-assistant` (private)  
**Product/display name:** `Spectra`  
> **Historical (written 2026-11-14). Superseded.** Everything in sections 3.A–3.C and
> 3.E–3.F is done: the bot is deployed on the Oracle VM, WhatsApp is linked, Telegram is
> live, and the dashboard is reachable through an SSH tunnel. The current outstanding
> list — with a fresh audit — is [`docs/REMAINING_WORK.md`](docs/REMAINING_WORK.md);
> read that instead of this file's "remaining work" sections.

**Purpose:** Record the remaining work, setup requirements, dependencies, and acceptance checks needed to finish the already-agreed Spectra scope. This is a completion plan, not a request to add the optional wishlist features (email, calendar sync, voice input, web search, etc.).

## 1. Completion definition

The agreed project is complete when:

1. The renamed project is safely pushed to the owner's private GitHub repository.
2. Spectra runs on the owner's Oracle VM, with SSH and cloud exposure configured safely and costs checked.
3. The Telegram bot accepts commands only from the configured owner's private chat. Because the current Mellow runtime always starts a WhatsApp socket, a spare/test WhatsApp account must also be linked for this deployment.
4. Direct Telegram commands work without an AI provider; model-powered conversation and actions work once OpenRouter credentials and model routes are configured.
5. The important workflows pass live acceptance tests, including the approval boundary for outbound messages.
6. The operator has a tested local encrypted backup and documented recovery steps.

No live/provider acceptance may be claimed until the real integration is exercised.

## 2. Current implementation and verification

### Implemented

- Owner-only assistant runtime and direct commands for goals, wins, reminders, events, memories, pending actions, chat permissions/summaries, documents, and status.
- Fixed schemas and permission checks for actions; ambiguous recipients are rejected rather than guessed.
- Outbound messages are drafted first. A recipient must be explicitly allowed for sending, and a draft requires a separate explicit approval before delivery. Expired/revoked drafts fail closed.
- WhatsApp self-chat handling and Telegram owner-private-chat handling; Telegram long polling, owner-ID discovery, queue/retry handling, and voice upload support.
- Allowlisted chat text capture and untrusted-lane summaries; media is not stored as bytes.
- Versioned Markdown/DOCX/PDF documents, authenticated web API, session/CSRF controls, protected generated-audio endpoint, responsive dashboard, and avatar fallback.
- ElevenLabs TTS adapter, fixed emotions (`neutral`, `happy`, `sad`, `angry`, `surprised`, `thinking`), voice-note delivery, and optional VRM avatar integration.
- AES-GCM encrypted local backup and explicit-confirmation restore scripts.
- Existing Mellow feature controls, audit trail, conservative defaults, and test coverage for permissions and safety boundaries.

### Verification completed

- Full automated suite: **76/76 passing**.
- Web production build and `node scripts/smoke.js` passed.
- Targeted backend lint, Prettier check, and `git diff --check` passed.
- Latest feature work, branding, and this completion specification are committed locally. The Git history was rewritten to remove the old tracked `config.env`; a post-rewrite scan found no reachable `config.env` path. No changes have been pushed.
- Development verification used Node 20.20.2 in this workspace, while the root project requires Node 22 or newer. Re-run the final checks under Node 22 on the server.

### Not live-verified

- No real Telegram bot has been configured or tested.
- No WhatsApp test account has been paired in the deployed environment.
- No OpenRouter or ElevenLabs credentials are configured here.
- No VRM model has been supplied.
- No deployed web origin/API login, live voice delivery, scheduled backup, or restore drill has been accepted.

## 3. Remaining work, in order

### A. Repository rename and GitHub push — blocked on the owner's GitHub URL/authentication

The project metadata and primary display branding are being renamed to `spectra-assistant` / `Spectra`. The GitHub connector is not available in this workspace. The target URL has been supplied and is configured as `origin`, but this workspace has no GitHub credentials. A push attempt failed before sending any data. The local branch is `main`.

Owner actions:

1. Ensure the target is an **empty private** GitHub repository named `spectra-assistant` under the correct account. Do not add a README, license, or `.gitignore` at creation; this repo already has those files and history.
2. Authenticate Git on a trusted machine using GitHub CLI or SSH. Do not send a password, personal access token, or SSH private key in chat.
3. Push the sanitized local `main` history to `https://github.com/AyeniTaiwoSPC270/spectra-assistant.git`. If this workspace remains unauthenticated, use the secure Git bundle / local push instructions supplied separately.
4. Confirm `config.env`, `session/`, `data/`, audio, and backups are absent from the remote history. If a session credential in the old history was ever yours and may still be valid, revoke it; deleting a file alone does not revoke credentials.

Branding is already changed locally: root package/display name `Spectra` and target GitHub slug `spectra-assistant`. Preserve Mellow MD upstream attribution and its license; changing the project name must not remove required attribution.

### B. Oracle VM security and SSH access — VM exists, details still need verification

Observed in the owner's console: `spectra-vm` is running in Morocco West (Casablanca), on Ubuntu 24.04 Minimal AArch64 and an A1 Flex shape selected as Always Free-eligible (1 OCPU, 6 GB). The private SSH key was downloaded. The public IPv4 and ingress-rule state have not been verified by the project team.

Before installing application code:

1. Confirm the final tenancy cost view shows the VM and boot volume within Always Free allowances. Do not upgrade to Pay As You Go or select paid resources just to bypass capacity.
2. In `spectra-vcn`'s public subnet security list, inspect SSH ingress. If TCP/22 is open to `0.0.0.0/0`, change its source to the operator's current public IP with `/32`. Do not share the private key or IP in chat. Keep other inbound application ports closed for now.
3. Confirm the instance has a public IPv4 address and that SSH uses the downloaded private key. Ubuntu login name: `ubuntu`.
4. Keep the system metadata authorization-header protection enabled. Do not expose Vite/dev ports (5173/5174) or the API directly to the internet.
5. If the IP changes, update the SSH source rule; do not permanently open SSH to the world for convenience.

### C. Install the app on Oracle — depends on GitHub push or another secure source-transfer method

1. Connect over SSH and confirm the OS/architecture (`Ubuntu 24.04`, `aarch64`) and available disk/memory.
2. Install Node.js 22 LTS, Git, build tools needed by native dependencies, and the project's dependencies. Verify `better-sqlite3` native bindings build on ARM64.
3. Clone `spectra-assistant` from the private GitHub URL. Do not copy the repository's ignored runtime folders from a development machine.
4. Run the test suite and smoke test on the VM before launching the bot.
5. Configure a supervised process (PM2/systemd according to the selected deployment method) with restart-on-failure and logs that do not contain secrets or message bodies.
6. Confirm graceful restart behavior and that WhatsApp session files persist only in the protected local `session/` directory.

### D. Telegram setup — owner action required

1. Create a Telegram bot with `@BotFather` and save `TELEGRAM_BOT_TOKEN` directly in the server's ignored `config.env`. Never paste it into chat or commit it.
2. Ensure no webhook is configured for that bot (the app uses long polling).
3. Set `SPECTRA_PRIMARY=telegram`, `SPECTRA_ENABLED=true`, and `TIMEZONE=Africa/Lagos`.
4. Leave `TELEGRAM_OWNER_ID` blank for first-run discovery. Start the bot and privately message it once; it replies with the sender's numeric ID but processes no command while the ID is unset.
5. Set that numeric value as `TELEGRAM_OWNER_ID`, restart, then verify only that same user in a private chat is processed. Group chats and other users must be ignored.
6. Test `/help`, `/status`, `/goals`, `/wins`, `/reminders`, `/events`, `/memories`, `/docs`, and `/pending`.

### E. Required WhatsApp pairing dependency for the chosen Telegram-first mode

The owner selected the existing runtime rather than a Telegram-only runner. In the current source, startup creates a Baileys WhatsApp socket and `initSpectra` requires that socket even when Telegram is the primary transport.

1. Use a spare/test WhatsApp account only; do not pair the real personal number during development/acceptance.
2. Start the bot locally or over the secure server console and scan the QR using WhatsApp → Linked devices. Never upload or share the QR or `session/` files.
3. Confirm the runtime connects and the owner self-chat is recognized. The runtime must not process group messages or other users as Spectra commands.
4. Verify Telegram remains the primary user-facing channel and that transport fallback behavior is understood; no unapproved outbound message may be emitted by fallback.

If the owner later wants Telegram to run without any WhatsApp account, that requires a separate code task: implement and test a Telegram-only entry point. It is not part of the current selected mode.

### F. OpenRouter AI configuration — optional for direct commands, required for natural-language assistant behavior

The owner currently has no OpenRouter key configured. Direct Telegram commands can work without one, but model-powered chat, action proposals, document drafting, and chat summaries require a key and task routes.

1. Obtain an OpenRouter API key from the provider and set it only in ignored `config.env` as `OPENROUTER_API_KEY`.
2. Choose model IDs and set appropriate `SPECTRA_ROUTE_CHAT`, `SPECTRA_ROUTE_ACTIONS`, `SPECTRA_ROUTE_DOCS`, and `SPECTRA_ROUTE_SUMMARIZE` routes (and check-in route only if check-ins are wanted).
3. Keep `PROVIDER_TIMEOUT_MS` and retries bounded; do not paste the key into the dashboard, source code, or chat.
4. Test a plain reply, a memory/goal action, a document request, and a summary. Confirm malformed/provider failures are safe and do not bypass permission checks.

### G. Live safety acceptance — required before calling the bot ready

Use a controlled test account/chat and record outcomes without saving secrets or message bodies in logs.

- Unknown Telegram sender and group chat: ignored.
- Owner private Telegram `/help` and `/status`: work without an OpenRouter key.
- AI request when provider route is missing: fails safely; direct commands remain available.
- Read permission absent: no chat text is captured or summarized.
- Recipient absent or ambiguous: no draft is sent; the bot asks for clarification.
- Recipient explicitly allowed for sending: draft is created, but nothing leaves until explicit approval.
- Reject, expiry, revoke, disconnected transport, or send failure: no send; failure is reported and audited as metadata.
- Approval is one-time and atomic; repeat approval cannot send the same draft twice.
- Unauthorized user cannot retrieve dashboard or generated audio.
- Text reply continues if TTS fails.
- Confirm only the test number/chat receives test messages; obtain any recipient's consent before testing outbound delivery.

### H. Optional integrations and operations

These are part of the implemented scope but require owner assets/credentials or operational choices; they do not block basic Telegram commands:

- **ElevenLabs voice:** set `TTS_PROVIDER=elevenlabs`, `ELEVENLABS_API_KEY`, and `ELEVENLABS_VOICE_ID` locally; test real generation and Telegram/WhatsApp voice-note delivery. Do not claim live voice acceptance before this.
- **VRM avatar:** owner supplies a `.vrm`, place it under the web app's served assets, configure `VITE_SPECTRA_VRM_URL`, rebuild, and verify fallback if missing. Without the asset, the text companion is expected.
- **Web dashboard:** generate `SPECTRA_WEB_PASSPHRASE_HASH` using the helper, configure exact `SPECTRA_WEB_ORIGIN`, use HTTPS/reverse proxy for a public deployment, then test login, CSRF, session expiry, docs, approvals, SSE, and authenticated audio.
- **Encrypted backups:** set a strong `SPECTRA_BACKUP_PASSPHRASE` (12+ characters, stored separately), run `node scripts/backup.js`, schedule local runs with cron/Task Scheduler, and perform a restore on a test copy. Off-site backups are intentionally deferred by the owner.

## 4. Required local configuration (never commit)

Start from `.env.example` without overwriting an existing file. Keep `config.env` private and ignored. Minimum Telegram runtime settings:

```dotenv
SPECTRA_ENABLED=true
SPECTRA_PRIMARY=telegram
TIMEZONE=Africa/Lagos
TELEGRAM_BOT_TOKEN=<set locally>
TELEGRAM_OWNER_ID=<discover privately on first run, then set>
```

For AI, add `OPENROUTER_API_KEY` and the selected `SPECTRA_ROUTE_*` model IDs. For voice, add the ElevenLabs settings. For the web dashboard, add the passphrase hash and exact origin. Do not add secrets to the spec, README, GitHub issues, or shell history.

## 5. Repo and task order

1. Branding and this specification are already committed locally; history was rewritten to remove historical `config.env`.
2. Authenticate Git outside chat, then push `main` to the configured GitHub remote (`git push -u origin main`). The previous push was blocked by missing credentials; it has not been retried.
3. Secure SSH ingress and verify cost; connect to the running Oracle VM.
4. Install Node 22, clone the repo, run tests/smoke.
5. Create Telegram bot, set local token, discover owner ID, restart.
6. Pair the spare WhatsApp test account because the selected runtime currently requires it.
7. Test direct Telegram commands; configure OpenRouter to unlock AI features and run safety acceptance.
8. Configure optional TTS, dashboard, avatar, and encrypted backup operations as desired.

## 6. Remaining decisions and blockers

- **GitHub push:** target URL and `origin` are configured; branch is `main`. Push is blocked only by missing GitHub authentication in this workspace. Authenticate outside chat, then run `git push -u origin main`. Do not retry until authentication is available.
- **OpenRouter:** no key/model routes yet; AI-powered behavior is not live.
- **Telegram:** bot not created yet; token and owner ID are missing.
- **SSH:** private key is downloaded, but port-22 restriction and successful SSH login are not confirmed.
- **WhatsApp:** spare/test account not paired; required by the chosen current runtime.
- **TTS/VRM:** credentials/model not supplied.
- **Operations:** scheduled backup, restore drill, HTTPS web deployment, and final Node 22 verification remain.

## 7. Security non-negotiables

- Never put bot/provider tokens, private SSH keys, QR codes, WhatsApp session files, database files, or backups in GitHub or chat.
- Keep SSH restricted to the operator's IP; expose no development ports publicly.
- Do not upgrade Oracle to a paid plan or select paid resources without an explicit cost decision.
- Enforce owner checks, per-chat permissions, explicit approval, recipient disambiguation, expiration, and audit logging for outbound actions.
- Keep direct command fallback safe when AI/provider services are unavailable.
- Do not state that live acceptance passed until the corresponding live test has actually run.
