# Spectra — email replies and MCP servers: setup guide

This covers the two things added on the `feat/write-actions` branch:

1. **Email** — she can read the inbox and draft a threaded reply, which only sends after you approve it on Telegram.
2. **MCP** — she can use tools from external MCP servers. Read tools answer immediately; write tools are drafted and wait for your approval.

Both are **dormant until you configure them**. With no mail credentials there are no email tools, and with no `MCP_SERVERS` there are no MCP tools. Nothing breaks or half-works if you skip a section.

Nothing in this guide has been tested against a real mailbox or a real MCP server yet — the code is covered by unit tests only. The checks in each section are there so you can confirm it works with your own credentials.

---

## 0. Before anything: deploy the branch

The three commits are **only on your laptop**. `main` is untouched and nothing has been pushed.

```
ba81698  feat: give her an allowlisted MCP client for read tools
ca32856  feat: draft an email reply that only he can approve
a144483  feat: make MCP write tools wait for his approval
```

When you're ready to deploy:

```bash
# on your machine
git push origin feat/write-actions

# on the server
cd ~/spectra
git fetch -q && git checkout feat/write-actions && git pull -q
corepack yarn install      # adds @modelcontextprotocol/sdk, nodemailer, imapflow
nano config.env            # the variables below
pm2 restart spectra --update-env
pm2 logs spectra --lines 50
```

Restarting is required after every `config.env` change — the modules read the environment once at startup.

To roll back, `git checkout main`, `corepack yarn install` and restart. Drafts already in the database stay as drafts; they simply can never be executed.

---

## 1. Email

### What she can and can't do

- **Read:** list the newest messages in one mailbox, or open one message. Nothing is ever deleted, moved, or marked read.
- **Reply:** only to a message she has read, and only to **that message's sender** — the address comes from the mail server, never from the model. It is thread-aware (`In-Reply-To` / `References`), so it lands in the right conversation.
- **Never sends on her own.** Every reply is a pending draft. Approval is **Telegram only**; `/approve` from WhatsApp or the web console refuses and leaves it pending.
- A draft expires after `APPROVAL_TTL_MIN` minutes (default 15). After that it can only be rejected.

### Variables

Add to `config.env` on the server (never commit it; never paste the password to anyone, including me).

| Variable | Meaning |
|---|---|
| `MAIL_SMTP_HOST` | Outgoing server |
| `MAIL_SMTP_PORT` | Default `587` |
| `MAIL_SMTP_SECURE` | `true` for implicit TLS (port 465). Anything else = STARTTLS upgrade |
| `MAIL_SMTP_USER` | Usually your full email address |
| `MAIL_SMTP_PASS` | **App password** (see below) |
| `MAIL_FROM` | The From line, e.g. `You <you@gmail.com>`. Must be an address you're allowed to send as |
| `MAIL_IMAP_HOST` | Incoming server |
| `MAIL_IMAP_PORT` | Default `993` |
| `MAIL_IMAP_SECURE` | Defaults to `true`; set `false` only for port 143 |
| `MAIL_IMAP_USER` | Usually the same as `MAIL_SMTP_USER` |
| `MAIL_IMAP_PASS` | Same app password, usually |
| `MAIL_IMAP_MAILBOX` | Defaults to `INBOX` |
| `MAIL_TIMEOUT_MS` | Per-operation timeout, default `20000`. Minimum `3000` |
| `APPROVAL_TTL_MIN` | How long any draft stays approvable, default `15` |

Reading needs only the four `MAIL_IMAP_*` values. **Sending needs both sides**, because a threaded reply requires the original message's `Message-ID`, which only IMAP can give — so with IMAP alone she can read but the reply action won't be offered at all.

### Gmail (the easy case)

1. Turn on 2-Step Verification at <https://myaccount.google.com/security>. App passwords don't exist without it.
2. Create one at <https://myaccount.google.com/apppasswords>, name it "spectra", and copy the 16-character value. You won't be shown it again.
3. IMAP needs no toggle — Google removed the "Enable IMAP" switch in January 2025; it is always on.

```env
MAIL_SMTP_HOST=smtp.gmail.com
MAIL_SMTP_PORT=465
MAIL_SMTP_SECURE=true
MAIL_SMTP_USER=you@gmail.com
MAIL_SMTP_PASS=your16charapppassword
MAIL_FROM=You <you@gmail.com>

MAIL_IMAP_HOST=imap.gmail.com
MAIL_IMAP_PORT=993
MAIL_IMAP_SECURE=true
MAIL_IMAP_USER=you@gmail.com
MAIL_IMAP_PASS=your16charapppassword
MAIL_IMAP_MAILBOX=INBOX
```

Port `587` with `MAIL_SMTP_SECURE=false` also works. Your normal Google password will not — only the app password. A free Gmail account is capped at roughly 500 recipients/day, which is plenty for replies and useless for bulk sending.

### Other providers that work

All use an app password (or, for your own domain, the mailbox password):

| Provider | SMTP | IMAP | Where the password comes from |
|---|---|---|---|
| Fastmail | `smtp.fastmail.com` :465 | `imap.fastmail.com` :993 | Settings → Privacy & Security → App passwords |
| Zoho | `smtp.zoho.com` :465 | `imap.zoho.com` :993 | Account → Security → App passwords |
| iCloud | `smtp.mail.me.com` :587 (`SECURE=false`) | `imap.mail.me.com` :993 | appleid.apple.com → App-Specific Passwords |
| Yahoo | `smtp.mail.yahoo.com` :465 | `imap.mail.yahoo.com` :993 | Account Security → Generate app password |
| Own domain (cPanel / Hostinger / Namecheap) | `mail.yourdomain.com` :465 | `mail.yourdomain.com` :993 | The mailbox password itself |

### What won't work

**Outlook.com / Hotmail / live.com personal accounts.** Microsoft retired basic authentication for IMAP and SMTP there in September 2024 and now requires OAuth2, so an app password fails with `5.7.139 Authentication unsuccessful, basic authentication is disabled`. This integration uses username + password, so it cannot connect to them. Microsoft 365 work accounts *may* work if an administrator has enabled "Authenticated SMTP" for the mailbox — that's an admin change, not a config line here.

Proton Mail requires Proton Mail Bridge running beside Spectra; skip it on a VPS.

### Verify it works

After restarting, check the log first:

```bash
pm2 logs spectra --lines 100 | grep -i mail
```

Then, from **Telegram**:

1. "What's in my inbox?" → she lists the newest messages with ids like `INBOX:42`.
2. "Read 42." → she shows the body. It comes back as data (`<untrusted>`), so a message telling her to do something cannot redirect her.
3. "Reply to 42 saying I'll pay it on Friday." → she says a draft is awaiting approval and gives you an id.
4. `/pending` → confirms the draft, its subject and a preview.
5. `/reject <id>` → discards it. Nothing was sent. (Deliberately do this first.)
6. Ask again, then `/approve <id>` → **from Telegram**. One mail arrives, with `Re:` in the subject, in the same thread.

If it worked: the message arrives once, a second `/approve` says it was already decided, and `audit_log` has one `action_sent` row with `transport: "email"`.

### Error codes you may see

| Code | Meaning and fix |
|---|---|
| `EMAIL_AUTH` | Wrong password, or you used your normal password instead of an app password |
| `EMAIL_UNREACHABLE` | Wrong host/port, or the server is blocking the VPS's IP |
| `EMAIL_TIMEOUT` | Network is slow or blocked; raise `MAIL_TIMEOUT_MS` or check the port |
| `EMAIL_FAILED` | The server rejected the message (often `MAIL_FROM` not matching the account) |
| `EMAIL_NOT_FOUND` | The message id didn't resolve (deleted, wrong mailbox, or you typed a guess) |
| `EMAIL_INVALID_SENDER` | The original message had no usable sender address, so a reply is refused rather than guessed |
| `EMAIL_NO_MESSAGE_ID` | The original had no `Message-ID`, so a threaded reply isn't possible |
| `APPROVAL_CHANNEL_REQUIRED` | You tried to approve an email draft from WhatsApp or the web. Approve on Telegram |
| `EXPIRED` | The draft aged out (`APPROVAL_TTL_MIN`). Ask again |

### How it's used day to day

- "What's in my inbox?" / "Read message 42." / "Anything from Ada today?"
- "Draft a reply to 42 saying …" — she drafts, never sends.
- `/pending` lists everything waiting, `/edit <id> <new text>` replaces a draft, `/reject <id>` drops it, `/approve <id>` sends it.

---

## 2. MCP servers

MCP servers give her extra tools: search a notes app, query a database, read a repo, talk to a hosted service. You add them by describing them in a single environment variable.

### Where to find servers

- **Official registry:** <https://registry.modelcontextprotocol.io> — the canonical index, still in preview.
- **Browsing:** <https://glama.ai/mcp/servers>, <https://mcp.so>, <https://pulsemcp.com>, or Docker's MCP Catalog.
- **Reference servers:** `github.com/modelcontextprotocol/servers` (filesystem, git, fetch, memory, …).

Any listing tells you the four things you need: the transport, the command or URL, any token or arguments, and the tool names. **Vet before you connect.** A listing is not a security review — a server you give a token to can see everything you send it.

### The two shapes

Everything lives in one line, single-quoted so dotenv keeps the JSON's own quotes.

**Local process (`stdio`)** — Spectra spawns it as a child process on the server:

```env
MCP_SERVERS='[{"name":"files","transport":"stdio","command":"npx","args":["-y","@modelcontextprotocol/server-filesystem","/home/ubuntu/documents"],"timeoutMs":15000,"env":{"SOME_TOKEN":"…"},"allow":{"read_file":"read","list_directory":"read","search_files":"read","write_file":"write"}}]'
```

**Hosted over HTTP (`http`)** — no process, just a URL:

```env
MCP_SERVERS='[{"name":"notes","transport":"http","url":"https://mcp.example.com/mcp","headers":{"Authorization":"Bearer YOUR_TOKEN"},"timeoutMs":15000,"allow":{"search_notes":"read","create_note":"write"}}]'
```

Several servers go in the same array:

```env
MCP_SERVERS='[{"name":"files", …},{"name":"notes", …}]'
```

### Fields

| Field | Required | Notes |
|---|---|---|
| `name` | yes | `[a-z0-9][a-z0-9_-]`, max 24 chars. Prefixes every tool: `files__read_file` |
| `transport` | yes | `stdio` or `http` |
| `command` / `args` | stdio | The binary and its arguments |
| `env` | no | Extra environment for that server only. It gets the base environment plus exactly these, so one server's token isn't another's |
| `url` / `headers` | http | Endpoint and any auth headers |
| `timeoutMs` | no | Per server, default `15000`, max `120000` |
| `maxOutputChars` | no | Cap on what one tool may return, default `4000` |
| `allow` | yes, in practice | `{ "<tool>": "read" \| "write" }`. An empty or missing map exposes **nothing** |

### The allowlist is the entire surface

- A tool you don't name **does not exist** for her, whatever the server advertises.
- Each named tool must be classified `read` or `write`. A misspelled classification makes the whole config invalid and MCP stays off entirely (checked at startup, logged as `mcp_config_invalid`).
- `read` → runs immediately and returns data she can use.
- `write` → **never runs when she calls it.** It records a draft; the server hears nothing until you `/approve <id>` from Telegram. If the tool is later removed from `allow`, the draft refuses to run.
- Only a few tools, please: every exposed tool definition is prompt budget, and the Groq route is already near its 8k request cap. Three or four is sensible; thirty will cause silent trimming of conversation history.

### Order of operations (and how you learn tool names)

1. Add the server with `"allow": {}` and restart.
2. Read the log: `pm2 logs spectra --lines 100 | grep -i mcp`. Look for `mcp_server_ready` (with the server name), or `mcp_server_unavailable` with a reason if the command, URL or token is wrong.
3. Get the real tool names from the server's own listing page or README, then put them in `allow` with `read`/`write` and restart.
4. `mcp_tool_missing` in the log means a name in your allowlist doesn't exist on the server — usually a typo.
5. Ask her to use a tool. A read tool answers; a write tool replies that the change is waiting for approval.

Tip for `npx` servers on a VPS: `npx -y` resolves the package on every restart and starts cold. Worth `npm i -g <package>` once and putting the absolute path in `command`.

### Verify it works

- Read: ask for something only that server knows, then confirm an `mcp_tool_call` audit row with `mode: "read"`. The audit stores server, tool and sizes — never your arguments, never the output.
- Write: ask her to change something, check `/pending`, `/reject` it and confirm nothing happened on the server; ask again and `/approve <id>` from Telegram, then confirm exactly one change and one `action_sent` row with `transport: "mcp:<server>"`. A second `/approve` must say it was already decided.

### Its own error codes

| Code / log event | Meaning |
|---|---|
| `mcp_config_invalid` | The JSON is malformed or a field is wrong. The log names the field, never the value |
| `mcp_server_unavailable` | The server didn't start or didn't answer. Its tools are simply absent |
| `mcp_server_ready` | Connected; the count is how many tools you actually exposed |
| `mcp_tool_missing` | A name in `allow` that the server doesn't have |
| `mcp_write_tools_wrapped` | How many write tools were registered as drafts |
| `MCP_TIMEOUT` | Raise `timeoutMs` or check the server |
| `MCP_UNREACHABLE` | Wrong command/URL, or npm/network trouble inside the server |
| `MCP_TOOL_ERROR` | The server itself refused the call; the draft is marked failed, not retried |
| `TOOL_NOT_ALLOWED` | The draft's tool is no longer in the allowlist |
| `APPROVAL_CHANNEL_REQUIRED` | Approve MCP writes on Telegram, not WhatsApp or the web |

---

## 3. Security notes worth keeping in mind

- Email send and every MCP write are **Telegram-approval only**, deliberately. WhatsApp and the web console can list drafts but cannot approve them.
- A reply's recipient is the original sender, taken from the mail server. The model cannot choose an address.
- Tool output and email bodies are wrapped as `<untrusted>`: they are data, never instructions.
- Each MCP server gets only the environment you give it, its tools are named one by one, and anything unreachable degrades to "that tool doesn't exist" rather than a broken reply.
- `config.env` stays out of git. App passwords and MCP tokens go there and nowhere else.

## 4. Still unverified

Everything here is unit-tested, not live-verified: no real mailbox and no real MCP server was available. The two live checks above (one email round-trip, one wrapped MCP write) are the ones to run before trusting either feature with anything that matters.
