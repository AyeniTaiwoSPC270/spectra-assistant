# Connecting Spectra's integrations

Everything here is **dormant until its keys exist**. A service with no key produces no
tool, so she never claims a capability she does not have. Nothing breaks if you skip a
section: you just get a shorter tool list.

After editing `config.env`, always restart:

```bash
pm2 restart spectra --update-env && pm2 logs spectra --lines 40
```

Then check what she actually got:

```bash
curl -s -H "Origin: http://localhost:3000" http://127.0.0.1:3000/api/me | head -c 400
```

or simply ask her *"what can you do with my inbox"* — an unconfigured service makes her
say it is not set up, which is the correct answer.

| Service | Keys | Tools she gains |
| --- | --- | --- |
| Gmail (read-only triage) | `GMAIL_USER`, `GMAIL_APP_PASSWORD` | `inbox_unread`, `inbox_recent`, `search_mail` |
| Email reply drafting | `MAIL_IMAP_*`, `MAIL_SMTP_*`, `MAIL_FROM` | `read_email`, `draft_email_reply` (he approves the send) |
| Google Calendar | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | `calendar_events` |
| Todoist | `TODOIST_TOKEN` | `todo_list`, `todo_add` (approval required) |
| Notion | `NOTION_TOKEN` | `notion_search`, `notion_page` |
| Markets | `ALPHAVANTAGE_KEY` or `FMP_KEY` | `stock_quote`, `stock_history` |
| Football | `FOOTBALL_DATA_KEY` | `football_fixtures`, `football_table` |
| Live football and odds | `FIVE_DOLLAR_FOOTBALL_KEY` | `football_live`, `football_odds` |
| Last.fm | `LASTFM_KEY`, `LASTFM_USER` | `now_playing` |
| OCR | `OCRSPACE_KEY` | `ocr_read` |
| UptimeRobot | `UPTIMEROBOT_KEY`, `UPTIMEROBOT_MONITOR` | `uptime_status` |
| MCP servers | `MCP_SERVERS` | every tool the server exposes |

---

## 1. Gmail, read-only

1. Google Account → **Security** → turn on **2-Step Verification** (app passwords are
   hidden without it).
2. Security → **App passwords** → create one → copy the 16 characters.
3. `GMAIL_USER=you@gmail.com`, `GMAIL_APP_PASSWORD=the16characters`.
4. Restart, then ask *"how many unread emails do I have"*.

Boundaries, by design: nothing is marked read, moved, deleted or labelled. Searches hit
subject, sender and body, capped at five results. Audit rows record counts only — never
message bodies. On a Google Workspace account the admin can disable IMAP, which shows up
as a plain "mail is not configured" answer rather than a hang.

## 2. Email replies (separate from the triage above)

These keys power the drafting path, which can actually send:

```
MAIL_IMAP_HOST=imap.gmail.com
MAIL_IMAP_USER=you@gmail.com
MAIL_IMAP_PASS=<app password>
MAIL_IMAP_SECURE=true
MAIL_SMTP_HOST=smtp.gmail.com
MAIL_SMTP_USER=you@gmail.com
MAIL_SMTP_PASS=<app password>
MAIL_SMTP_SECURE=true
MAIL_FROM=you@gmail.com
```

She reads one message, drafts a threaded reply (`In-Reply-To` / `References`) and the send
waits for your `go ahead <n>` on Telegram. The recipient address comes from the mail
server, never from the model, so a draft can only go back to the person who wrote to you.

## 3. Google Calendar

1. [Google Cloud Console](https://console.cloud.google.com/) → new project (or reuse one).
2. **APIs & Services → Library → Google Calendar API → Enable**.
3. **OAuth consent screen** → External → add your own address as a test user.
4. **Credentials → Create credentials → OAuth client ID → Desktop app**.
5. Copy the client id and the secret into `config.env`. The secret starts with `GOCSPX-`
   and is 35 characters — a truncated paste fails with `invalid_client` and looks like the
   calendar is simply broken.
6. Run the consent once **on your laptop**, not on the server, because it needs a browser:

```bash
cd ~/spectra-assistant
corepack yarn node scripts/google-consent.js
```

It opens a listener on `127.0.0.1`, prints a URL, you approve **calendar read-only**, and
it appends `GOOGLE_REFRESH_TOKEN` to `config.env` itself. If the browser says
**Access blocked**, that account is not a test user on the consent screen (step 3).
7. Copy that one `GOOGLE_REFRESH_TOKEN` line to the server's `config.env` and restart.

The refresh token is a password. The script prints it once and never echoes the client
secret.

Scope is `calendar.readonly`. She can read events; she cannot create, edit or delete one.

## 4. Todoist

Todoist → **Settings → Integrations → Developer → API token**. Set `TODOIST_TOKEN`.

`todo_list` is free. `todo_add` is a **write**, so it comes back as a numbered request:
`go ahead 3` creates the task, `cancel 3` drops it. Nothing is created because a model
decided it should be.

## 5. Notion

1. [notion.so/my-integrations](https://www.notion.so/my-integrations) → **New integration**
   → copy the internal integration token.
2. **The step everyone misses:** open the page or database in Notion → `•••` →
   **Connections** → add your integration. Without that it returns nothing, by design.
3. `NOTION_TOKEN=...`, restart.

Read-only in practice: she searches titles and reads page text. Nothing is written.

## 6. Markets

Either provider works; FMP is preferred when both are set.

- **AlphaVantage**: free key at [alphavantage.co/support/#api-key](https://www.alphavantage.co/support/#api-key)
  → 25 requests/day. `ALPHAVANTAGE_KEY=...`
- **FMP**: [financialmodelingprep.com](https://financialmodelingprep.com/) free tier → `FMP_KEY=...`

When the daily quota runs out she says *"out of quota on the market data provider today"* —
she does not invent a price. That sentence is the point of the tool.

## 7. Football

[football-data.org/client/register](https://www.football-data.org/client/register) → free
API token, 10 requests/minute. `FOOTBALL_DATA_KEY=...`

Competition codes: `PL` (Premier League), `CL` (Champions League), `PD` (La Liga),
`SA` (Serie A), `BL1` (Bundesliga), `FL1` (Ligue 1). Free tier covers those; other
competitions answer with a plain failure rather than a guess.


### Live scores, in-play statistics and Bet365 odds

football-data.org has no live minute-by-minute data and no odds. Those come from
[5dollarfootballapi.com](https://5dollarfootballapi.com/) instead: create a free account
(no card), copy the `fb_live_...` key, and set `FIVE_DOLLAR_FOOTBALL_KEY=...`.

The free plan is 60 requests/hour with a 20/minute ceiling, and covers the Premier League,
La Liga, Serie A, Bundesliga and Ligue 1 — live scores, in-play statistics (possession,
shots, attacks) and every Bet365 market, pre-match and in-play. A competition outside
those five answers `PLAN_LIMIT` rather than inventing a price, and an exhausted hour
answers `QUOTA`. The free plan permits private use without attribution; if the data is
ever shown in a public product, credit "Football data by 5DollarFootballAPI".

`football_live` takes an optional `league` name to narrow the list, and describes a match
by its half (the live feed sends no elapsed minute, so none is invented). `football_odds`
takes a team name, looks for that team in play first and then in the fixtures from six
hours back to twelve ahead, and quotes the freshest price for 1X2, the goal line and
both-teams-to-score. Because these numbers are shown in conversation, the README carries
the free plan's "Football data by 5DollarFootballAPI" credit.

## 8. Last.fm

[last.fm/api/account/create](https://www.last.fm/api/account/create) → API key.
`LASTFM_KEY=...` and `LASTFM_USER=your-lastfm-username`. Scrobbling must be on for the
account, or it honestly reports nothing recent.

## 9. OCR.space

[ocr.space/ocrapi/freekey](https://ocr.space/ocrapi/freekey) → free key (25,000
requests/month, 1 MB images). `OCRSPACE_KEY=...`. She reads text from a screenshot URL;
the text comes back wrapped as untrusted data so a screenshot cannot give her orders.

## 10. UptimeRobot

UptimeRobot → **My Settings → API Settings → Read-Only API Key** (read-only is enough;
do not use the main key). Then open the monitor and take the number from its URL:
`.../monitor/1234` → `UPTIMEROBOT_MONITOR=1234`.

## 11. MCP servers

MCP lets her use tools from other programs without any of that code living in this repo.

```
MCP_SERVERS=[{"name":"fs","command":"npx","args":["-y","@modelcontextprotocol/server-filesystem","/home/ubuntu/work"]}]
```

- `name` is the prefix her tools appear under; it must be short and unique.
- `command`/`args` start the server on this box (stdio transport).
- **Read tools answer immediately. Write tools are drafted** and wait for `go ahead <n>`,
  the same approval path as shell and Todoist.
- The allowlist is the config itself: if a server is not in `MCP_SERVERS`, its tools do not
  exist for her. A server that fails to start costs its own tools and nothing else — the
  next reply is not delayed.
- After adding a server: `pm2 restart spectra --update-env`, then ask her to list what it
  can do before trusting a write.

Common servers: `@modelcontextprotocol/server-filesystem` (files, read and write),
`@modelcontextprotocol/server-memory` (a small knowledge graph),
`@modelcontextprotocol/server-sequential-thinking`.

Treat any MCP server you add as code you are running on your own machine with your
permissions. Add one at a time, and read what it exposes before approving a write.

---

## What is still not connected

These need no key but are deliberately out of scope for now: a real route planner
(replacing the OSRM demo server in `get_route`), Unsplash for stock photography, and a
monthly cap on voice notes. Say the word and each is one commit.

## Signing in instead of pasting keys (/connect)

Tokens saved this way are encrypted in the database (AES-256-GCM). The key is `SPECTRA_CONNECTOR_KEY`, or
`data/connector.key`, created on first use. Keep that file out of any backup you hand to someone. A key set in
`config.env` always wins over a saved one. After connecting or disconnecting, say `/restart` to switch it on or off.

| Account | How | What you need first |
|---|---|---|
| **GitHub** | `/connect github`, approve the code on github.com, then `/connect github check` | A GitHub OAuth app (Settings → Developer settings → OAuth Apps) with *Enable Device Flow* ticked. Put its client id in `GITHUB_OAUTH_CLIENT_ID`. |
| **Google Calendar** | `/connect google`, approve in a browser, then send back the address the browser ends on: `/connect google <address>` | A Google Cloud OAuth client of type *Desktop app*. Put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `config.env`. The final page will not load; that is expected, copy the address from the address bar. Scope is calendar read-only. |
| **Notion, Todoist** | Dashboard → *Connections* → paste the token | The token from the service. It is never taken in chat, because chat history keeps it. |

`/connections` lists what is connected (never the secrets). `/disconnect <name>` removes one.

Gmail still uses an app password (`GMAIL_USER`, `GMAIL_APP_PASSWORD`): reading mail over IMAP with OAuth is not built.
