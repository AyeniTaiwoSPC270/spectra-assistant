# Operations (initial notes)

## Restart

On a Linux host managed by PM2, use `yarn restart` (or `pm2 restart mellow --update-env`). For local development, stop the process and start it again with `yarn start` after editing configuration.

## Protect and back up local data

Keep `config.env`, `session/`, and `data/` out of Git. They may contain API credentials, WhatsApp credentials, messages, contacts, or bot settings. Encrypt backups before copying them off the machine, and store the backup passphrase separately. When backing up a live SQLite database, use SQLite's `.backup` command or the SQLite backup API; do not copy a live WAL database file by itself. The automated encrypted/off-server backup and restore scripts are a later deployment task and are not yet implemented.

## Rotate credentials

If a provider token or API key may have been exposed, revoke/rotate it with that provider, update the corresponding environment variable in `config.env`, then restart the bot. Never paste keys or session files into logs, source control, or chat. `SESSION_ID` credential fetching is no longer supported; WhatsApp login uses local QR pairing.

## OpenRouter configuration

Set `OPENROUTER_API_KEY` only in the server's ignored `config.env`. Leave all `SPECTRA_ROUTE_*` entries empty until the owner chooses model IDs; an empty route is expected to fail safely with a no-model-configured response. `PROVIDER_TIMEOUT_MS` bounds each provider call and `PROVIDER_MAX_RETRIES` controls retries per model before the configured fallback model is tried. Never paste the API key into chat or commit it.

## Web API authentication

The web API does not start until `SPECTRA_WEB_PASSPHRASE_HASH` is set. Generate a scrypt hash with `node scripts/hash-passphrase.js` (the helper reads the passphrase without echoing it), then place the resulting hash in the ignored `config.env`; never put the raw passphrase in the environment or source control. Set `SPECTRA_WEB_ORIGIN` to the exact frontend origin. The API defaults to loopback on `SPECTRA_WEB_PORT` and is intended to sit behind an HTTPS reverse proxy; the session cookie is HttpOnly, Secure, and SameSite=Strict. After login, clients must retain the returned CSRF token and send it in `X-Spectra-CSRF` for every state-changing request. Do not expose the API directly to the public internet without HTTPS and the configured origin.

## Web workspace data

After authentication is configured, the web app reads and writes the local Spectra database. The Docs view previews and downloads Markdown versions with `GET /api/docs/:id/versions/:v/download?format=md`; DOCX/PDF downloads are available only when a stored export exists. No PDF renderer has been selected. The Bot settings page writes only the allowlisted Mellow settings, sudo IDs, per-group command permissions, and feature values; it never displays provider secrets.

## Mellow automatic-feature safeguards

Personal-account defaults are conservative: automatic status actions remain off unless enabled in `data/status.json`; command reactions are off unless `MELLOW_REACTIONS_ENABLED=true` is set; and always-online presence is off unless `ALWAYS_ONLINE=true` is set. The authenticated Bot settings page can toggle these features and persists the choices locally. If the Web API has not been configured, use the environment flags/status file directly. `ALWAYS_ONLINE` is applied on the next socket start/reconnect; the settings screen also requests an immediate presence update when connected. Reactions are an authorized safety-default change from the previous always-react behavior.

## Telegram owner transport and failover

Create a bot with Telegram's BotFather, then place its token in the ignored `config.env` as `TELEGRAM_BOT_TOKEN`; never commit or paste the token into chat. Start the app and privately message the bot once while `TELEGRAM_OWNER_ID` is blank to receive that sender's numeric ID. Set that exact number as `TELEGRAM_OWNER_ID` and restart. Until the ID is configured, the bot will reveal an ID once but will not process any incoming message; after configuration it handles only that sender's private chat, not groups. Telegram long polling requires that no webhook be configured for the bot; remove any old webhook before enabling polling. No Telegram bot has been paired or tested live in this workspace.

`SPECTRA_PRIMARY` selects `whatsapp` (default) or `telegram` for proactive reminders/check-ins. If the selected transport is disconnected or its send fails, Spectra tries the other configured, connected transport and records a metadata-only audit event. Telegram failover requires both the bot token and `TELEGRAM_OWNER_ID`. Telegram direct commands such as `/goals`, `/reminders`, `/status`, and `/help` do not call the model. WhatsApp outgoing messages use the serialized queue with bounded retries.

## Initial WhatsApp login

Use only the spare test number and follow `docs/WHATSAPP_NOTES.md`. Do not connect the real account until Phase 1 is accepted.
