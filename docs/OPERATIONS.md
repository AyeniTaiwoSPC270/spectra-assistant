# Operations (initial notes)

## Restart

On a Linux host managed by PM2, use `yarn restart` (or `pm2 restart mellow --update-env`). For local development, stop the process and start it again with `yarn start` after editing configuration.

## WhatsApp stream drops

Baileys 7.0.0-rc14 does not acknowledge WhatsApp's top-level `<status>` stanzas, so the server closes the stream about 50 minutes after connecting with `Stream Errored (ack)` and holds back inbound messages behind the unacked stanza. The upstream fix (WhiskeySockets/Baileys#2883) is carried locally as `patches/@whiskeysockets+baileys+7.0.0-rc14.patch`, applied by `postinstall` through `setup.js`. After any dependency install, run `npx patch-package` and confirm `node --test tests/baileysStatusAck.test.js` still passes; remove the patch once a released Baileys version contains the fix.

## Protect and back up local data

Keep `config.env`, `session/`, and `data/` out of Git. They may contain API credentials, WhatsApp credentials, messages, contacts, or bot settings. Set `SPECTRA_BACKUP_PASSPHRASE` to a separate, strong passphrase of at least 12 characters and store it away from the backup disk. Run `node scripts/backup.js` from the repository root to create an AES-GCM encrypted `.spb` archive in `data/backups/`. The script snapshots SQLite through its backup API, then includes the WhatsApp `session/`, `data/docs/`, and Mellow permission files. It does not copy backups off-server; choose and configure a remote destination before relying on this as disaster recovery. Run the script daily using Windows Task Scheduler or Linux cron, and retain multiple dated archives.

To restore, stop the bot first and make a copy of the current data. Set the same `SPECTRA_BACKUP_PASSPHRASE`, then run `node scripts/restore.js <full-path-to-backup.spb> --yes` from the repository root. Restore replaces the database, session, documents, and Mellow permission files; the explicit `--yes` flag is required. Restart the bot and verify the restored state before resuming normal operation.

## Rotate credentials

If a provider token or API key may have been exposed, revoke/rotate it with that provider, update the corresponding environment variable in `config.env`, then restart the bot. Never paste keys or session files into logs, source control, or chat. `SESSION_ID` credential fetching is no longer supported; WhatsApp login uses local QR pairing.

## OpenRouter configuration

## Goal runs, autonomy and the tool router

Goal runs are opt-in per request: nothing starts one until the owner asks (`/goal`, the
`start_goal` tool, or the Missions page). Limits are in `config.env`
(`SPECTRA_RUN_MAX_*`, `SPECTRA_DAILY_RUN_SPEND_USD`, `SPECTRA_RUN_CONCURRENCY`) and are
stored on each run at creation. A run that reaches a limit is **paused**, not failed, and
keeps its original deadline. `SPECTRA_AUTONOMY_KILL=1` stops new runs and pauses a
starting one; `/stop` cancels every open run from chat. Remove the env flag and restart
to re-enable.

Every run has an autonomy level: `observe` (read only), `draft` (may prepare files and
drafts but not send), `act_with_approval` (default; side effects wait as pending actions)
and `pre_approved` (only classes the owner grants, capped and expiring, first use always
shown). Payment, shell commands, force-push and logged-in browser actions are never
auto-approved. Approve a pending goal action with `/approve run <id>` or on the Missions
page; `/reject run <id>` refuses it and leaves the run paused. Angles: `/grants <run-id>`.
The optional critic on `SPECTRA_ROUTE_CRITIC` can add friction but never permission; a
critic failure means ask first.

The tool router is opt-in and fail-open: with `SPECTRA_ROUTE_ROUTER` blank (and no
dashboard route) no routing call is made at all. Once a route exists, any failure keeps
the full tool list; `SPECTRA_ROUTER=off` disables it outright.
`SPECTRA_MODEL_PRICES` is only used when OpenRouter does not report a real per-call
cost; an unpriced model makes a run's spend a lower bound, not zero. See
`docs/AUTONOMY.md` for the state machine, approvals and the eval scripts.

Routines are proposed in chat and stay `pending` until `/approve routine <id>`; a weekly
routine fires inside `SPECTRA_ROUTINE_CATCHUP_MIN` (default 180). Watchers are added by
the owner and only report changes; they never act.

## Freshness and current facts

An owner turn gets a search only when the regex gate fires or the optional cheap model
second pass decides it could be out of date. `SPECTRA_FRESHNESS=off` disables both, the
search and page reads. The second pass is off unless `SPECTRA_ROUTE_FRESHNESS` (or the
router route, as its fallback) is configured; it is capped at
`SPECTRA_FRESHNESS_TIMEOUT_MS` (default 3000). The whole pre-answer check is bounded by
`SPECTRA_FRESHNESS_MS` (default 6000).

| Variable | Default | Effect |
|---|---|---|
| `BRAVE_API_KEY` | empty | No key, no search; she must say she could not check. |
| `SPECTRA_FRESH_MAX_AGE_DAYS` | `365` | General dated-result horizon. |
| `SPECTRA_FRESH_PRICE_MAX_AGE_DAYS` | `7` | Price/rate horizon. |
| `SPECTRA_FRESH_NEWS_MAX_AGE_DAYS` | `30` | News horizon. |
| `SPECTRA_FRESH_PAGE_CHARS` | `2000` | Text kept from each fallback page (max two pages). |
| `SPECTRA_FRESH_GROUND_CHARS` | `8000` | Total grounded text per turn. |
| `SPECTRA_FRESH_TOOL_ROUNDS` | `5` | Tool rounds for a grounded freshness turn; ordinary chat stays at 3. |
| `SPECTRA_ROUTE_VERIFY` | empty | Optional verifier route; empty disables the extra call. |
| `SPECTRA_VERIFY` | empty | `off` disables the verifier even if a route exists. |
| `SPECTRA_VERIFY_MAX_TOKENS` | `300` | Hard output cap for the single verifier call. |
| `SPECTRA_MEMORY_VOLATILE_DAYS` | `90` | Age after which a `volatile` memory is marked stale and forces a check. |

Dated results are preferred, old ones are dropped or labelled, and thin/conflicting
snippets read at most two pages through the existing SSRF-checked `fetch_url` path. All
retrieved text stays inside `<untrusted>`. `node scripts/eval-freshness.js --live` is the
manual live measurement; it needs Brave and a model route, uses a temporary database, and
strips every non-web tool. `docs/FRESHNESS.md` has the full path and the measured offline
diagnosis.

## Proactivity and quiet hours

`SPECTRA_PROACTIVE_MAX_PER_DAY` (default 5) caps unprompted messages across check-ins,
watchers, follow-through and run reports. `SPECTRA_QUIET_START`/`SPECTRA_QUIET_END`
(default 22:00–07:00, `Africa/Lagos` unless `TIMEZONE` says otherwise) hold ordinary
messages in `proactive_outbox`; approvals and failed-run notices are urgent and still
deliver. `SPECTRA_QUIET=off` disables the window. The morning brief
(`SPECTRA_MORNING_BRIEF=07:30`) and inbox triage (`SPECTRA_INBOX_TRIAGE=08:00`) stay off
until given a time. Inbox triage is read-only and never sends. `SPECTRA_SELF_REVIEW=off`
disables the periodic look-back. The daily router cost and fallback counts are on the
Missions page.

Reranking is off unless `SPECTRA_RERANK_URL`/`SPECTRA_RERANK_KEY` or
`SPECTRA_ROUTE_RERANK` is set. It needs at least 15 candidates, is time-boxed, and any
failure returns the hybrid order. Measure it with `node scripts/eval-retrieval.js`
before enabling it. Router accuracy is measured with `node scripts/eval-router.js
<model-id>`.

Set `OPENROUTER_API_KEY` only in the server's ignored `config.env`. Leave all `SPECTRA_ROUTE_*` entries empty until the owner chooses model IDs; an empty route is expected to fail safely with a no-model-configured response. `PROVIDER_TIMEOUT_MS` bounds each provider call and `PROVIDER_MAX_RETRIES` controls retries per model before the configured fallback model is tried. Never paste the API key into chat or commit it.

## Chat turn limits after the 23–27 November incidents

`SPECTRA_REPLY_WATCHDOG_MS` (default 90000) is how long a chat turn may run before it is
closed with an honest "this is taking longer than it should" reply; a late answer is then
dropped rather than arriving after the apology. `SPECTRA_GROUP_POSTS_PER_TURN` (default 2)
caps how many messages she may post into one group turn, and the same text twice in a turn
is refused with `GROUP_POST_LIMIT`. `SPECTRA_RUN_NOTICE_RETRY_MS` (default 1500) is the
single wait before a failed goal-run notice is retried; a second failure writes
`run_notice_failed` to the audit log instead of disappearing.

Provider retries are narrower than before: a model that answers with nothing is asked
once more with a nudge, while a 429, a 5xx or a timeout hands the turn to the next
configured model instead of retrying the same one. Cooldowns are zero for an empty or
too-long answer, `Retry-After` for a 429 (clamped to 5–120s), and `PROVIDER_COOLDOWN_MS`
otherwise. `PROVIDER_MAX_RETRIES` no longer means a same-model retry for a failing model.

Stop and resume are deterministic and need no model call: "stop", "stop it", "stop now",
"that's enough", "halt" and "stop that" (and their pidgin forms) halt reply,
voice and group posting; in a group they mute the conversation; `/stop` on Telegram still
cancels every open run. "carry on", "continue", "keep going", "you can talk now" and
"you can post now" resume only when something was actually stopped or muted. Ordinary
speech ("stop by later", "stop the music", a trailing question) is not a stop.

Runtime errors are reported in the audit log, never thrown into a chat turn:
`reply_send_failed`, `fabricated_source_removed`, `run_notice_failed`, and the Telegram
poll codes `TELEGRAM_POLL_FAILED` (first failure, a changed cause, then every tenth
attempt) and `TELEGRAM_POLL_RECOVERED` (once, with the failure count).

## Memory and context

Memory upkeep runs in the background and never blocks or fails a reply.

- **Automatic facts.** After an owner turn the last unwritten owner messages are read on the `summarize` route. It runs every `SPECTRA_MEMORY_EXTRACT_EVERY` messages (default 6) or after `SPECTRA_MEMORY_EXTRACT_IDLE_MIN` minutes without one (default 10), saving at most `SPECTRA_MEMORY_EXTRACT_MAX` facts (default 8). Quoted, forwarded and fetched text is stripped first, and obvious credentials and identity numbers are refused. Saved rows carry `source = 'auto'`; delete them with `DELETE FROM memories WHERE source = 'auto'` or `/forget <id>` one at a time.
- **Rolling summary.** Once more than `SPECTRA_SUMMARY_THRESHOLD` turns (default 40) sit beyond the summary boundary, the oldest `SPECTRA_SUMMARY_BATCH` (default 40) are folded into one summary capped at `SPECTRA_SUMMARY_MAX_WORDS` (default 400). It is injected as her own earlier notes, never as an instruction.
- **Profile.** Up to 600 characters of always-on facts, edited with `/profile`, `/profile set <fact>`, `/profile clear`, or the `update_profile` tool.
- **Embeddings.** Optional. Set `SPECTRA_EMBED_MODEL` (for example `openai/text-embedding-3-small`) plus `SPECTRA_EMBED_API_KEY`, or let the key fall back to `OPENROUTER_API_KEY`. `SPECTRA_EMBED_BASE_URL` falls back to `OPENROUTER_BASE_URL`. With no model the bot stays keyword-only, silently. Existing memories can be backfilled with `node scripts/embed-memories.js`, which is batched (`SPECTRA_EMBED_BATCH`, default 32), rate-limited (`SPECTRA_EMBED_DELAY_MS`, default 250) and resumable. A changed model is detected as stale and re-embedded; vectors from different models are never compared.
- **Nightly consolidation.** Runs once a day after `SPECTRA_MEMORY_CONSOLIDATE_AT` (default `04:00`, server timezone) unless `SPECTRA_MEMORY_CONSOLIDATE=off`. It merges near-duplicate memories, deletes memories past `expires_at`, and writes a `memory_digest` audit row with counts and ids only. Contradicting facts are logged as `memory_contradiction` for the owner to settle; neither side is overwritten.

Memory contents are never written to logs or audit rows; only counts, ids and reasons are.

## Web API authentication

The web API starts only when `SPECTRA_WEB_PASSPHRASE_HASH` is set, or when `SPECTRA_WEB_NO_AUTH=true` opts into local mode. Generate a scrypt hash with `node scripts/hash-passphrase.js` (the helper reads the passphrase without echoing it), then place the resulting hash in the ignored `config.env`; never put the raw passphrase in the environment or source control. Set `SPECTRA_WEB_ORIGIN` to the exact frontend origin. The API defaults to loopback on `SPECTRA_WEB_PORT` and is intended to sit behind an HTTPS reverse proxy; the session cookie is HttpOnly, Secure, and SameSite=Strict. After login, clients must retain the returned CSRF token and send it in `X-Spectra-CSRF` for every state-changing request. Do not expose the API directly to the public internet without HTTPS and the configured origin.

### Local mode (no sign-in)

For a dashboard used only by its owner on his own machine, set `SPECTRA_WEB_NO_AUTH=true`. The
API then issues a fixed local session instead of asking for a passphrase: `/api/me` returns a
CSRF token and `authDisabled: true`, writes still require `X-Spectra-CSRF`, and cross-origin
requests are still refused unless they match `SPECTRA_WEB_ORIGIN`. Sign-out is hidden in the UI
because there is nothing to end.

This mode is an explicit opt-in and is never inferred from a missing passphrase, because
everything behind `/api` is private and approving a draft can send a real message. Keep the API
bound to loopback: when it starts on any other host the process prints a warning that everyone
who can reach the port has owner access. Do not combine it with a public reverse proxy.

### Serving the dashboard

The API process also serves `web/dist` when that build exists, with a client-route fallback so
a refresh on `/brain` is not a 404. Hashed files under `/assets/` are cached immutably; HTML and
API responses stay `no-store`. Live updates use server-sent events on `/api/events`, so any
reverse proxy in front of it must not buffer that response (see the Caddy configuration below).

## Web workspace data

After authentication is configured, the web app reads and writes the local Spectra database. The Docs view previews and downloads versioned Markdown, DOCX, and PDF exports, and can be
renamed or deleted from the list. Companion conversations can be searched, filtered by transport,
and paged backwards; the audit log can be filtered by event or actor. A dashboard check-in writes
to the mood log with source `owner_message`. Audio files are served only through authenticated `/api/audio/:filename` routes. The Bot settings page writes only the allowlisted Mellow settings, sudo IDs, per-group command permissions, and feature values; it never displays provider secrets.

## Mellow automatic-feature safeguards

Personal-account defaults are conservative: automatic status actions remain off unless enabled in `data/status.json`; command reactions are off unless `MELLOW_REACTIONS_ENABLED=true` is set; and always-online presence is off unless `ALWAYS_ONLINE=true` is set. The authenticated Bot settings page can toggle these features and persists the choices locally. If the Web API has not been configured, use the environment flags/status file directly. `ALWAYS_ONLINE` is applied on the next socket start/reconnect; the settings screen also requests an immediate presence update when connected. `ACTIVE_PRESENCE` (online only while she handles a message, away after 90s quiet) and `READ_RECEIPTS` (mark answered messages read, giving the sender blue ticks; private strangers get none) are both off by default and take effect on the next message she handles; always-online overrides active presence, and WhatsApp's own read-receipt privacy setting can suppress the ticks. Reactions are an authorized safety-default change from the previous always-react behavior.

## Telegram owner transport and failover

Create a bot with Telegram's BotFather, then place its token in the ignored `config.env` as `TELEGRAM_BOT_TOKEN`; never commit or paste the token into chat. Start the app and privately message the bot once while `TELEGRAM_OWNER_ID` is blank to receive that sender's numeric ID. Set that exact number as `TELEGRAM_OWNER_ID` and restart. Until the ID is configured, the bot will reveal an ID once but will not process any incoming message; after configuration it handles only that sender's private chat, not groups. Telegram long polling requires that no webhook be configured for the bot; remove any old webhook before enabling polling. No Telegram bot has been paired or tested live in this workspace.

`SPECTRA_PRIMARY` selects `whatsapp` (default) or `telegram` for proactive reminders/check-ins. If the selected transport is disconnected or its send fails, Spectra tries the other configured, connected transport and records a metadata-only audit event. Telegram failover requires both the bot token and `TELEGRAM_OWNER_ID`. Telegram direct commands such as `/goals`, `/reminders`, `/status`, and `/help` do not call the model. WhatsApp outgoing messages use the serialized queue with bounded retries.

## Initial WhatsApp login

Use only the spare test number and follow `docs/WHATSAPP_NOTES.md`. Do not connect the real account until Phase 1 is accepted.

## Voice and 3D companion

To enable the ElevenLabs adapter, set `TTS_PROVIDER=elevenlabs`, `ELEVENLABS_API_KEY`, and `ELEVENLABS_VOICE_ID` in the ignored server `config.env`. Optionally set `ELEVENLABS_MODEL_ID`; the adapter leaves it unset when blank so the provider's account default applies. `ELEVENLABS_OUTPUT_FORMAT` must be an MP3 format, and `SPECTRA_TTS_TIMEOUT_MS` bounds generation (default 8 seconds). Audio is written with owner-only file permissions under ignored `data/audio/` and served to authenticated web sessions only. TTS failures are metadata-audited; text replies continue without audio.

The Companion screen defaults to a text-only avatar placeholder. After placing an owner-supplied `.vrm` file where the web server can serve it, set `VITE_SPECTRA_VRM_URL` to its same-origin path and rebuild the frontend. The VRM is not included in this repository. Emotion labels are fixed in `lib/spectra/emotion.js`; the approved labels are neutral, happy, sad, angry, surprised, and thinking.

## Server deployment runbook (Oracle Cloud VM, Ubuntu)

Target: always-on host with persistent disk. This runbook assumes Ubuntu 24.04 on a
free-tier ARM (AArch64) VM, Node.js 22, PM2, and Caddy for HTTPS. Nothing here needs
secrets in chat; every secret goes straight into the ignored `config.env` on the server.

### 1. Prepare the VM

1. In the VCN security list, restrict SSH (TCP/22) to your current public IP (`/32`).
   Keep every other inbound port closed except 80/443 once the reverse proxy is in place.
2. Connect: `ssh -i <key-file> ubuntu@<public-ip>` (never share the key).
3. Install the system packages the project needs:

```bash
sudo apt update
sudo apt install -y git curl build-essential python3 sqlite3 caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v        # must report v22.x
corepack enable
```

`build-essential`/`python3` are needed because `better-sqlite3` may compile from source
on ARM64. Run `yarn install` once and confirm it reports success; if it fails on
`better-sqlite3`, re-run compilation with `npm rebuild better-sqlite3`.

### 2. Get the code

```bash
sudo mkdir -p /opt/spectra && sudo chown "$USER" /opt/spectra
git clone https://github.com/AyeniTaiwoSPC270/spectra-assistant.git /opt/spectra
cd /opt/spectra
yarn install --frozen-lockfile
```

Do not copy `config.env`, `session/`, `data/`, `bin/`, or `node_modules` from a
development machine. `yarn install` runs `setup.js`, which applies the tracked patches
and downloads the `yt-dlp` binary into `bin/`.

### 3. Configure

```bash
cp .env.example config.env   # never overwrite an existing config.env
chmod 600 config.env
```

Telegram-only deployment (no WhatsApp account needed):

```dotenv
SPECTRA_ENABLED=true
SPECTRA_PRIMARY=telegram
WHATSAPP_ENABLED=false
TIMEZONE=Africa/Lagos
TELEGRAM_BOT_TOKEN=<paste locally>
TELEGRAM_OWNER_ID=<blank for the first run>
```

Add `OPENROUTER_API_KEY` and the `SPECTRA_ROUTE_*` model IDs later to enable AI replies;
direct commands work without them. On a single-owner machine you can skip the passphrase with
`SPECTRA_WEB_NO_AUTH=true` (see "Web API authentication" below). Leave `SPECTRA_WEB_PASSPHRASE_HASH` empty until you
intend to expose the dashboard.

### 4. Verify before starting

```bash
node --test                 # expected: all tests pass (one symlink test skips on Windows only)
node scripts/smoke.js       # expected: "Smoke test passed: loaded 72 plugins..."
```

### 5. Run under PM2

```bash
pm2 start index.js --name spectra --time
pm2 logs spectra --lines 50        # confirm "Telegram only" and no repeated crashes
pm2 save
pm2 startup                        # run the printed command once, then repeat `pm2 save`
```

**The unit `pm2 startup` writes does not work on PM2 v7.** It is generated as
`Type=forking` with `PIDFile=/home/ubuntu/.pm2/pm2.pid`, but PM2 v7 no longer
writes that file, so `systemctl start pm2-ubuntu` fails with
`Can't open PID file ... Failed with result 'protocol'` and the service is dead
after every reboot even though it reports `enabled`. The unit on the VM is
corrected to a `oneshot` that stays active and drops `PIDFile`:

```ini
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/lib/node_modules/pm2/bin/pm2 resurrect
ExecStop=/usr/lib/node_modules/pm2/bin/pm2 kill
```

If a future `pm2 startup` run overwrites it, restore that shape, then
`sudo systemctl daemon-reload`. Verify boot recovery without rebooting:

```bash
pm2 kill                                   # cold: no daemon, no spectra
sudo systemctl restart pm2-ubuntu
systemctl is-active pm2-ubuntu             # active
pm2 list                                   # spectra online, fresh PID
```

Restart after configuration changes with `pm2 restart spectra --update-env`.
Logrotate is handled by PM2; keep logs free of secrets by never logging message bodies
(Spectra already does this).

### 6. Telegram first run

1. Message the bot privately; it replies once with your numeric ID and processes nothing.
2. Put that number in `config.env` as `TELEGRAM_OWNER_ID`, then
   `pm2 restart spectra --update-env`.
3. Confirm `/status` and `/help` answer, and that another account or a group gets no reply.

### 7. Optional WhatsApp channel

Only if you later want WhatsApp: set `WHATSAPP_ENABLED=true` (default) and
`SPECTRA_PRIMARY=whatsapp`, restart, then scan the terminal QR with a spare test account
(WhatsApp → Linked devices). Never use the real personal number for testing, and never
share the QR or `session/`. Pairing can also be started from the dashboard's Bot page: `Start QR
pairing` shows the live QR at `/api/whatsapp/qr.png` (authenticated, `no-store`, two-minute max
age), and `Pair with a code` asks only for the international number, digits included. Neither
route prints or stores credentials beyond the session directory, and `Unlink` archives the dead
session instead of leaving the process in a half-connected state. With the web API enabled the
bot now starts without a session, so first-time pairing does not require a terminal.

### 8. HTTPS dashboard

1. Generate the passphrase hash: `node scripts/hash-passphrase.js`, then put the output
   in `config.env` as `SPECTRA_WEB_PASSPHRASE_HASH`.
2. Set `SPECTRA_WEB_ORIGIN=https://spectra.example.com` and keep `SPECTRA_WEB_PORT=3000`
   loopback-only.
3. Build the frontend: `cd web && npm ci && npm run build && cd ..`. Set `VITE_TIMEZONE` at
   build time if the browser's zone should not decide how dates are shown and edited, and set
   `VITE_DEMO_MODE=true` only when you want the read-only preview data instead of the local API
   (development defaults to the real API).
4. Point a DNS record at the VM and write `/etc/caddy/Caddyfile`:

```
spectra.example.com {
  root * /opt/spectra/web/dist
  handle /api/* {
    reverse_proxy 127.0.0.1:3000 {
      # Live updates are server-sent events; buffering would stall them.
      flush_interval -1
    }
  }
  handle {
    try_files {path} /index.html
    file_server
  }
}
```

5. `sudo systemctl reload caddy`. Open the site, log in, and confirm unauthenticated
   `/api/status` returns 401 and state-changing calls require `X-Spectra-CSRF`.
6. Open inbound TCP/80 and TCP/443 only; keep 3000 and 5173 closed.

### 9. Backups

```bash
# /etc/cron.d/spectra-backup — daily at 02:15, passphrase supplied by the unit env
15 2 * * * ubuntu cd /opt/spectra && SPECTRA_BACKUP_PASSPHRASE='<passphrase>' node scripts/backup.js >> data/backups/cron.log 2>&1
```

Store the passphrase separately from the VM, copy the resulting `.spb` files off-server,
and rehearse `node scripts/restore.js <file> --yes` on a scratch copy before relying on it.

### 10. Update procedure

```bash
cd /opt/spectra
git pull --ff-only
yarn install --frozen-lockfile
node --test
pm2 restart spectra --update-env
```

If a deploy misbehaves, `git log --oneline`, `git reset --hard <previous-commit>`,
reinstall, and restart; the database and `data/` are untouched by code rollbacks.

### 11. Pairing WhatsApp

WhatsApp is off unless `WHATSAPP_ENABLED` is not `false` **and** `session/creds.json`
exists. Two deliberate steps:

```bash
cd ~/spectra-assistant
node scripts/whatsapp-pair.js          # prints a QR; scan it with the second number
```

- Scan within three minutes (override with `WHATSAPP_PAIR_TIMEOUT_MS`); otherwise the
  script exits 1 having linked nothing.
- On success it prints the linked `JID`/`LID`, saves `session/`, and exits 0. It never
  touches the Spectra database, never sends a message, and never prints credentials.
- It refuses to run if a session already exists. To re-link on purpose: unlink the
  device in WhatsApp, delete `session/`, run it again.
- `qrcode-terminal` is in `package.json`; if the host has not installed it yet, run
  `npm install --ignore-scripts` before pairing.

Then back up the session once, off-repo:

```bash
tar -czf ~/spectra-session-$(date +%Y%m%d).tgz session && chmod 600 ~/spectra-session-*.tgz
```

and set `WHATSAPP_ENABLED=true`, `pm2 restart spectra --update-env`. With the flag on
and no session, the bot now exits 1 with the exact command to run instead of starting
in a half-working state.

Keep the second number non-critical: no bank, OTP, family contact or primary login
depends on it, and Baileys is an unofficial client.

If the terminal cannot be watched from the phone, pair with a code instead:

```bash
node scripts/whatsapp-pair.js --code 2348012345678   # international form, digits only
```

Enter the eight-character code under WhatsApp → Linked devices → Link with phone
number. The code expires within a few minutes; rerun the command if it lapses.

## Shell user (confining run_command and git)

Approval is a question, not a fence. Once you approve a command it runs as whoever runs the bot, and that user can read `config.env`, the WhatsApp session and `data/spectra.db`. To confine her commands to the workspace, give them their own Linux user:

```sh
# 1. A user with no login and no access to the bot's files
sudo useradd --system --create-home --shell /usr/sbin/nologin spectra-shell
# 2. The workspace belongs to that user; the bot's own files do not
sudo mkdir -p /home/ubuntu/work && sudo chown -R spectra-shell: /home/ubuntu/work
chmod 600 /path/to/spectra/config.env
chmod -R go-rwx /path/to/spectra/session /path/to/spectra/data
# 3. The bot's user may start bash as spectra-shell, and keep only the env names it passes
echo 'ubuntu ALL=(spectra-shell) NOPASSWD:SETENV: /bin/bash' | sudo tee /etc/sudoers.d/spectra-shell
sudo chmod 440 /etc/sudoers.d/spectra-shell
```

Then set `SPECTRA_SHELL_USER=spectra-shell` and `SPECTRA_WORKSPACE=/home/ubuntu/work` in `config.env` and restart.

Check it: ask her to "run whoami" (it asks first; approve it). The answer should be `spectra-shell`. Then try "run cat /path/to/spectra/config.env" and approve it: the answer should be "Permission denied". If commands fail with "a password is required", the sudoers line is missing or names the wrong user.

`npm test` and `npm run …` run without asking, and they execute a repository's own scripts. With the shell user in place, a cloned repository's scripts can only reach the workspace.
