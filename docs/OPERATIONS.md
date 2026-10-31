# Operations (initial notes)

## Restart

On a Linux host managed by PM2, use `yarn restart` (or `pm2 restart mellow --update-env`). For local development, stop the process and start it again with `yarn start` after editing configuration.

## Protect and back up local data

Keep `config.env`, `session/`, and `data/` out of Git. They may contain API credentials, WhatsApp credentials, messages, contacts, or bot settings. Encrypt backups before copying them off the machine, and store the backup passphrase separately. When backing up a live SQLite database, use SQLite's `.backup` command or the SQLite backup API; do not copy a live WAL database file by itself. The automated encrypted/off-server backup and restore scripts are a later deployment task and are not yet implemented.

## Rotate credentials

If a provider token or API key may have been exposed, revoke/rotate it with that provider, update the corresponding environment variable in `config.env`, then restart the bot. Never paste keys or session files into logs, source control, or chat. `SESSION_ID` credential fetching is no longer supported; WhatsApp login uses local QR pairing.

## Initial WhatsApp login

Use only the spare test number and follow `docs/WHATSAPP_NOTES.md`. Do not connect the real account until Phase 1 is accepted.
