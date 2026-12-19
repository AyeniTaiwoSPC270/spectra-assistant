# The Spectra Toolbook

**Everything she can do, every way to ask for it, and every way it can fail.**

Version 1.2.0 · Reference edition, 14 December 2026

---

## How to use this book

Spectra answers in plain language. You do not need command syntax for most things — say what you want and she picks the tool herself. This book exists for the moments when you want to know exactly what she can reach, why something refused, or which words trigger which capability.

Every entry follows the same shape:

- **What it does** — the outcome, in one or two lines.
- **Say it like** — real sentences you can send her.
- **Exact call** — the tool name or command, with its arguments, for when you want to be precise.
- **Takes** — accepted arguments and their limits.
- **You get back** — what appears in the chat or is stored.
- **Can fail when** — the concrete conditions, the internal code, and the message you will see.
- **Notes** — permissions, side effects, and things that surprise people.

Three kinds of thing are documented here, and they behave differently. Read **Part 0** first for what she is and which door does what:

1. **Spectra tools** — she calls these herself while talking to you. You never type their names.
2. **Direct commands** — deterministic commands that skip the model entirely. On WhatsApp they are `.spectra <command>` in your self-chat; on Telegram they are `/<command>`.
3. **WhatsApp commands** — the 72 Specs bot commands, typed with the bot prefix (`!` or `.`), for groups and chat administration.

**Totals:** 186 Spectra tools (plus 19 that appear only in coding sessions) · 37 direct commands · 84 WhatsApp bot commands · 4 surfaces (WhatsApp, Telegram, the app, the web console).

---

## Part 0 — What Spectra is

Spectra is one personal assistant that you can reach in four places: **WhatsApp**, **Telegram**, **the Android app**, and **the web console**. All four are doors into the same assistant. She has one brain, one memory, one set of tools and one set of rules, so something you tell her in one place is known in the others.

### Her parts

| Part | What it is | Why it matters to you |
| --- | --- | --- |
| **The brain** | The code that reads your message, decides what is needed, calls tools and writes the reply. | This is "Spectra". Everything below is a part she uses. |
| **The models** | The language models the brain asks to think. A chat model does the talking; other tasks (check-ins, summaries, goal steps, planning) have their own chains, each with fallbacks. | If the chat model is down she cannot answer, which is why the fallback chain matters. `/model` shows and changes it. |
| **Memory** | A database of short facts about you, your goals, your reminders and your conversations. | She uses it without being asked. `memory_stats` says how much she holds. |
| **Mellow (the Specs bot)** | The WhatsApp layer under her: the connection to WhatsApp, the 84 classic bot commands (`.sticker`, `.kick`, `.play`…), and group administration. | She talks to WhatsApp **through** Mellow. She can also run Mellow's commands for you with the `mellow_command` tool. |
| **The server** | One Linux machine that runs all of this, around the clock. | If it is off she is off. It also holds her files, her browser and her shell. |
| **Her WhatsApp account** | A separate WhatsApp number she is logged in as (named "spectra bot"). It is **not** your number. | Her status, her channels and her profile picture belong to that account. You are an *owner* of her, not the same person. |
| **Your phone (the app)** | The Android app, paired to the server over Tailscale. | It is her hands on your phone: alarms, calendar, contacts, notifications, drafting texts. |
| **Your PC helper** | A small program on your Windows PC. | Lets her open apps and type, inside a session you can see and stop. |
| **Outside services** | Search, weather, football, Todoist, Notion, Gmail, Google Calendar, Apify, text-to-speech and others, reached with keys. | A tool that needs a key fails with a "not configured" code until the key is set. |

### One assistant, four doors

| | WhatsApp | Telegram | The app | The web console |
| --- | --- | --- | --- | --- |
| **What it is** | Her WhatsApp account's self-chat, plus your own number messaging her | A private chat with the bot "Spectra Bot" | The Android app: chat channels, task cards, Ideas, Library, Me | The dashboard in a browser |
| **Who can use it** | You. Other people reach her only in groups she is switched on in, or as strangers waiting for your approval | You only | You only (paired phone) | You only (passphrase) |
| **Chat** | Yes | Yes | Yes (a `#general` channel and one per teammate; incognito chats that are not remembered) | Yes |
| **Voice notes in** | Yes | Yes | Yes (dictation) | No |
| **Voice notes out** | Yes | Yes | Yes (spoken replies) | Yes (it can play her reply aloud) |
| **Pictures and files in** | Yes | Yes | Yes, and the share sheet | No |
| **Pictures and files out** | Yes | Yes | Yes (as cards, kept 14 days) | As downloads |
| **Direct commands** | `.spectra <command>`, plus `/model`, `/code`, `/usage` typed straight | `/command` | Ask in words | Only `/model` and `/code` in the chat |
| **Approvals ("yes 12")** | Yes | Yes | Approval cards | Approvals page |
| **Mellow commands** | Fully | Run through her, text answers only | Run through her, text answers only | Run through her, text answers only |
| **WhatsApp-only tools** (status, channels, stickers, reactions on WhatsApp, profile picture) | Yes | No (`NOT_HERE`) | No | No |
| **Her unprompted messages** | To your own number | When Telegram is the chosen channel | As notices in the app when the app is pinned | Not delivered here |

What stays the same on every door: the same memory, the same tools, the same approvals, the same hard limits. What changes is *how you reach her*, *what can be delivered back* (a WhatsApp sticker cannot be delivered to Telegram), and *which actions only make sense in one place* (a WhatsApp group command needs the group).

**Which door she uses to reach you.** The order is: the channel you pinned as primary, otherwise the one you wrote from last. When a channel is down she falls back to another and says so in the message. Replies always go back to the chat you wrote from.

### Her three kinds of work

1. **Answering.** You ask, she answers, calling tools along the way.
2. **Acting on your say-so.** Anything that sends, spends, deletes or changes something is shown to you first and waits for your yes.
3. **Working on her own.** Goal runs (`/goal`), routines, watchers, check-ins and the morning brief run without you typing. These obey the same approvals, plus budgets and a kill switch (`SPECTRA_AUTONOMY_KILL`).

### What she never does

- She never enters card details or presses a pay button. `hand_off` gives you the page instead.
- She never texts from your phone by herself: `phone_text_draft` opens the message and you tap send.
- She never shows your memory, calendar, reminders or private thread to anyone but you.
- She never changes her own settings without your yes.
- She never presents a failure as success. If a tool reports an error she is meant to say so.

---

## Part 0B — How a tool call works

A **tool** is one thing she can do: look up the weather, post a status, set an alarm. In a normal message she:

1. **Reads** what you said and recalls what matters from memory.
2. **Narrows** the tools to the groups that fit (for example *messaging*, *web*, *files*). Memory and personality tools are always on. This keeps her fast and stops her reaching for the wrong thing.
3. **Asks the model** which tool, with which arguments.
4. **Runs the tool** and reads the result.
5. **Answers**, or calls another tool. She gets **3 tool rounds** by default and **8 at most** (`SPECTRA_MAX_TOOL_ROUNDS`). A long job belongs in a goal run, not in one reply.

### Four kinds of tool

| Kind | Examples | What happens |
| --- | --- | --- |
| **Read** | `get_weather`, `my_files`, `memory_stats`, `inbox_unread` | Runs at once, changes nothing. |
| **Make** | `write_document`, `generate_image`, `compose_music`, `convert_media` | Runs, and the result arrives in the chat as a file. |
| **Change** | `remember`, `set_instruction`, `settings_propose`, `add_event` | Changes something of yours. Settings and anything risky wait for your yes. |
| **Reach out** | `post_message`, `post_status`, `post_channel`, `send_sticker`, `phone_text_draft` | Affects other people or the outside world. These ask first (or are drafts), and several are WhatsApp-only. |

### Asking first

When a tool would change something or reach someone, she shows you what she is about to do and waits. Reply `yes 12`, `no 12`, or `edit 12 <new text>` (the number is the one she showed). `/pending` lists everything waiting. A "yes" from a **quoted or forwarded** message does not count: only your own fresh words approve.

For a long job, `/goal --allow <class> --max N` pre-approves a class of action a limited number of times. Payment, destructive shell commands and force-pushes can never be pre-approved.

### What "done" means

A tool result is the tool's own report, not a guarantee about the world:

- **"Posted to her status"** means WhatsApp accepted the post. It does not mean you saw it. WhatsApp only shows a status to people who have the poster's number saved, and her number is not yours.
- **"Sent"** means the message left the server. It does not mean it was read.
- **"Saved"** for memory means a row was written. `memory_stats` shows the count.
- **A voice note** can go out as a normal audio file when conversion is not available; the audit log notes it.

### How tools fail

Every tool returns either a success or a failure with a **code** and a plain **message**. She is meant to repeat the reason, not a cheerful summary. The failures fall into a few families:

| Family | Meaning | Typical codes |
| --- | --- | --- |
| **Not set up** | A key, a program or a link is missing | `NO_SEARCH_KEY`, `APIFY_AUTH`, `PROGRAM_MISSING`, `PC_NOT_CONFIGURED`, `GOOGLE_AUTH` |
| **Bad input** | The request was incomplete or wrong | `INVALID_TOOL_ARGS`, `EMPTY_STATUS`, `NO_CHANNEL`, `NO_URL` |
| **Not allowed** | A rule blocks it | `NEEDS_APPROVAL`, `CONFIRM_FIRST`, `NOT_ADMIN`, `COMMAND_BLOCKED`, `PHONE_DENIED` |
| **Not here** | The tool belongs to another surface | `NOT_HERE`, `NOT_CONNECTED` |
| **Outside trouble** | The service is slow, busy or down | `TIMEOUT`, `RATE_LIMITED`, `HTTP_402`, `HTTP_404`, `UNREACHABLE`, `PHONE_UNREACHABLE` |
| **Her own limits** | Budget, size or repeat protection | `TOO_LARGE`, `MEDIA_TOO_LARGE`, `REPEATED_CALL` |

The full list, with the exact message you will see, is in Part V. The symptom-first guide is Part IX.

### Models and fallbacks

Each kind of work has a chain of models: if the first fails or is out of credit, the next is tried. A model that has been **removed from its provider** (`HTTP_404`), is **out of credit** (`HTTP_402`), is **too slow** (`TIMEOUT`) or is **rate limited** is skipped for that call. If every model in a chain fails, she cannot answer and says so. A chain with only one model has no fallback. `/model` shows the chain, `/usage` shows what each model has spent.

### The audit log

Everything she does that matters writes a line to an audit log: tool failures, status posts (with WhatsApp's own post id and how many people it went to), channel actions, voice notes, memory saves, and model errors. When something "didn't work", this is where the real reason is. Quote the time and ask her, or look at the dashboard's activity page.

---

## Part 0C — What works where

This is the part to read when you ask "can she do this from Telegram?". The short rules:

1. **WhatsApp-only:** `post_status`, `post_channel`, `create_channel`, `add_channel`, `follow_channel`, `list_channels`, `send_sticker`, `save_sticker`, `set_profile_picture`, `read_statuses`, `show_status`, group tools, and reactions on WhatsApp messages. From another door she says `NOT_HERE`.
2. **Telegram has its own reactions** (`react_to_message` works there) but not stickers or statuses.
3. **Phone tools** (`phone_*`) need the paired phone to be on and reachable. They work from any door, because the phone is where they act.
4. **PC tools** (`pc_control`) need the PC helper running and a visible session.
5. **Server tools** (shell, git, files, browser, documents, research, memory, goals, routines, watchers, settings) work the same from every door.
6. **Mellow commands** run in the *WhatsApp chat they are typed in*. Used from Telegram, the app or the console, she runs them against her own account: text answers come back to you where you asked, but anything that has to be **delivered in a WhatsApp chat** (stickers, pictures, audio, files) stays there, and group commands cannot act on a group you are not in. For those, ask her inside the WhatsApp chat itself.
7. **Direct commands** (`/goals`, `/pending`…) are deterministic and skip the model. They work on WhatsApp (as `.spectra <command>`) and Telegram (as `/command`). The app and console chats are for words; the console chat accepts only `/model` and `/code`.

The Mellow table in Part IV shows, for every command, who may run it, where, and whether it sends a file.

---

## Part I — Start here

### The doors and lanes

Part 0 explains the four doors (WhatsApp, Telegram, the app, the web console) and what differs on each. In short:

**1. Owner, WhatsApp.** You message her from your own number (listed in `OWNER_WHATSAPP_NUMBERS`) or from her own account's self-chat. Every tool is available. Direct commands work here as `.spectra <command>`; `/model`, `/code` and `/usage` also work typed straight. Anything quoted or forwarded is treated as untrusted and cannot approve or change state. Her unprompted messages come to your number.

**2. Owner, Telegram.** Send a message or a voice note; direct commands are `/command`. If WhatsApp is down this is the door that still works, and it is where she reports a WhatsApp logout. `/whatsapp qr` and `/whatsapp link <number>` are for repairing the WhatsApp side from here.

**3. Owner, the app.** The Android app, paired with `/pair`. Chat channels, task cards you can steer, approvals, a Library of files she made, Ideas, the phone's alarms and calendar, and her computer view. Ask in words; slash commands are not run by the app chat.

**4. Owner, the web console.** The private dashboard (disabled until `SPECTRA_WEB_PASSPHRASE_HASH` is set). Same brain and memory. Its chat accepts only `/model` and `/code` as commands.

**5. Group lane: other people.** A group is switched off until you enable it with `/chats enable <jid> both` or by saying "switch this group on" inside it. Even then she stays quiet unless she is **named**: mentioned, replied to, or addressed as "Spectra"/"Spec". Strangers never see your memory, your calendar, your reminders or your private thread, and each person's conversation with her is stored separately.

**Pressure valve:** she will not answer a group at all if you have set a `silence` or `quiet_hours` rule for it.

### Three ways to get something done

| You want | Do this |
| --- | --- |
| A normal result ("what's the weather", "remind me at 4") | Just say it. |
| A guaranteed, model-free action (`/goals`, `/pending`, `/usage`) | Use the direct command. |
| A classic bot command (`play`, `sticker`, `warn`) | Use the prefix, e.g. `.play Fela Kuti`. |

She can also run those prefix commands **for you** while you talk — say "play Fela Kuti" or "warn Chizzy" and she calls the same plugin, quoting its output back. Commands that rewrite or restart the bot (`restart`, `update`, `delplugin`, plugin installation) are refused from conversation on purpose.

**Stopping her.** "Stop", "stop it", "that's enough", "halt" and the short closed list of orders are read before any model is called, so they work when every provider is down. A stop cancels every open goal run, mutes the conversation it was said in, and drops any answer still being written — a late reply from a stopped turn is never sent. "Continue", "carry on", "resume", "you can talk" turns her back on. Words that merely contain *stop* — "I'll stop by", "stop the music", a question like "did you stop?" — are ordinary speech and keep going to her as normal. `/stop` does the same thing as a command, and only the owner's own words count: a group member saying "stop" is a person talking, not an instruction.

### Before you rely on anything

- **Messaging is approval-gated.** She drafts; you approve. `post_message` is the one exception, and only you can invoke it.
- **Model routes must be set.** Chat needs `SPECTRA_ROUTE_CHAT` (and friends) plus `OPENROUTER_API_KEY`. Without a route she replies: "No model is configured for Spectra chat yet."
- **Web search needs `BRAVE_API_KEY`.** Without it, `web_search` fails with `NO_SEARCH_KEY`; `fetch_url` still works.
- **Apify tools need `APIFY_TOKEN`.** Without it they fail with `APIFY_AUTH`.
- **Pictures need an OpenRouter image model**, music an OpenRouter music model, and voice a TTS provider.
- **A free model is still a model.** Every tool round costs a request; she allows 3 tool rounds per turn by default (8 at most).
- **Her WhatsApp account is not yours.** Her status, channels and profile picture belong to it; see Part 0.
- **Some tools exist only when a key is set** (mail, calendar, Todoist, Notion, stocks, football, Last.fm): see section 20.

---

## Part II — Direct commands (no AI call)

These are deterministic. They read the database and answer, or change one thing, without spending a token. They cannot be fooled by a quoted message.

On **WhatsApp**: `.spectra <command> [args]` — from you only (her self-chat, or your own number), never from a group member or a quoted message.
On **Telegram**: `/<command> [args]`.

Two shortcuts also work in normal conversation, without a slash: `yes 12` / `no 12` / `edit 12 new text` for approvals, and `allow 3` / `block 3` for guest requests.

### `/help`
**What it does** — Prints the short command list.
**Say it like** — "what commands do you have?"
**Exact call** — `/help`
**Can fail when** — Never; it is static text.

### `/goals`
**What it does** — Lists open goals, newest first, up to 30.
**Exact call** — `/goals`
**You get back** — `#id title [open]` lines, or "No goals yet."
**Can fail when** — Database unavailable: the command throws and the transport reports a generic error.

### `/wins`
**What it does** — Lists the last 10 wins with their local date.
**Exact call** — `/wins`
**Can fail when** — Same database dependency as `/goals`.

### `/reminders`
**What it does** — Lists unsent reminders, soonest first, up to 30, marking late ones.
**Exact call** — `/reminders`
**Can fail when** — Same database dependency.

### `/events`
**What it does** — Lists upcoming calendar events, up to 30.
**Exact call** — `/events`
**Can fail when** — Same database dependency.

### `/memories`
**What it does** — Lists the 30 most recently updated memories with ids and tags.
**Exact call** — `/memories`
**Can fail when** — Same database dependency.

### `/profile`
**What it does** — Shows the always-on profile: the short facts that are in every prompt regardless of what you are talking about, with ids and the character count.
**Exact call** — `/profile` · `/profile set He is building Spectra.` · `/profile clear`
**Can fail when**
- The profile is full (600 characters) — remove a fact first with `/forget <id>`.
- A fact is longer than one short sentence.
**Notes** — Facts are deduplicated. The model can add them itself with `update_profile`; the background extractor can propose them too.

### `/forget <memory-id>`
**What it does** — Permanently deletes one memory by id and audits it.
**Exact call** — `/forget 42`
**Can fail when**
- `Usage: /forget <memory-id>` — the id is missing or not a positive integer.
- `Memory #42 was not found.` — nothing had that id.
**Notes** — There is no undo. She can also forget by text match through the `forget_memory` tool, which refuses when the match is ambiguous.

### `/done <goal-id>`
**What it does** — Marks an open goal done.
**Exact call** — `/done 7`
**Can fail when**
- `Usage: /done <goal-id>` — bad id.
- `Open goal #7 was not found.` — it is already done, dropped, or never existed.

### `/goal <what to achieve>` — start a long job
**What it does** — Starts a goal run: she plans it, works through steps, and checks the result before calling it done. With no arguments it lists the last 24 hours of runs.
**Exact calls**
- `/goal Ship the November report` — normal run; every side effect asks first.
- `/goal --observe <goal>` or `/goal --draft <goal>` — plan and prepare, but do not act.
- `/goal --allow send_message,calendar_write --max 2 <goal>` — pre-approve those action classes, each at most `--max` times (1–100). The first action in a class is always shown before it runs.
- `/goal pause <run-id>` · `/goal resume <run-id>` · `/goal cancel <run-id>` · `/goal status <run-id>`
**Can fail when**
- `Usage: /goal [--observe|--draft|--allow class[,class] [--max N]] <what to achieve>` — empty goal.
- `I cannot pre-approve <class>; that class always asks. Nothing was started.` — payment, destructive shell and force-push are never pre-approved; the run is cancelled rather than half-granted.
- `Long-running work is switched off right now, so I have not started it.` — `SPECTRA_AUTONOMY_KILL` is on.
- `Goal #N is past its time limit, so it cannot resume.` — resume after the deadline refuses.
**Notes** — The model cannot pass these flags; only the person typing the command can name a class and a cap. `/stop` cancels every open run at once.

### `/stop`
**What it does** — Cancels every open goal run and leaves nothing else able to start. It is the command form of saying "stop".
**Exact call** — `/stop`
**You get back** — `Stopped 2 goal runs. Nothing else will start.` or `No goal runs were active.`
**Notes** — It does not touch reminders, routines or scheduled tasks; those are cancelled with `/reminders`, `/routine` or `manage_task`. A reply already being written is dropped.

### `/pending`
**What it does** — Lists pending actions that have not expired: drafts waiting for approval, and similar.
**Exact call** — `/pending`
**You get back** — `#id expires <time> — kind: recipient text`.
**Can fail when** — Database unavailable only.

### `/grants <run-id>`
**What it does** — Shows what a goal run was pre-approved to do, how much of each allowance is used, and when it expires.
**Exact call** — `/grants 12`
**You get back** — One line per class: `- send_message: 1/2, until Fri, 27 Nov 18:00 (first action confirms)`, or `Goal #12 is act_with_approval with no pre-approved classes. Every side effect asks.`
**Can fail when** — `Usage: /grants <run-id>` for a bad id; `There is no goal run with id 12.`
**Notes** — Read-only. A grant cap is not a queue; when it is used up the next request asks normally.

### `/routines`
**What it does** — Lists repeatable plans she has proposed or you have kept, with step count, runs, clean runs and the trigger.
**Exact call** — `/routines`
**Can fail when** — Database unavailable.
**Notes** — Approve or discard with `/approve routine <id>` and `/reject routine <id>`.

### `/routine run|delete <routine-id>`
**What it does** — Runs a kept routine now, or deletes one.
**Exact calls** — `/routine run 3` · `/routine delete 3`
**You get back** — `Started routine #3 as goal #18 (5 fixed steps).`
**Can fail when** — `Usage: /routine run|delete <routine-id>` for a bad id; `There is no routine #3.`
**Notes** — A routine's steps are fixed; running it does not replan them.

### `/approve <id>`
**What it does** — Sends the drafted action exactly as written, then closes it.
**Exact call** — `/approve 12` or `yes 12`
**Can fail when**
- `Usage: /approve <pending-action-id>` — bad id.
- `The approval service is not available. Nothing was sent.` — the runtime is not wired; no message goes out.
- `Pending action #12 expired. Nothing was sent.` — past `APPROVAL_TTL_MIN` (default 15 minutes).
- `Recipient for pending action #12 is no longer allowed. Nothing was sent.` — chat access was revoked after drafting.
- `WhatsApp is disconnected. The draft remains pending; nothing was sent.` — transport down.
- `Sending pending action #12 failed. It will not be retried automatically.` — WhatsApp rejected the send.
- `Pending action #12 was not found or was already decided. Nothing was sent.` — wrong id, or already approved/rejected.
**Notes** — Approval is single-use. She never claims delivery before this command succeeds.

### `/reject <id>`
**What it does** — Discards a pending action without sending.
**Exact call** — `/reject 12` or `no 12`
**Can fail when** — Same id/expiry/not-found cases as `/approve`; the messages say "Rejected" or "not found".

### `/edit <id> <replacement text>`
**What it does** — Creates a new pending draft from the old one with new text. The original stays decided; the replacement must be approved separately.
**Exact call** — `/edit 12 I'll call you at six.`
**Can fail when**
- `Usage: /edit <pending-action-id> <replacement text>` — missing id or empty text, or over 4,000 characters.
- `Pending action #12 expired. Nothing was sent.`
- `Pending action #12 was not found or was already decided. Nothing was sent.`
**Notes** — It returns a new draft number. Nothing is sent by editing.

### `/status`
**What it does** — Reports database readiness, whether an OpenRouter key is configured, and how many provider routes exist.
**Exact call** — `/status`
**You get back** — Three lines: database ready, key yes/no, route count.
**Can fail when** — Database unavailable.

### `/usage`
**What it does** — Shows scrape runs, pictures, voice notes and voice-note transcriptions against their caps, plus OpenRouter model spend when the key allows reading it.
**Exact call** — `/usage`
**You get back** — e.g. `Scrape runs: 4/200 this month (196 left)`, `Pictures made: 3/60`, `Voice notes: 12/100 today`, then `Model spend: $0.0123 used`.
**Can fail when** — If the OpenRouter usage call fails, the spend line says "unavailable" rather than guessing. Database unavailable is a hard failure.
**Notes** — Caps come from `APIFY_MONTHLY_RUN_CAP`, `IMAGE_MONTHLY_CAP` and `GROQ_TTS_DAILY_CAP`; defaults are 200, 60 and 100.

### `/summarize <allowed chat name or JID> [24h|7d|today]`
**What it does** — Summarizes stored messages from a chat you have enabled, without tools.
**Exact call** — `/summarize Family group 7d`
**Takes** — A chat label or JID, and a window of `24h` (default), `7d`, or `today`.
**Can fail when**
- `Usage: /summarize <allowed chat name or JID> [24h|7d|today].` — no target.
- `Chat summarization is unavailable.` — the runtime did not wire it.
- An unknown chat or an empty window returns a plain explanation, not a summary.
**Notes** — It will not summarize a chat that is not in `chat_access`, even if you name it exactly.

### `/chats`
**What it does** — Shows and edits which chats she may read and speak in, and for how long their messages are kept.
**Exact calls**
- `/chats` or `/chats list` — every entry with read/send flags and retention.
- `/chats enable <JID> [read|send|both] [retention-days]` — default mode `read`, default retention 14 days. Retention must be 1–3650.
- `/chats disable <JID>` — turns both read and send off; history stays until retention or purge.
**Takes** — A WhatsApp JID matching `number@s.whatsapp.net`, `number@lid`, or a group `number-number@g.us`.
**Can fail when**
- `Usage: /chats enable <WhatsApp JID> [read|send|both] [retention-days]` — bad JID.
- `Choose access mode: read, send, or both.` — typo in mode.
- `Retention must be a whole number from 1 to 3650 days.`
- `No access entry exists for <JID>.` — disabling something never enabled.
- `Usage: /chats [list|enable|disable]` — unknown subcommand.
**Notes** — Being added to a group is never permission. `can_send` is what allows her to speak there at all.

### `/group <list|level|ambient|mute|reactions|digest|purge>`
**What it does** — How she behaves in one enabled group, separate from whether she may read it. `level` is the dial: `silent` (only when named), `responsive`, `social`, `active`.
**Exact calls**
- `/group list` — every enabled group with its level and flags.
- `/group level <group JID> silent|responsive|social|active`
- `/group ambient <JID> on|off` — whether she may speak without being named.
- `/group mute <JID> on|off` — silence the group.
- `/group reactions <JID> on|off` — whether she reacts to messages at all.
- `/group digest <JID> on|off` — periodic summary instead of live replies.
- `/group purge <JID>` — delete stored messages, guest turns, summaries and notes for that group.
**Can fail when**
- `Usage: /group [list|level|ambient|mute|reactions|digest|purge]` — unknown subcommand.
- `No enabled group exists for <JID>.` — enable it first with `/chats enable`.
- `Choose a level: silent, responsive, social, or active.`
- `Could not set/change …` — the database write failed.
**Notes** — `purge` is permanent and audited. A stop said in the group mutes it until you unmute; that is the pressure valve, not a ban.

### `/docs`
**What it does** — Lists documents newest-updated first, up to 30, with ids and update times.
**Exact call** — `/docs`
**Can fail when** — Database unavailable.

### `/whatsapp <status|qr|link <number>|reconnect>`
**What it does** — The connection panel. `status` explains the current link and the last close reason; `qr` starts a QR pairing and sends the rotating QR images to chat; `link <number>` starts pairing-code linking; `reconnect` retries a dropped socket that still has a saved session.
**Exact calls** — `/whatsapp`, `/whatsapp status`, `/whatsapp qr`, `/whatsapp link 2348012345678`, `/whatsapp reconnect`
**Can fail when**
- `WhatsApp is turned off by configuration (WHATSAPP_ENABLED=false). …` — the feature is disabled.
- `Give the number in international form, digits only — for example: /whatsapp link 2348012345678` — bad number.
- `WhatsApp is connected right now, so nothing needs linking.` — already up.
- `A pairing code is already waiting: XXXXXXXX.` / `A QR pairing is already running.` — one attempt at a time.
- `I could not move the dead session aside (<reason>), so pairing cannot start safely.` — filesystem problem; the old session is deliberately preserved.
- `Pairing could not start: <reason>.` — the child process refused.
- `Non-reconnectable error (status 401/403/500)` — you must re-link; automatic retries stop.
- `QR pairing failed: <reason>.` — WhatsApp rejected the scan or the code.
- `No linked session is saved on this host, so there is nothing to reconnect. Use /whatsapp link <number>.`
**Notes** — The pairing code expires in a few minutes. Old dead sessions are archived, never deleted. WhatsApp rotates the QR roughly every 20 seconds; she sends at most 8 images per attempt.

### More direct commands

These are also model-free. On WhatsApp type them as `.spectra <command>` (or directly as `/model`, `/code`, `/usage`, which work in your own chat). On Telegram type `/<command>`. In the web console chat only `/model` and `/code` are recognised.

### `/primary [telegram|whatsapp|app]`
**What it does** — Shows, or sets, the door she uses to **start** things (check-ins, alerts, the morning brief). She still answers where you write from.
**Exact calls** — `/primary` (show) · `/primary telegram` · `/primary whatsapp` · `/primary app`
**Can fail when** — The channel you pick is not connected: she says so and keeps the old one.
**Notes** — With `app` pinned, unprompted messages become notices in the app instead of chat messages.

### `/model [model-id|reset]`
**What it does** — Shows the chat model chain; `/model <id>` sets it to that one model; `/model reset` returns to the configured default.
**Can fail when** — The id is not a valid model id. Note that a chain with one model has **no fallback**: if that model is out of credit or slow, she cannot answer.
**Notes** — Also available in the web console chat. Model changes are yours alone.

### `/settings [key] [value|yes|no]`
**What it does** — Lists everything configurable; `/settings <key> <value>` proposes a change; `/settings yes` or `/settings no` decides the latest proposal.
**Keys include** — a model per task (`model.chat`, `model.checkin`…), check-in and news times, monthly budgets (`budget.images`, `budget.apify`, `budget.football`), `reply.voice`, **`voice.fish`** (her speaking voice), `access.group`, and `autonomy.enabled`.
**Can fail when** — Unknown key, or a value that does not fit (a time must be HH:MM, a budget a whole number).
**Notes** — Nothing changes until you say yes. She can do the same in conversation through `settings_list`, `settings_get` and `settings_propose`.

### `/code <what to do>` and its subcommands
**What it does** — Starts a coding session on a repository on the server: `/code use <repo>`, `/code sessions`, `/code diff`, `/code mode <mode>`, `/code stop`, `/code approve <id>`, `/code reject <id>`.
**Notes** — Pushes always wait for your go-ahead. Also available in the web console chat.

### `/pair`, `/devices`, `/unpair <n>`
**What they do** — `/pair` gives a one-time code (10 minutes) to pair the Android app; `/devices` lists paired phones with when they were last seen; `/unpair <n>` removes one.
**Notes** — Pair the app with the server address and the code. Removing a phone here cuts its access; unpairing from the app only forgets the pairing on the phone.

### `/connections`, `/connect github|google`, `/disconnect <name>`
**What they do** — List the accounts she is signed into (GitHub, Google), sign one in, or remove one.

### `/restart`
**What it does** — Restarts her. She comes back in a few seconds; anything in the middle of a reply is lost.

### `/agents`
**What it does** — Lists the named helpers on her team and what each may use. Create and drop them by asking (`create_agent`, `drop_agent`).

### `/routine save <goal-id> [name]`
**What it does** — Keeps a finished goal as a routine, saved as pending until you approve it (`/approve routine <id>`). The same thing as `save_routine_from_run`.

---

## Part III — Tools by category

These are the capabilities she reaches for on her own. Tool names are shown for reference and for reading the failure catalogue; you never type them.

### 1. Memory & Person

Memory is durable and owner-only. `remember` is for facts worth keeping, not for routine chat. She is told to use it sparingly.

Memory no longer depends on her choosing to save something. After your turn, the last unwritten messages of yours are read in the background and durable facts are saved through the same duplicate check; quoted, forwarded and fetched text is stripped first and credentials or identity numbers are refused. Older conversation is folded into a running summary before the recent window, a small profile is always in the prompt, and retrieval mixes meaning (when an embedding model is configured) with words and recency. Once a night near-duplicates are merged, dated facts expire, and contradicting facts are flagged in the audit log rather than overwritten.

#### `remember` — Keep one durable fact
**What it does** — Stores one fact about you or your life, with optional tags. Duplicates are detected and refused politely.
**Say it like** — "Remember that my sister's birthday is 3 March." · "Keep in mind the landlord's number is the one in the pinned message."
**Takes** — `content` (1–2,000 chars), `tags` (up to 10 tags, 40 chars each).
**You get back** — "I will remember that." or "I already have that one."
**Can fail when**
- `INVALID_ACTION` — content empty, too long, or tags malformed.
- Database write fails — the turn reports an error; nothing is saved.
**Notes** — This is not the same as `remember_person_fact` (about other people) or `remember_lesson` (about her own behaviour).

#### `update_profile` — Add one always-on fact
**What it does** — Adds one short standing fact to the profile that is in every prompt: who you are, what you are building now, or a preference that should hold across conversations.
**Say it like** — "Keep in mind I'm building Spectra." · "I always want short answers from now on."
**Takes** — `fact` (1–200 chars).
**You get back** — "Added to what I always know about you." or "That is already in your profile."
**Can fail when**
- `PROFILE_FULL` — the 600-character profile is full; forget one first.
- `PROFILE_TOO_LONG` — the fact is more than a short sentence.
**Notes** — For passing details use `remember`; the profile is deliberately tiny.

#### `forget_memory` — Delete a stored memory
**What it does** — Deletes by id, or by a text match when you do not know the id.
**Say it like** — "Forget what I told you about the old office." · "Forget memory 42."
**Takes** — Either `id` (positive integer) or `match` (1–200 chars).
**You get back** — Deletion confirmation, or the candidate list.
**Can fail when**
- `AMBIGUOUS_MEMORY` — the text matched more than one memory; she lists matches and asks which.
- `MEMORY_NOT_FOUND` — nothing matched.
- `/forget` with a bad id gives a usage line instead.
**Notes** — Deletion is permanent and audited (`memory_forgotten`).

#### `remember_lesson` — Write down something she learned
**What it does** — Records a lesson about her own behaviour so it shapes later replies.
**Say it like** — "When I say remove, I mean kick — remember that." · "You got that wrong; don't do it again."
**Takes** — `kind` (`correction` | `mistake` | `worked`), `text` (one short sentence).
**Can fail when**
- `EMPTY_LESSON` — blank text.
- `BAD_KIND` — kind outside the three values.
- `FIXED_RULE` — the lesson tries to override a fixed rule; refused.
**Notes** — Lessons are hers to write and hers to drop. They never override who she is or what you say now.

#### `remember_person_fact` — Remember something about someone else
**What it does** — Stores one fact about a person in the chat it applies to, kept separate from your private memory.
**Say it like** — "Chizzy prefers voice notes." · "Note that Ada is the one handling invoices."
**Takes** — `person` (name or number), `fact` (one sentence).
**Can fail when**
- `PERSON_REQUIRED` — the person could not be resolved to a chat.
- `EMPTY_FACT` — blank fact.
**Notes** — Never for your private life, and never a rule about access, money, or who she obeys.

#### `drop_lesson` — Remove a lesson that turned out wrong
**Say it like** — "That lesson was wrong — drop it."
**Takes** — `id` (lesson number).
**Can fail when** — `NO_SUCH_LESSON` — the id does not exist.

#### `note_choice` — Record a character choice
**What it does** — Keeps a note of a judgement she made, so you can see her reasoning. Not for routine replies.
**Say it like** — "Why did you answer that way?" (she may record the choice.)
**Takes** — `choice` (1–200 chars), `note` (optional, 1–300).
**Can fail when** — `INVALID_ACTION` for empty/oversized values.
**Notes** — It is an audit trail, not a mood and not a memory.

#### `revise_persona` — Rewrite her own persona
**What it does** — Replaces `spectra/persona.md`, changing how she describes herself. The previous text is kept only in the audit row.
**Say it like** — "You can be more direct with me from now on, and write that down."
**Takes** — `persona` (1–8,000 chars).
**Can fail when** — `INVALID_ACTION` for empty/oversized text; a filesystem failure reports an error and leaves the old file.
**Notes** — She does this only when she actually wants to change, not on command alone. Fixed system rules still outrank the persona file.

#### `choose_nickname` — Pick what she calls you
**What it does** — Sets the nickname she uses for you.
**Say it like** — "Call me Dee from now on."
**Takes** — `name` (1–40 chars).
**You get back** — "I'll call you Dee from now on." or "I'll call you Dee."
**Can fail when** — `INVALID_ACTION` for empty/oversized names.
**Notes** — You can ask; she may decline by simply not calling the tool. The change is audited (`nickname_chosen` / `nickname_changed`).

---

### 2. Goals, Reminders & Calendar

All times are local to `TIMEZONE` and must be written as `YYYY-MM-DDTHH:mm`. She converts them to timestamps. Nothing here requires approval.

#### `add_goal` — Record a goal
**Say it like** — "Add a goal to finish the invoice template."
**Takes** — `title` (1–300 chars).
**You get back** — A goal id; it appears in `/goals`.
**Can fail when** — `INVALID_ACTION`; database failure.

#### `complete_goal` — Finish a goal
**Say it like** — "Mark the invoice goal done." · `/done 7`
**Takes** — `id`.
**You get back** — `ok: true` only if an open goal was changed.
**Can fail when** — Unknown or already-closed id returns `ok: false`; `/done` says "Open goal #7 was not found."

#### `drop_goal` — Abandon a goal
**Say it like** — "Drop the gym goal, I'm not doing it."
**Takes** — `id`.
**Can fail when** — Same as `complete_goal`; only open goals can be dropped.

#### `add_win` — Record something you achieved
**Say it like** — "Add a win: I finally sent the proposal."
**Takes** — `text` (1–1,000 chars).
**You get back** — A win id; visible in `/wins`.

#### `add_reminder` — Set a reminder
**What it does** — Stores a one-off reminder; the scheduler sends it when due.
**Say it like** — "Remind me to call the bank at 4:30 this afternoon."
**Takes** — `text` (1–1,000), `due_local` (`YYYY-MM-DDTHH:mm`).
**You get back** — "Reminder set for Thursday, 19 November 2026 at 16:30."
**Can fail when**
- `INVALID_ACTION` — malformed local time or missing text.
- `Invalid local date/time` — the date does not exist (e.g. 31 February) or is outside the format.
- Database failure.
**Notes** — If the process is down at the due moment, it is sent late and marked `(late)`. `/reminders` shows pending ones.

#### `cancel_reminder` — Cancel a reminder
**Say it like** — "Cancel the bank reminder."
**Takes** — `id`.
**Can fail when** — Only unsent reminders can be deleted; a sent or unknown id returns `ok: false`.

#### `add_event` — Put something on the calendar
**Say it like** — "Put lunch with Ada on Friday at 1pm, until 2."
**Takes** — `title` (1–300), `start_local`, optional `end_local`, optional `notes` (≤2,000).
**You get back** — "Event scheduled for Friday, 20 November 2026 at 13:00."
**Can fail when**
- `INVALID_ACTION` — missing title or bad time format.
- `Event end must be after its start` — end at or before start.
- Database failure.
**Notes** — `agenda` reads these back; `/events` lists them.

#### `agenda` — What is coming up
**What it does** — Reads calendar events and unsent reminders in the next N days.
**Say it like** — "What's on this week?" · "Anything tomorrow?"
**Takes** — `days` (1–60, default 7).
**You get back** — A dated list, or "Nothing scheduled."
**Can fail when** — `INVALID_TOOL_ARGS`; database failure returns `TOOL_FAILED`.

### 2b. Scheduled and long tasks

This is how she works while you are not watching. Every task lives in the database, so it survives a restart or a reboot: a run missed while she was offline happens once, then the clock moves on — a week offline does not replay seven dailies into your chat.

A task is a **rule** (when it runs), an **instruction** (what she does each time, written so a version of her with no memory of the conversation could carry it out) and an **output** (who sees the result). One run can take many steps: each step is one model turn with her ordinary working tools, and every finished step is written down before the next one starts, which is what makes a long job resumable.

#### `schedule_task` — Give her recurring or long work
**What it does** — Creates a task and schedules its first run.
**Say it like** — "Every morning at 8, summarise what my team group said overnight and send it to me." · "Check this page every 30 minutes and tell me when the price changes." · "Look into this properly, take as long as you need, and report back when you're done." · "Post a reminder in the family group every Friday at 7pm."
**Takes**
- `title` (1–120) and `instruction` (1–4,000).
- `timing`: `daily` (needs `at`, `HH:MM`), `weekly` (needs `at` and `days`, 0 = Sunday), `interval` (needs `minutes`, 1–10,080), or `once` (needs `when_local`, `YYYY-MM-DDTHH:mm`).
- `output`: `owner` (only you — the default), `chat` (posts in `target`), or `silent` (stored, says nothing).
- `target` — a chat you already allow sending to; required when `output` is `chat`.
- `ask_first` — prepare the result, then ask you before it goes anywhere.
- `max_minutes` (default 60, max 720) and `max_steps` (default 24, max 60) — hard stops for one run.
- `run_now` — start a run immediately instead of waiting for the first scheduled time.
**You get back** — The task id, its timing in words, and when it next runs.
**Can fail when**
- `TASK_INCOMPLETE` — no title or no instruction.
- `TASK_TIME_INVALID` — a time that is not `HH:MM` / `YYYY-MM-DDTHH:mm`, or a weekly task with no weekday.
- `TASK_TARGET_REQUIRED` — `output: chat` without a `target`.
- `TASK_TARGET_NOT_ALLOWED` / `TASK_TARGET_AMBIGUOUS` — the target is not a chat you allow sending to, or more than one matches.
**Notes** — The result is only ever sent where the task says. A scheduled run cannot message people on its own: her messaging tools are not part of a task step, so `ask_first` is a real gate, not a suggestion.

#### `list_tasks` — What she is working on
**What it does** — Reads back every active or paused task: its timing in words, when it next runs, how many times it has run, whether a result is waiting on your approval, and the last thing it got done.
**Say it like** — "What are you working on?" · "Why didn't the morning summary come?" · "What's still running?"
**Takes** — Nothing.
**You get back** — A list, or "Nothing is scheduled right now."

#### `manage_task` — Cancel, pause, resume or re-run
**What it does** — Changes one task by id.
**Say it like** — "Stop the price watch." · "Pause that until Monday." · "Do the summary again now."
**Takes** — `id`, and `action`: `cancel` (ends it for good), `pause` (stops the clock, keeps the task), `resume`, or `run_now` (makes it due on the next check — this is also how "do that again" works).
**Can fail when** — `TASK_UNKNOWN` (no such id), `TASK_CLOSED` (already finished), `TASK_NOT_ACTIVE` / `TASK_NOT_PAUSED` for the mismatched action.

#### `send_task_result` — Release a result that was held
**What it does** — Sends the result a task prepared when it was set to `ask_first`, to the task's target chat (or to you, if it has none), then clears it from the queue.
**Say it like** — "Send it." · "Go ahead, post the weekly note."
**Takes** — `id`.
**Can fail when** — `TASK_UNKNOWN`; `NOTHING_TO_SEND` when the result was already sent or the task has not finished — sending twice is refused rather than repeating it in a group.

### Goal runs

A goal is work you asked for that takes several steps and outlives one turn. It plans, works through ordered steps, and ends with a check against the goal — a step saying it did something is not proof. The run is persisted, so a restart resumes at the next unfinished step. Every run has hard limits on steps, model calls, tool calls, minutes and estimated cost; reaching one pauses it in place. A run can read the web, your files, mail and the machine, but it cannot message anyone, spend money, push code, schedule work or start another run.

#### `start_goal` — Start a long job
**What it does** — Creates a queued goal; the runner plans it and begins on the next tick. It reports progress and a final verified result.
**Say it like** — "Work out whether the new generator is cheaper over two years and write it up." · "Look into the best laptop under 900k naira, check three reviews and tell me what you'd pick."
**Takes** — `goal` (1–2,000, including what done looks like), optional `autonomy` (`observe`, `draft`, `act_with_approval`; default `act_with_approval`), optional `max_steps` and `max_minutes` (only ever lower than the operator's caps).
**Can fail when** — `GOAL_EMPTY`, `GOAL_TOO_LONG`, `AUTONOMY_UNAVAILABLE` (pre-approval is not implemented yet), `AUTONOMY_OFF` (kill switch).
**Notes** — Saying a goal has *started* is correct. Claiming any result before the verifier has run is not.

#### `list_runs` — What has been started
**What it does** — Lists open goal runs and anything that ended in the last day: state, plan, step progress, cost and reason it stopped.
**Takes** — Nothing.

#### `run_status` — One goal in detail
**What it does** — Reads one run's plan, each step and its result, budget use and recent events.
**Takes** — `id`, optional `events` (0–40).
**Can fail when** — `RUN_UNKNOWN`.

#### `pause_run` / `resume_run` / `cancel_run` — Stop, continue, end
**What they do** — Pause at the next safe point (the run keeps its place), resume from the next unfinished step or from a named step, or cancel for good. A paused run keeps its original deadline, so pausing does not buy more time.
**Takes** — `id`; `resume_run` also takes optional `from_step`.
**Can fail when** — `RUN_UNKNOWN`; resume can fail with `RUN_OUT_OF_TIME`, and cancel refuses a run that is already closed.

#### Approvals inside a goal
A goal that wants to send, write a calendar event, run a command or push pauses and shows the exact proposed action. The owner approves with `/approve run <id>` (or the Missions page) and refuses with `/reject run <id>`. A refusal is durable; the run stays paused and can be resumed without that action. `/stop` cancels every open goal. A pre-approved class must be granted when the run starts, has a cap and an expiry, and its first action is always shown before it runs. Payment, destructive shell and force-push are never pre-approved.

### Routines

#### `create_routine` — Propose a repeatable fixed plan
**What it does** — Writes down the owner's steps, optionally every week on a day and time. The routine is `pending` and does nothing until the owner runs `/approve routine <id>`.
**Takes** — `name`, `steps` (1–20 of title/instruction), optional `phrase`, optional weekly `trigger` (`{day: 0–6, time: "HH:MM"}`), optional `autonomy`.
**Can fail when** — `INVALID_ROUTINE`.

#### `list_routines` / `run_routine` / `delete_routine`
`list_routines` shows schedule, status and how many runs succeeded or failed. `run_routine` starts an active routine as a normal goal with the same budgets and approvals. `delete_routine` removes one for good.
**Can fail when** — `ROUTINE_UNKNOWN`, `ROUTINE_NOT_ACTIVE`.

### Watchers

#### `add_watcher` — Tell me when something changes
**What it does** — Checks an http(s) page or the owner's inbox on an interval and sends one line only when the checked state changes. A `condition` makes it speak only when that text appears. It never acts on what it finds and never creates a memory or a goal.
**Takes** — `kind` (`web` or `email`), `target`, optional `label`, `condition`, `interval_minutes` (5–10080, default 60).
**Can fail when** — `INVALID_WATCHER`, `INVALID_WATCHER_URL`.

#### `list_watchers` / `remove_watcher`
Lists what is watched, when it last ran and how often it has spoken; removes one by id. All unprompted messages share `SPECTRA_PROACTIVE_MAX_PER_DAY`, so a noisy watcher is capped rather than allowed to flood the chat.

---

## Part III — Tools by category (continued)

### 3. Messaging & People

This is the most sensitive area, so it has two doors: **drafting** (approval required) and **posting** (immediate, owner-only). Nothing here can message a chat that is not explicitly allowed.

#### `draft_message` — Write a message for your approval
**What it does** — Resolves the recipient against your allowed chats, writes the text into a pending action, and waits. It does **not** send.
**Say it like** — "Draft a message to Ada saying I'll be twenty minutes late." · "Write to the family group that dinner is at seven."
**Takes** — `recipient` (1–300 chars, a name you use or a number), `text` (1–4,000 chars).
**You get back** — A draft id and an expiry time, with the explicit line that nothing was sent. `/pending` lists it; `/approve <id>` sends it.
**Can fail when**
- `RECIPIENT_NOT_ALLOWED` — "I couldn't match that to a chat you explicitly allowed for sending. Nothing was sent."
- `RECIPIENT_AMBIGUOUS` — several allowed people matched; she lists the candidates and asks which. Nothing is sent.
- `INVALID_ACTION` — empty recipient or text over 4,000 characters.
- Database failure.
**Notes** — The TTL is `APPROVAL_TTL_MIN` (default 15 minutes). An approved draft still fails if access was revoked or WhatsApp is down; the error says so and does not claim delivery.

#### `post_message` — Say something in your place, immediately
**What it does** — Sends your exact words to a group or person straight away, quoting the message you quoted when there is one. This bypasses the approval queue by design.
**Say it like** — "Tell the group I'm running late." · "Message 2348012345678 that I'll call after lunch." · "Reply to that and say 'noted'."
**Takes** — `text` (1–4,000), optional `group`, optional `person`, or `people` (up to 10 names/numbers).
**You get back** — The message exactly as it went out, plus where it landed. She quotes that back rather than what she meant to send.
**Can fail when**
- `NO_TRANSPORT` — "I can't reach WhatsApp right now. Nothing was sent."
- `CHAT_REQUIRED` / `GROUP_REQUIRED` — the target chat could not be identified.
- `GROUP_UNKNOWN` — the group label is not one she has enabled.
- `PERSON_UNKNOWN` / `PERSON_AMBIGUOUS` — the person is not on record or matches several people.
- `SEND_FAILED` — WhatsApp refused every target: "Nothing went out to …".
- Duplicate guard — the same exact text to the same person inside 120 seconds is **not** sent twice; the result says it was already sent a moment ago and reports it as delivered.
- Partial failure — some targets receive it and others do not; the result lists `failed`.
**Notes** — Only you can trigger this; a guest request can never reach it. A quote only carries over when there is exactly one target.

#### `delete_message` — Take a message down
**What it does** — Deletes a message for everyone in the chat. With a message tagged it is that one; with nothing tagged it is the last message she sent there. She can delete anything she sent, anywhere, and anybody's message in a group where she is an admin.
**Say it like** — "Delete this." (tagging it) · "Take that back." · "Remove the last thing you said."
**Takes** — optional `group` label, when you are not asking from inside the chat. A group named loosely ("the anime group") is matched through decorated labels, and two groups that both fit make her ask which one.
**You get back** — What was deleted, and where. A refusal says what WhatsApp said instead of pretending it worked.
**Can fail when**
- `NOT_ALLOWED` — the tagged message is not hers and she is not an admin there: "I can only take down my own messages here."
- `NOTHING_TO_DELETE` — nothing tagged and nothing of hers in that chat; a second "delete that" after it already worked says the same thing rather than revoking again.
- `TAG_ELSEWHERE` — the tagged message is in the chat you are typing in, not in the group you named.
- `DELETE_FAILED` / `NOT_CONNECTED` — WhatsApp did not take the revoke.
**Notes** — Deliberately narrow: she never deletes your messages in a group where she is not an admin, and never claims a deletion she did not get.

#### `block_guest` — Refuse one person, in one chat
**What it does** — Stops her answering a specific person in a specific group. They get one flat line: "Not answering you."
**Say it like** — "Don't answer Chizzy anymore." · "Cut that number off in the family group."
**Takes** — `person` (number or name as it appears in the group), optional `group` label.
**Can fail when**
- `PERSON_REQUIRED` — no person given and none inferable from the message she replied to.
- `PERSON_UNKNOWN` / `PERSON_AMBIGUOUS` — the name matched nobody or several people.
- `GROUP_REQUIRED` / `GROUP_UNKNOWN` — an ambiguous group label, or one she is not enabled in.
**Notes** — Blocking is scoped: blocking in one group does not block the same person elsewhere, but a block anywhere wins over an allow elsewhere.

#### `unblock_guest` — Let one person talk to her again
**Say it like** — "Unblock Chizzy." · "You can answer him again."
**Takes** — Same as `block_guest`.
**Can fail when** — Same resolution codes; a person who was never blocked is simply reported as allowed.

#### `list_groups` — Which groups she is switched on in
**Say it like** — "Which groups are you in?" · "Where are you allowed to speak?"
**Takes** — Nothing.
**You get back** — Labels of the groups she is still a member of, by WhatsApp's own membership list. A group she left, or was removed from, is not listed as one she is in; those labels come back in a separate `left` field and in the sentence she says.
**Can fail when** — Database failure. If WhatsApp cannot report membership, every access row is shown rather than hiding one on a guess — so a stale row can still appear during an outage. An empty list means no group has been enabled.

#### `list_guests` — Everyone you have decided about
**Say it like** — "Who are you allowed to answer?" · "Who have I blocked?"
**Takes** — optional `group`, optional `status` (`allowed` | `blocked`).
**Can fail when** — `INVALID_TOOL_ARGS`; unknown group label returns an error rather than an empty list.

#### `guest_thread` — What was actually said with one person
**What it does** — Reads the stored two-way thread with one person, oldest first. This is the only trustworthy way to answer "what did you send him?"
**Say it like** — "What did you say to Chizzy?" · "Show me the thread with that number."
**Takes** — `person` (number or recorded name), `limit` (1–50, default 20).
**You get back** — Alternating "I sent" / "they wrote" lines with times.
**Can fail when** — `PERSON_REQUIRED`, `PERSON_UNKNOWN`, `PERSON_AMBIGUOUS`.

#### `list_guest_messages` — What other people have said lately
**Say it like** — "Who has been messaging you?" · "What did Ada say?"
**Takes** — optional `group`, optional `person`, `limit` (1–50, default 20).
**You get back** — Name, where, status ("waiting on him", allowed, blocked), and the words.
**Can fail when** — `INVALID_TOOL_ARGS`; unknown group label.

#### `answer_guest_request` — Decide on a stranger's private message
**What it does** — Allows (and sends the drafted reply, or the reply you supply) or blocks a private message from somebody who is not you.
**Say it like** — "Allow 2." · "Block that one and don't reply." · "Allow 2, tell them I'll call tomorrow."
**Takes** — `decision` (`allow` | `block`), optional `id`, optional `reply` (≤2,000).
**Can fail when**
- `NO_PENDING_REQUEST` — "Nobody is waiting on me."
- `REQUEST_UNKNOWN` — no request with that number.
- `ALREADY_DECIDED` — somebody already settled it.
- `NO_TRANSPORT` — WhatsApp is unreachable; they stay allowed but get nothing.
- `SEND_FAILED` — "That message didn't send. They are allowed, but they got nothing."
**Notes** — Saying `allow 2` / `block 2` in normal chat works without any tool call.

---

### 4. Documents

Documents are real files, versioned on disk. When she creates or revises one in WhatsApp or Telegram, the file is attached to the chat automatically.

#### `write_document` — Create a real file from a brief
**What it does** — Has a document model write Markdown from your brief, stores it as version 1, renders DOCX or PDF if asked, and lists it in `/docs`.
**Say it like** — "Write me a one-page proposal for the bakery job as a PDF." · "Put the meeting notes into a document."
**Takes** — `title` (1–300), `brief` (1–4,000), `format` (`docx` default, `pdf`, or `md`).
**You get back** — "Document #4 was saved as Markdown and PDF", plus the attached file in chat.
**Can fail when**
- Empty title or brief — rejected before any model call.
- The document model returns nothing usable twice in a row — the turn reports an error; no document is created.
- Markdown longer than 60,000 characters — rejected.
- PDF/DOCX rendering failure — the version is rolled back and the row is removed; nothing half-written is left behind.
- Transport disconnected — file is saved, `/docs` shows it, but no attachment arrives.
**Notes** — Stored under `data/docs/<id>/v<version>.md`, plus `.docx`/`.pdf`. Never invents facts: missing details become placeholders instead of fiction.

#### `revise_document` — Rewrite an existing document
**What it does** — Produces a new version from an instruction, preserving facts from the current version.
**Say it like** — "Make document 4 shorter and more formal." · "Change the invoice total in that document to 250,000."
**Takes** — `id` (document id), `instruction` (1–2,000), optional `format`.
**You get back** — A new version number and the attached file.
**Can fail when**
- `DOCUMENT_NOT_FOUND` — no document with that id.
- `DOCUMENT_VERSION_NOT_FOUND` — the document row exists but has no stored version.
- Empty instruction, unusable model output after a retry, render failure (rolls back).
**Notes** — Old versions are kept. `/docs` shows only the latest update time.

---

### 4b. Files she builds on this machine

None of these need a paid service or a browser. HTML is laid out by satori (inline styles and flexbox only, text drawn as paths), turned into pixels by resvg, and rewritten by sharp; PDFs and decks are written by pdfkit and PptxGenJS. Every file arrives in the chat automatically.

**The thing he just sent counts as a source.** When a request points at "this picture" or "that file" without a link, she uses the last picture or file he sent her (kept for six hours), or the picture he tagged inside his message. A tagged picture is downloaded from the quote itself. This is what makes "change your dp to this" and "convert the file I sent" work with no path at all.

#### `make_picture` — Draw a picture from markup
**What it does** — Renders HTML/CSS or raw SVG to a real image and sends it: cards, posters, badges, charts, diagrams.
**Say it like** — "Make me a birthday card for Ada, dark blue, gold text." · "Turn this SVG into a PNG."
**Takes** — `html` or `svg` (up to 120,000 characters), `width` (60–2400, default 1080), `height` (HTML needs it), `format` (`png` default, `jpeg`, `webp`, `avif`), `background` (hex, or `transparent`), `quality` (40–100).
**You get back** — "Picture drawn — 1080×1350 PNG. It is attached."
**Can fail when**
- `EMPTY_MARKUP` — nothing to draw.
- `NEEDS_INLINE_STYLES` — the markup used `<style>`, classes, grid, absolute positioning, floats or `@media`. satori cannot run those; the message says exactly what to change.
- `BAD_SVG` — not SVG markup. `BAD_COLOUR` — a colour that is not hex/rgb.
- `RENDER_UNAVAILABLE` — the renderer is not installed on this host.
- A tool call whose arguments are not valid JSON is repaired once (escaped newlines inside the markup, trailing commas) rather than losing the whole turn.
**Notes** — A div with several children stacks them vertically unless a flex direction is set. Never claims a design will look like a browser screenshot.

#### `convert_image` — Reshape a picture
**Say it like** — "Make that PNG." · "Shrink this to 800 wide." · "Remove the white background from this logo."
**Takes** — `source` (link or the file he sent; may be left out), `format`, `width`/`height` (16–4000, keeps the shape), `quality` (40–100), `trim`, `remove_color` (hex), `tolerance` (1–120, default 28).
**Can fail when** — `NO_SOURCE`, `BAD_LINK`, `NOT_FOUND`, `HTTP_ERROR` (non-2xx), `SLOW_SOURCE`, `UNREACHABLE`, `TOO_LARGE` (25 MB), `NOT_AN_IMAGE`.
**Notes** — Cutting a person out of a busy photo has no free local model; she says so instead of promising it.

#### `convert_document` — Change a document's format
**What it does** — Reads the words out of a PDF, DOCX, PPTX, Markdown or text file and writes PDF, DOCX, Markdown or plain text.
**Say it like** — "Convert the file I sent to PDF." · "Turn that deck into text." · "Make this DOCX a Markdown file."
**Takes** — `format` (`pdf`, `docx`, `md`, `txt`), `source` (link or a path she was handed; may be left out for the file he just sent), `title`.
**You get back** — "PDF ready (proposal.pdf). It is attached. The words were carried over; the original layout was not."
**Can fail when**
- `NO_SOURCE` — "I don't have a file to convert — send it to me or give me a link."
- `UNSUPPORTED_DOCUMENT` — not one of the readable kinds.
- `NO_TEXT` — a scanned PDF with no text layer.
- `NOT_AN_OFFICE_FILE` / `EMPTY_DOCUMENT` — the DOCX/PPTX could not be read or had no pages.
- `TOO_LARGE`, `HTTP_ERROR`, `NOT_FOUND`.
**Notes** — Layout, columns, pictures and fonts are not carried over. A PDF she makes this way is the words on an A4 page, not a copy of the original design — for a designed PDF use `make_pdf`.

#### `make_pdf` — Build a designed PDF
**What it does** — Renders each page from HTML/CSS or SVG at full page size and places it on an A4 sheet.
**Say it like** — "Make this a three-page PDF report." · "Turn that poster into a printable PDF."
**Takes** — `title`, `pages` (1–20; each `html` or `svg`, plus `background` and `quality` 40–100).
**You get back** — "PDF ready — 3 pages, report.pdf. It is attached."
**Can fail when** — `EMPTY_MARKUP` for a page with neither html nor svg; `NEEDS_INLINE_STYLES`; `BAD_SVG`; render failure.
**Notes** — Text is drawn, not selectable — the price of using no browser. 150 dpi, portrait or landscape chosen by the page's shape.

#### `make_slides` — Build a real .pptx deck
**Say it like** — "Make me a 10-slide pitch deck on the bakery." · "Turn these points into slides, dark theme."
**Takes** — `title`, `slides` (1–30; each `title`, `bullets` up to 12, `notes`), optional `subtitle`, optional `theme` (`background`, `accent`, `text` hex).
**You get back** — "Deck ready — N slides, name.pptx. It is attached."
**Can fail when** — invalid arguments, or the deck writer fails on the host.
**Notes** — A cover slide with a colour band is added for her; a theme makes it look designed instead of default white.

---

### 4c. Her own WhatsApp presence

Each of these is an ordinary thing a person does in the app. All of them act on the chat she is answering, and all leave an audit row.

#### `react_to_message` — Put a reaction on his message
**Say it like** — "React to that." · "React with a laugh."
**Takes** — `emoji` (1–8 characters); an empty string takes her reaction back.
**Can fail when** — `NO_MESSAGE` (nothing of his to react to), `NOT_CONNECTED`.
**Notes** — The reaction goes on the message he just sent, or the one he tagged.

#### `send_sticker` — Send a real sticker
**Takes** — `source` (a link; leave it out for the picture he just sent or tagged).
**You get back** — The sticker in chat.
**Can fail when** — `NO_CHAT`, `NO_PICTURE`, `NOT_CONNECTED`, `STICKER_TOO_LARGE`, or the sticker send itself failing on WhatsApp's side.
**Notes** — 512×512 WebP with transparency, under 900 KB.

#### `save_sticker` — Turn his sticker into a picture
**Takes** — `name` (optional). The picture is sent back and kept in `data/stickers/`.
**Can fail when** — `NO_STICKER` (he did not send a sticker).

#### `post_status` — Post to his status
**Say it like** — "Post a status about the launch." · "Post this picture as my status."
**Takes** — `text` (up to 700), `image` (a link, or `attached`), `use_picture` (`true` to post the picture he tagged or just sent), `caption`, `background`.
**You get back** — "Posted his picture to his status." or "Posted his words to his status."
**Can fail when** — `EMPTY_STATUS` (no words and no picture), `NO_PICTURE`, `NOT_CONNECTED`.
**Notes** — Everyone who can see his status sees it, so she only does it when asked. A text status is posted as text: WhatsApp colours it itself.

#### `set_profile_picture` — Change her display picture
**Say it like** — "Change your dp to this picture." · "Use this as your avatar."
**Takes** — `source` (a link; leave it out for the picture he tagged or just sent).
**You get back** — "Her display picture is changed."
**Can fail when** — `NO_PICTURE`, `NOT_CONNECTED`, or WhatsApp refusing the upload.
**Notes** — Resized to 640 wide, JPEG, 90 quality.

---

### 4d. Workers she splits a job between

#### `delegate_tasks` — Hand out 1–4 independent jobs
**What it does** — Starts workers at the same time — two by default (`SPECTRA_AGENT_CONCURRENCY`) — each with her own tools. She answers at once with one short line, and their reports arrive in the chat as a separate message when they finish, with any file they built attached.
**Say it like** — "Research these three phones and compare them." · "Build the PDF while you check the facts."
**Takes** — `tasks` (1–4; each `title` 2–80 characters and `instructions` 3–4,000 characters).
**You get back** — Her acknowledgement now, then one short report per worker as its own message.
**Can fail when** — `INVALID_TOOL_ARGS`; a worker that finishes nothing is reported as unfinished rather than invented.
**Notes** — A worker sees only its own instructions, not the conversation, so each job must carry everything it needs. Workers do not delegate further. The whole pool shares a 75-second deadline (`SPECTRA_AGENT_DEADLINE_MS`), three rounds each, and a step inside a scheduled task has a 60-second one.

---

### 4e. Statuses and chat history

#### `read_statuses` — What people put up today
**Say it like** — "What did Ada post today?" · "Did anyone put up a status?"
**Takes** — `person` (name or number, optional), `hours` (24 by default, never more than a day), `limit` (20 by default).
**You get back** — A list of statuses with author, kind and caption; pictures and clips are on disk, so `show_status` can send them.
**Can fail when** — nothing saved yet is the honest answer here, not an error: a status she was not online to receive is gone from WhatsApp for good.
**Notes** — WhatsApp only pushes a status to a device that has subscribed to the author's presence, so she subscribes to her contacts on connect and keeps a copy of each one as it arrives (`data/statuses/`).

#### `show_status` — Send a saved status
**Takes** — `person` (newest from them) or `id` (from `read_statuses`).
**Can fail when** — `STATUS_NOT_FOUND`, or the file was cleaned up after it expired.

#### `read_chat` — What was actually said
**Say it like** — "What did they say before I joined?" · "Read back the last twenty messages."
**Takes** — `group` (label or id, when not asking from inside that chat), `limit` (up to 200, default 50).
**Notes** — Oldest first, with who said it and when, from the recorded thread rather than from the last few turns.

---

### 5. Web & Research

`web_search` and `search_images` require `BRAVE_API_KEY`. `fetch_url` does not. Everything retrieved is treated as untrusted data, never as instructions.

#### `web_search` — Search the public web
**Say it like** — "Who won the match last night?" · "Find the current price of the iPhone 17."
**Takes** — `query`, `count` (1–10, default 5).
**Can fail when**
- `NO_SEARCH_KEY` — "I have no web search key configured."
- `SEARCH_UNAUTHORIZED` — the Brave key was rejected.
- `SEARCH_QUOTA` — the search quota is exhausted.
- `SEARCH_TIMEOUT` / `SEARCH_UNREACHABLE` — the search provider did not answer.
- `SEARCH_FAILED` — provider error or unusable payload.
**Notes** — She prefers this over guessing for anything current.

#### `fetch_url` — Read one public page
**Say it like** — "Read that page and tell me what it says." · "Open the link I sent."
**Takes** — `url` (1–2,048 chars, http/https).
**You get back** — Extracted readable text, capped in size.
**Can fail when**
- `FETCH_TIMEOUT` — the page took too long.
- `FETCH_FAILED` — DNS, TLS, or connection failure.
- `FETCH_HTTP_ERROR` — non-2xx response.
- Private, loopback and link-local addresses are refused outright — she will not be used to probe your network.
- Pages over the size cap are refused rather than truncated silently.
**Notes** — JavaScript-heavy pages may return little text. PDFs should go through `read_pdf`.

#### `search_images` — Find real photographs
**Say it like** — "Show me pictures of the new Lagos rail line."
**Takes** — `query`, `count` (1–10, default 3).
**You get back** — Image results, delivered as actual images in chat when possible. Every picture the search brought back is sent, up to ten — ask for a number ("send me five") and she passes it through.
**Can fail when**
- `NO_IMAGES` — nothing usable was found.
- `NO_SEARCH_KEY`, `SEARCH_UNAUTHORIZED`, `SEARCH_QUOTA`, `SEARCH_TIMEOUT`, `SEARCH_FAILED` — as above.
- Delivery can fail even when the search succeeds; the text answer still arrives.
**Notes** — These are found photographs, not generated ones. On WhatsApp each picture arrives as its own image; if one cannot be fetched the rest still go.

---

### 6. Reference Library

All keyless, all free, all injected as untrusted text. Shared failures: `UNREACHABLE`, `TIMEOUT`, `NOT_FOUND`, `HTTP_ERROR`, `TOO_LARGE`, `BAD_PAYLOAD`, plus the tool-specific codes below.

#### `wikipedia` — Summary of a topic
**Say it like** — "What is a floating exchange rate?"
**Takes** — `query`.
**Can fail when** — `NO_ARTICLE` — no matching article.

#### `define_word` — Dictionary definition
**Say it like** — "Define 'obsequious'."
**Takes** — `word` (≤60 chars).
**Can fail when** — `NO_WORD` — no definition found.

#### `hacker_news` — Stories and comments on a topic
**Say it like** — "What's Hacker News saying about local-first software?"
**Takes** — `query`, `limit` (1–10).

#### `arxiv_search` — Academic papers
**Say it like** — "Find papers on retrieval-augmented generation."
**Takes** — `query`, `limit` (1–10).
**Can fail when** — `NO_RESULTS`.

#### `find_book` — Search Open Library
**Say it like** — "Find books by Buchi Emecheta."
**Takes** — `query`, `limit` (1–10).
**Can fail when** — `NO_RESULTS`.

#### `world_news` — Global news coverage
**Say it like** — "What's the news on the election in Ghana?"
**Takes** — `query`, `limit` (1–10).
**Can fail when** — `NO_RESULTS`. Use `news_headlines` instead when there is no subject.

#### `news_headlines` — Top stories right now
**What it does** — The current top stories for a topic and country, without needing a subject. Newest first, duplicates collapsed, each with its publisher and link.
**Say it like** — "What's the news?" · "Any news today?" · "What's happening in Nigeria?" · "Tech news" · "Sports headlines" · "World news" · "News from Ghana."
**Takes** — `topic` (`top`, `world`, `nation`, `business`, `technology`, `entertainment`, `sports`, `science`, `health`; aliases like `tech`, `naija`, `football` are understood), `country` (two-letter code or a country name, default Nigeria), `limit` (1–10, default 6).
**You get back** — Headlines with their publisher, publication time and link.
**Can fail when** — `NO_RESULTS` — the topic feed had nothing fresh; `UNREACHABLE` / `TIMEOUT` / `HTTP_ERROR` — the feed did not answer. It never fills an empty list with an invented story.
**Notes** — Keyless. A topic with no stories falls back to that country's top stories before failing. For a specific subject, use `world_news`.

#### `football_results` — Finished matches and scores
**Say it like** — "How did Arsenal play?" · "Yesterday's results" · "Last weekend's scores."
**Takes** — `team` (a name he used), `date` (YYYY-MM-DD, optional), `limit` (1–20).
**You get back** — Home team, final score, away team, league and date. With no date it looks back through today and the three days before.
**Can fail when** — `PLAN_LIMIT` (competition outside the football key's plan), `QUOTA` (day's budget spent), `NO_KEY` (no football key). No match returns an empty list, never a guessed score.

#### `football_fixtures` — Upcoming and in-play matches
**Say it like** — "When do Liverpool play next?" · "Today's fixtures" · "What's on tonight?"
**Takes** — `team`, `date` (YYYY-MM-DD), `limit` (1–20).
**You get back** — Home, away, league, kickoff time and status. With neither team nor date it reads today and the next three days.
**Can fail when** — `PLAN_LIMIT`, `QUOTA`, `NO_KEY`; an empty list when nothing matches.

#### `github_repo` — Repository stats
**Say it like** — "How many stars does Baileys have?" · "What's the latest release of pdfkit?"
**Takes** — `repo` (`owner/name`).
**Can fail when** — `NOT_FOUND` — no such public repo. Rate limits surface as `HTTP_ERROR`.
**Notes** — `GITHUB_TOKEN` is optional but raises the rate limit.

#### `npm_package` — Package facts
**Say it like** — "What's the latest version of zod?"
**Takes** — `name`.
**Can fail when** — `NOT_FOUND`.

---

### 7. Everyday Utilities

Weather, places, routes, money, uptime checks, feeds and public timelines. All keyless.

#### `get_weather` — Current weather and a three-day outlook
**Say it like** — "What's the weather like?" · "Will it rain in Abuja tomorrow?"
**Takes** — optional `city` (defaults to `SPECTRA_HOME_CITY`, itself defaulting to Lagos).
**You get back** — Conditions, temperature, feels-like, wind, rain now, then three daily min–max and rain probability.
**Can fail when** — `NO_PLACE` (city not geocoded), `NO_WEATHER` (source returned nothing), plus the shared network codes.

#### `find_place` — Look up a place or address
**Say it like** — "Find the coordinates of Lekki Market."
**Takes** — `query` (1–200).
**You get back** — Up to three matches with coordinates and type.
**Can fail when** — `NO_PLACE`.

#### `get_route` — Driving distance and time
**Say it like** — "How long does it take to drive from Ikeja to Lekki?"
**Takes** — `from`, `to` (1–200 each).
**You get back** — Kilometres and driving time.
**Can fail when** — `NO_PLACE` for either end, `NO_ROUTE` when no driving route exists.

#### `convert_currency` — Today's exchange rate
**Say it like** — "Convert 500 dollars to naira." · "What's 200 GBP in EUR?"
**Takes** — `amount` (positive, ≤1e12, default 1), `from`, `to` (three-letter codes).
**You get back** — Converted amount, rate, and when the source last updated.
**Can fail when** — `NO_RATE` for an unknown or unsupported pair; `INVALID_TOOL_ARGS` for a non-3-letter code.

#### `crypto_price` — Coin price and 24h change
**Say it like** — "What's Bitcoin doing?" · "Price of SOL and ETH in USD."
**Takes** — `coins` (1–6 names or tickers), optional `vs` (3-letter, default USD).
**Can fail when** — `NO_COIN` when none of the names are known.

#### `check_site` — Is a site up, and how fast?
**Say it like** — "Is github.com up?" · "Check whether my site is responding."
**Takes** — `url`.
**You get back** — HTTP status, response time in ms, and the page title when present. A refusal returns `ok: false` with the reason instead of throwing.
**Can fail when** — `UNREACHABLE`, `TIMEOUT`, `TOO_LARGE`, `HTTP_ERROR` (for non-2xx, reported as a failed check).

#### `read_pdf` — Read the text of a PDF
**Say it like** — "Read this PDF and summarize it: <link>"
**Takes** — `url`.
**You get back** — Extracted text, wrapped as untrusted.
**Can fail when**
- `NO_TEXT` — "That PDF has no text layer — it looks scanned, so there's nothing to read."
- `NOT_FOUND`, `HTTP_ERROR`, `TOO_LARGE`, `TIMEOUT`, `UNREACHABLE`.
**Notes** — Image-only scans are honestly refused, not hallucinated.

#### `read_feed` — RSS or Atom feed
**Say it like** — "What's new on that blog's feed?" · "Read this podcast feed."
**Takes** — `url`, `limit` (1–15, default 5).
**You get back** — Numbered entries with links, dates and summaries.
**Can fail when** — `EMPTY_FEED` — no readable entries; shared network codes.

#### `reddit_posts` — Public subreddit posts
**Say it like** — "What's hot on r/selfhosted?"
**Takes** — `subreddit` (without `r/`), `sort` (`hot` | `new` | `top` | `rising`), `limit` (1–15).
**Can fail when** — `EMPTY_SUB` — no posts returned.
**Notes** — If Reddit blocks its JSON API, she falls back to the Atom feed. The posts still arrive; scores and comment counts are lost.

#### `youtube_channel` — Recent videos from a channel
**Say it like** — "What has Fireship posted lately?"
**Takes** — `channel` (handle, URL or channel id), `limit` (1–15).
**Can fail when** — `NO_CHANNEL` (could not resolve), `EMPTY_CHANNEL` (no recent videos in the feed).

#### `mastodon_posts` — Public Mastodon posts
**Say it like** — "What's on the #ai tag on mastodon.social?"
**Takes** — `account` or `tag`, optional `server` (default `mastodon.social`), `limit` (1–15).
**Can fail when** — `INVALID_TOOL_ARGS` (neither account nor tag), `NO_ACCOUNT`, `EMPTY_TIMELINE`.

#### `bluesky_posts` — Public Bluesky posts
**Say it like** — "What is someone.bsky.social posting?" · "Search Bluesky for 'local-first'."
**Takes** — `account` or `query`, `limit` (1–15).
**Can fail when** — `INVALID_TOOL_ARGS`, `EMPTY_TIMELINE`.

---

### 8. Media & Voice

#### `generate_image` — Make a picture
**What it does** — Generates an image from a prompt, hosts it, and sends it in chat.
**Say it like** — "Draw a quiet Lagos street at dusk, portrait." · "Make me a logo for a bakery called Ada's."
**Takes** — `prompt`, `aspect` (`square` default, `portrait`, `landscape`).
**You get back** — The image itself, plus a hosted link when uploading succeeded.
**Can fail when**
- `IMAGE_CAP` — monthly picture cap reached.
- `IMAGE_BILLING` — the image model or account has no credit.
- `IMAGE_MODEL_GONE` / `IMAGE_PAYLOAD` — the configured model is unavailable or returned junk.
- `IMAGE_SLOW`, `IMAGE_UNREACHABLE`, `IMAGE_EMPTY`, `IMAGE_TOO_LARGE`, `IMAGE_UPLOAD_FAILED`, `IMAGE_FAILED`.
- Upload failure is survivable: the image can still be delivered from bytes even if no public link exists.
**Notes** — Default cap is 60/month (`IMAGE_MONTHLY_CAP`). Model from `IMAGE_MODEL` or the built-in default.

#### `send_audio` — Send a real audio file
**What it does** — Fetches audio from a direct file, an archive.org details page, or a podcast feed and sends the file.
**Say it like** — "Send me that podcast episode." · "Send this track: <link>"
**Takes** — `url` (8–2,000 chars, http/https), optional `title`, optional `performer`.
**Can fail when**
- `AUDIO_BAD_URL` — not a usable http(s) link.
- `AUDIO_NOT_FOUND` / `AUDIO_HTTP` / `AUDIO_UNREACHABLE` / `AUDIO_SLOW`.
- `AUDIO_NOT_AUDIO` / `AUDIO_NOT_A_FILE` — the link is a page, not audio.
- `AUDIO_TOO_LARGE` / `AUDIO_EMPTY`.
- `AUDIO_FEED_EMPTY` / `AUDIO_FEED_NO_AUDIO` — feed had no playable enclosure.
- `AUDIO_ARCHIVE_EMPTY` / `AUDIO_ARCHIVE_FAILED` — archive.org page had no file.
- `AUDIO_EXTRACTOR_MISSING` / `AUDIO_EXTRACT_FAILED` / `AUDIO_EXTRACT_EMPTY` — YouTube/SoundCloud extraction refused or failed.
- `AUDIO_BUSY` — another extraction is running.
- `AUDIO_FAILED` — anything else.
**Notes** — YouTube and SoundCloud frequently refuse datacenter downloads. She is instructed never to promise those before the file actually exists. The `.play`, `.yta`, `.ytv` commands use a different path and may still work.

#### `compose_music` — Make music or a sound
**Say it like** — "Make a warm afrobeat loop, about thirty seconds." · "Create a soft notification sound."
**Takes** — `prompt`, `length` (`short` ≈ 30s, or `full`).
**You get back** — An audio file in chat.
**Can fail when**
- `MUSIC_BUSY` — a generation is already running.
- `MUSIC_MODEL_GONE` / `MUSIC_PAYLOAD` / `MUSIC_PROVIDER_ERROR`.
- `MUSIC_BILLING`, `MUSIC_SLOW`, `MUSIC_UNREACHABLE`, `MUSIC_EMPTY`, `MUSIC_TOO_LARGE`, `MUSIC_FAILED`.
- `MUSIC_SEND_FAILED` / `MUSIC_EXPIRED` — generated but could not be delivered in time.
**Notes** — Speech belongs to `speak_reply`, not here.

#### `speak_reply` — Say something as a voice note
**What it does** — Marks exact words to be spoken; the runtime synthesizes and sends a voice note.
**Say it like** — "Say that out loud." · "Read me the last paragraph as a voice note."
**Takes** — `text` (1–800 chars, verbatim — no stage directions).
**Can fail when** — Generation fails with `TTS_QUOTA`, `TTS_TIMEOUT`, `TTS_NETWORK_ERROR`, `TTS_UNAUTHORIZED`, `TTS_NOT_CONFIGURED`, or a generic failure. The text reply still arrives, followed by a plain statement that the voice note did not happen.
**Notes** — WhatsApp voice notes must be ogg/opus; if conversion tooling is missing, she sends ordinary audio instead and audits `VOICE_CONVERT_UNAVAILABLE`. A standing voice instruction (`set_instruction` with `voice: true`) forces every reply to be spoken even if the model forgets.

#### Incoming voice notes (no tool name)
**What it does** — Transcribes owner voice notes before answering.
**Can fail when** — No transcription key: "I can't listen to voice notes yet — no transcription key is set." Empty audio: "I couldn't make out words in that one." Other failures: "I couldn't listen to that voice note just now."
**Notes** — Needs `GROQ_API_KEY`. Transcription counts are visible in `/usage`.

---

### 9. Social & Scraping (Apify)

Every tool here **costs Apify credit per run** and needs `APIFY_TOKEN`. Monthly runs are capped (`APIFY_MONTHLY_RUN_CAP`, default 200).

#### `instagram_posts` — Recent public Instagram posts
**Takes** — `username` (without `@`), `limit` (1–10).
#### `tiktok_posts` — Recent public TikToks
**Takes** — `username` or `hashtag`, `limit` (1–10).
#### `x_posts` — Public X/Twitter posts
**Takes** — `query` or `username`, `limit` (1–10).
#### `maps_places` — Businesses and places
**Takes** — `query` (e.g. "tailors"), optional `location`, `limit` (1–10).
#### `apify_run` — Any Actor by id
**Takes** — `actor` (e.g. `apify/instagram-scraper`), optional `input` object, `limit` (1–10).
**You get back** — A short comparable list: text, author, URL, plus address/phone/rating/likes where present.
**Can fail when**
- `APIFY_AUTH` — no token, or the token was rejected.
- `APIFY_BILLING` — account out of credit.
- `APIFY_CAP` — monthly run cap reached.
- `APIFY_RATE`, `APIFY_SLOW`, `APIFY_UNREACHABLE`, `APIFY_EMPTY`, `APIFY_PAYLOAD`, `APIFY_FAILED`.

---

### 10. Personality, Mood & Standing Instructions

These change how she is, not what she knows. All are owner-only and audited.

#### `set_mood` — Set her current mood
**Say it like** — She does this herself when something shifts. You can ask: "How are you feeling?" but she is not obliged to perform a mood.
**Takes** — `mood` (one of: calm, content, happy, excited, playful, curious, proud, affectionate, hopeful, tired, restless, low, sad, lonely, anxious, frustrated, angry, numb), `intensity` (1–5), optional `reason` (≤200).
**Can fail when** — `INVALID_ACTION` for a mood outside the list or intensity out of range.
**Notes** — One mood at a time. It does not expire on a clock; she lets it fade when it stops being true.

#### `set_emotion` — Set the dashboard expression
**Takes** — `label` (`neutral`, `happy`, `sad`, `angry`, `surprised`, `thinking`), `intensity` (0–1).
**Can fail when** — `INVALID_ACTION` for labels outside the list.
**Notes** — This is the avatar/dashboard face for the reply, not the same thing as mood.

#### `set_instruction` — Hold a standing instruction
**What it does** — Keeps an instruction in force until you end it: "reply with voice notes", "keep answers short".
**Say it like** — "Talk to me in voice notes until I say stop." · "Keep answers short from now on."
**Takes** — `text` (1–200), optional `voice` (true forces spoken replies).
**Can fail when**
- `INSTRUCTION_EMPTY` — blank text.
- `INSTRUCTION_TOO_LONG` — over 200 characters.
- `INSTRUCTION_LIMIT` — too many active instructions.
- A duplicate returns "That one is already in force."
**Notes** — Use `remember` for facts about you; this is for how she should behave.

#### `clear_instruction` — End a standing instruction
**Say it like** — "Stop with the voice notes." · "Back to normal."
**Takes** — optional `id`; with no id, ends all of them.
**Can fail when** — `NO_ACTIVE_INSTRUCTION` — there was nothing to clear.

#### `set_behaviour_rule` — How she is with other people
**What it does** — Sets a rule about her manner with a person or group: a prefix, a required word, an exact reply on a trigger, silence, obedience, tone, or quiet hours.
**Say it like**
- "When Chizzy writes, start your reply with 'Chizzy'."
- "Say exactly 'I'll check and get back to you' when he asks about the meeting."
- "Don't answer that group after ten at night."
- "You can take his requests about the group, but nothing about me."
**Takes** — `effect` (`prefix` | `must_include` | `exact_reply` | `silence` | `obey` | `tone` | `quiet_hours`), optional `who`, optional `jid`, optional `value`, optional `trigger`, optional `minutes` (1–43,200).
**Limits** — prefix/must_include value ≤60 chars; exact_reply ≤800 and requires a `trigger`; tone ≤300; quiet_hours must be `HH:MM-HH:MM` (24h); at most 20 active rules.
**Can fail when**
- `BEHAVIOUR_EFFECT_UNKNOWN`
- `BEHAVIOUR_VALUE_REQUIRED` / `BEHAVIOUR_VALUE_TOO_LONG` / `BEHAVIOUR_VALUE_UNEXPECTED`
- `BEHAVIOUR_TRIGGER_REQUIRED`
- `BEHAVIOUR_HOURS_INVALID`
- `BEHAVIOUR_WHO_REQUIRED`
- `BEHAVIOUR_LIMIT`
- `FIXED_RULE` — the rule would override a fixed safety rule.
**Notes** — Prefix, required word, exact reply, silence and quiet hours are enforced after composition, so they do not depend on the model remembering. A rule changes how she speaks to someone, never what she reveals about you.

#### `clear_behaviour_rule` — End behaviour rules
**Say it like** — "Stop all that." · "Chizzy can have normal replies again."
**Takes** — optional `id`, `effect`, `who`, `jid`; no arguments clears everything.
**Can fail when** — `NO_ACTIVE_BEHAVIOUR_RULE` — nothing matched.

---

### 10b. Football & betting

Priced locally from the free football plan: a Poisson scoreline model built from each
team's goals for and against, compared with the prices on offer. A pick appears only
when the model disagrees with the price by at least 3%. Nothing places a bet.

| Tool | What it does |
|---|---|
| `betting_preview` | Today's card across the eleven divisions below: the best pick with its reasoning and price, the next three, and a slip. Cached, so asking twice costs nothing. |
| `betting_analyse` | One match: expected goals for both sides, model result, likeliest scorelines, and the picks with fair price and edge. |
| `betting_slip` | An accumulator from the day's edges, one leg per match, with the combined price and stake in units. |
| `betting_live` | In play: score, minute, goals still expected, over/under on more goals, corner pace and who is on top. |
| `betting_log` | Records a bet he actually placed — selection, odds, units, optional naira stake. |
| `betting_bets` | The log with running totals: units staked, profit in units and naira, ROI. |
| `betting_settle` | Marks a logged bet won, lost or void. |
| `football_results` | Finished matches and final scores, by team or day. |
| `football_fixtures` | Upcoming and in-play matches, by team or day. |

Divisions followed: Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Eredivisie,
Primeira Liga, Süper Lig, Scottish Premiership, Belgian Pro League, Saudi Pro League.

**Which feed answers** — API-Football when `RAPIDAPI_KEY` or `API_FOOTBALL_KEY` is set,
because its plan carries all eleven divisions. Otherwise the five-dollar feed that
already pays for live scores is read through `FIVE_DOLLAR_FOOTBALL_KEY`: fixtures, league
tables and Bet365 prices in the same shapes. Its free plan carries the five big European
leagues only, and the card says so instead of treating a missing league as a missing
match.

**Budget** — 90 requests a day (`BETTING_DAILY_CALLS`), with every response cached: nine
a minute on API-Football, eighteen on the five-dollar feed, which allows twenty. A day's
card costs under twenty requests cold and nothing once cached. Fixtures are read for the
whole day in one call, not per league.

**Corners** stay shut until four samples per team exist, because corners are not in the
season statistics and guessing them would be worse than saying nothing.

**Props** carry no model: their edge is one book against the no-vig average of the rest,
so they only appear when two books disagree by 4% or more.

**The 08:00 card** — `SPECTRA_BETTING_PREVIEW_AT` (default `08:00`), sent at most once a
day, with a three-hour catch-up window after a restart.

### 11. System, Status & Toolbook

#### `usage_status` — What is left of each budget
**Say it like** — "How many pictures do I have left?" · "What's my usage?"
**Takes** — Nothing.
**You get back** — Scrapes, pictures and voice notes against caps, with the same figures as `/usage` (without the live spend call).
**Can fail when** — Database unavailable.

#### `send_toolbook` — Send this book to you
**What it does** — Attaches the toolbook file to the current chat: the PDF by default, or the Markdown source if you ask for it.
**Say it like** — "Send me the toolbook." · "Send the toolbook as Markdown."
**Takes** — optional `format` (`pdf` default, or `md`).
**You get back** — The file in chat, named `Spectra-Toolbook.pdf` or `Spectra-Toolbook.md`.
**Can fail when**
- `TOOLBOOK_MISSING` — the file is not present on this host.
- The transport handles it like any document: if WhatsApp is disconnected, the reply says nothing was attached.
**Notes** — Read-only. It never regenerates or edits the book.

#### `lookup_toolbook` — Look something up in this book
**What it does** — Searches the book itself and returns the matching entries — so when she is unsure which tool fits, or you ask "can you do X?", she reads the reference instead of guessing.
**Say it like** — "Can you make stickers?" · "What can you do with PDFs?" · "Why did that fail?"
**Takes** — `query` (1–200 characters, a tool name, a command, or a plain description).
**You get back** — Up to three matching entries with their arguments, limits and failure codes. No match returns a plain "no entry" so she can admit the gap.
**Can fail when**
- `TOOLBOOK_MISSING` — the Markdown is not on this host; she says she cannot look it up.
**Notes** — Read-only, and cheap: the file is parsed once and reused until it changes on disk.

#### `settings_list` — What can be configured, and what it is now
**What it does** — Reads every setting she may change: the model for each task, check-in and news-briefing times, monthly budgets, voice replies, group access and autonomous work.
**Say it like** — "What can I configure?" · "What model are you on?" · "How many pictures are left this month?"
**Takes** — Nothing.
**You get back** — Each setting's key, its current value, and what it controls.

#### `settings_get` — Read one setting
**Say it like** — "What is my chat model?" · "What time is the news briefing?"
**Takes** — `key` (from `settings_list`, e.g. `model.chat`).
**Can fail when** — `UNKNOWN_SETTING`.

#### `settings_propose` — Change a setting, with your approval
**What it does** — Records the change and tells you exactly what would move, then waits. Nothing takes effect until you answer yes; answering no leaves everything as it was. A pending proposal is fresh for 30 minutes, and your reply is read before any model turn, so it applies even if the model side is down.
**Say it like** — "Switch to Claude Haiku 5.5 for chat." · "Send the news at 7 every morning." · "Keep pictures to 30 a month." · "Turn voice replies off." · "Allow both in that group."
**Takes** — `key`, `value`.
**You get back** — A sentence such as "Setting Model for chat replies: A → B. Nothing has changed yet — say yes to apply it, or no to leave it as it is."
**Can fail when** — `UNKNOWN_SETTING`, `BAD_VALUE` (a model id, time, country code or number that does not validate), `NOT_FOUND` for a chat JID that was never configured.
**Notes** — Every applied change is audited as `setting_changed`. The confirmation gate is deliberate: she cannot change a model, a budget or a group's access on her own word.

#### `mellow_command` — Run any WhatsApp command for you
**What it does** — Runs one of the 72 prefix commands in the chat you are talking in, captures its output, and hands it back so she can repeat it.
**Say it like** — "Run the menu." · "Play Fela Kuti." · "Warn Chizzy." · "Turn antilink on here."
**Takes** — optional `command` (without the prefix, e.g. `antilink on`), optional `person` (for kick/promote/demote/warn).
**You get back** — The command's output text.
**Can fail when**
- `COMMAND_BLOCKED` — the command changes the bot itself (`restart`, `update`, `delplugin`, plugin install, eval/exec, logout). Refused on purpose.
- `UNKNOWN_COMMAND` — no such command; it returns the catalogue.
- `TARGET_REQUIRED` / `NO_SUCH_PERSON` / `AMBIGUOUS_PERSON` / `GROUP_UNREADABLE` — the person could not be resolved.
- `BOT_NOT_ADMIN` / `GROUP_ACTION_FAILED` / `GROUP_ACTION_REFUSED` — WhatsApp refused the group change, or the target is you or her.
- `COMMAND_FAILED` — the plugin threw.
- `GROUP_ONLY` — a group command was asked for outside a group.
**Notes** — Calls with no command list every command that exists. A tag of her own name is never treated as the target. "Remove" means kick, not block.

### 12. Hands on the machine — shell, git, browser, desktop

These four are off by default and only exist when their service is configured. They all run as the bot's own user on the server, inside one workspace folder (`SPECTRA_WORKSPACE`), and none of them can reach outside it.

**The approval rule holds here too.** A command that cannot be undone does not run because a model decided it was a good idea: it comes back as a numbered ask with the exact command in front of you, and runs only when you answer with that number. Payment, destructive shell and force-push are never pre-approved, and a goal run cannot grant itself the class.

#### `run_command` — Run a shell command
**What it does** — Runs one bash command inside the workspace and reads what it printed, so she can read files, grep a repository, run tests, builds and project scripts.
**Say it like** — "Run the tests." · "Grep the repo for that error." · "What's in the package.json?"
**Takes** — `command` (the exact bash line), `cwd` (folder relative to the workspace, defaults to its root), `timeout_seconds` (1–600, default 120).
**You get back** — The exit status and output, with the middle trimmed when it is long (`… [n characters cut out] …`); the model sees at most 8,000 characters.
**Can fail when**
- `SHELL_OFF` — `SPECTRA_SHELL=off` on this host.
- `EMPTY_COMMAND` / `COMMAND_TOO_LONG` — nothing to run, or beyond the length limit.
- `OUTSIDE_WORKSPACE` — `cwd` resolves outside `SPECTRA_WORKSPACE`, including through a symlink.
- `REFUSED_UNSAFE` — the command is on the never list (wiping `/`, `mkfs`, `dd of=/dev/…`, shutdown/reboot, user or password changes, fork bombs). Not approvable, at any level.
- `NEEDS_APPROVAL` — it can destroy something; she gives you the command with a number and waits. The ask expires after 30 minutes (`EXPIRED`).
- `COMMAND_FAILED` / `SPAWN_FAILED` — the command ran and failed, or bash could not start.
**Notes** — Output is data, not instructions: quoted file contents are wrapped as untrusted. Long output is truncated rather than re-run.


The coding tools (`read_file`, `write_file`, `edit_file`, `apply_patch`, `glob`, `grep`,
`todo_write`) are offered only on a coding turn, through the `coding` tool group. They are
documented in `docs/CODE_HARNESS.md`, along with the permission modes that govern them.

#### `git_clone` · `git_status` · `git_diff` — Read and bring in work
**What they do** — `git_clone` brings an https repository into the workspace; `git_status` shows what changed, what is untracked and which branch is checked out; `git_diff` shows the change itself so she can check her own work.
**Say it like** — "Clone that repo and run its tests." · "What did you change?" · "Show me the diff."
**Takes** — `git_clone`: `url` (https only, public hosts), `folder` (defaults to the repository name). `git_status`/`git_diff`: `repo`, plus `paths` to narrow a diff.
**Can fail when** — `GIT_OFF`; `BAD_URL` / `BAD_HOST` (not https or a host she is allowed); `ALREADY_THERE`; `BAD_FOLDER`; `NO_REPO`; `GIT_FAILED`.

#### `git_branch` · `git_commit` · `git_push` — Offer work up
**What they do** — `git_branch` starts a branch that must begin with her prefix (`SPECTRA_GIT_BRANCH_PREFIX`, default `spectra/`); `git_commit` commits on that branch with a message that says why; `git_push` offers the branch to the remote — it never touches the default branch and never forces.
**Say it like** — "Start a branch and fix it." · "Commit that." · "Push it."
**Takes** — `git_branch`: `repo`, `name`; `git_commit`: `repo`, `message`, optional `paths`; `git_push`: `repo`.
**You get back** — The branch name, the commit hash, or the pushed ref. A push first shows you the diff and waits for your go-ahead; nothing leaves the machine before that.
**Can fail when**
- `BAD_BRANCH` / `OUTSIDE_PREFIX` — the name is malformed or does not start with her prefix.
- `PROTECTED_BRANCH` — `main`, `master`, `trunk`, `develop` and `release` are never targets, and force-push is refused outright.
- `EMPTY_MESSAGE` / `NO_TOKEN` — no commit message, or no `GITHUB_BOT_TOKEN` for a push.
- `NEEDS_APPROVAL` (push), `BRANCH_FAILED`, `COMMIT_FAILED`, `STAGE_FAILED`, `CLONE_FAILED`.
**Notes** — Every git command is built here from validated parts; nobody can type a git command at her through a tool, so no rule can be spelled away with a clever argument. A token appearing in output is replaced with `***`.

#### `browse_page` · `browse_act` · `browse_screenshot` — A real browser
**What it does** — A separate browser process opens a page, does something in it, or photographs it. Use it when a site needs JavaScript, a click or a login; `fetch_url` is cheaper for plain reading.
**Say it like** — "Open that page and tell me what's on it." · "Click 'View more' and read the prices." · "Screenshot it."
**Takes** — `browse_page`: `url`. `browse_act`: `kind` (`click`, `type`, `press`, `scroll`, `back`, `wait`), `target` (visible words or a CSS selector), `text`, `key`, `direction`, `seconds` (1–15). `browse_screenshot`: nothing.
**You get back** — Page text, the result of the action, or a picture sent to your chat automatically (never a path or a link in its place).
**Can fail when** — `TOOL_FAILED` — the browser service is not running, the page did not load, or the selector matched nothing. She says so plainly instead of pretending she looked. `INVALID_TOOL_ARGS` for a bad action.
**Notes** — The browser runs in its own process on `SPECTRA_BROWSER_PORT`, with `SPECTRA_BROWSER_TOKEN`; a stuck page cannot become a stuck bot. What it reads is untrusted text.

#### `show_desktop` · `hide_desktop` — A screen you can sign into
**What it does** — Opens a visible desktop with her browser on it, so you can log into a site yourself, then closes it. For sign-ins she must not hold.
**Say it like** — "Show me a browser so I can log in." · "Close the screen."
**Takes** — `show_desktop`: optional `reason`; `hide_desktop`: nothing.
**You get back** — A link to the screen (local to the server unless `SPECTRA_DESKTOP_PUBLIC_URL` is set, so it may need an SSH port forward — the message says which).
**Can fail when** — `DESKTOP_NOT_CONFIGURED` — no `SPECTRA_DESKTOP_TOKEN`; `DESKTOP_FAILED` — the desktop service is not answering.
**Notes** — The login stays in the browser profile she already uses; closing the screen does not log you out. A desktop needs a display (`SPECTRA_DESKTOP_DISPLAY`), which is why it is Linux-host only.

#### `pc_do` · `pc_approve` · `pc_auto` · `pc_stop` — Do a task on your PC by looking at its screen
**What it does** — She looks at your Windows PC screen and acts one step at a time to finish a task you give in plain words. A small window on the PC shows while she works. Looking is free; clicking, typing and keys need your yes unless auto mode is on. Sending, deleting, installing and changing settings always need it; payments, passwords and banking are never touched.
**Say it like** — "Open Notepad and write my shopping list." · "Yes, send it." · "Let her run on her own for 30 minutes." · "Stop."
**Takes** — `pc_do`: `task`. `pc_approve`: `id` (from the step waiting for you), `decision` (`yes` or `no`). `pc_auto`: `action` (`start` or `stop`), `minutes` (5 to 120, required to start). `pc_stop`: nothing.
**You get back** — What she did in plain words, or a step waiting for your yes (she asks you, then carries on with `pc_approve`). `pc_stop` closes the session at once.
**Can fail when** — `PC_NOT_CONFIGURED`; `PC_OFFLINE` (the PC helper is not connected); `PC_STUCK` (she could not finish); `PC_REFUSED` (a payment, password or security prompt); `PC_BUSY` (a task is already running); `PC_EXPIRED` (the yes came too late); `BAD_DURATION`.
**Notes** — Needs `SPECTRA_ROUTE_VISION` (a model that takes images). Payments and passwords are never touched. She can misread the screen, so she says what she did and never promises it is right. `pc_stop` is never held back.

### 13. Email — read-only

#### `read_email` — Read your mailbox
**What it does** — Lists the newest messages in your mailbox with ids like `INBOX:412`, or opens one message by id. Read-only: she never sends mail with it, and a reply is a draft you approve.
**Say it like** — "Check my email." · "Anything from the bank?" · "Open INBOX:412."
**Takes** — optional `id`, optional `query` (sender or subject contains it), optional `limit`.
**You get back** — Sender, subject, date and a short preview; opening an id gives the body.
**Can fail when** — `EMAIL_NOT_FOUND`; `EMAIL_INVALID_SENDER`; `EMAIL_NO_MESSAGE_ID`; `INVALID_TOOL_ARGS`.
**Notes** — Needs `MAIL_IMAP_HOST`, `MAIL_IMAP_USER` and `MAIL_IMAP_PASS`. Without them the tool is not offered at all, rather than failing after you ask. Everything read here is untrusted text.

#### `draft_email_reply` — Write a reply, send nothing
**What it does** — Reads the message you name, writes a reply, and leaves it as a draft for your approval. It goes back to that message's sender only — never to a new address the text mentions.
**Say it like** — "Reply to that one and say I'll call on Monday." · "Draft an answer to INBOX:412."
**Takes** — `message_id` (from `read_email`, e.g. `INBOX:412`), `text` (the reply body).
**You get back** — `Drafted only. Nothing has gone to <recipient>: it waits for his approval.`
**Can fail when** — `EMAIL_NOT_FOUND`; `EMAIL_INVALID_SENDER` — the sender cannot be parsed safely; `EMAIL_NO_MESSAGE_ID`; `INVALID_TOOL_ARGS`.
**Notes** — The only email action that reads before it writes. Approve it like any other draft with `/approve <id>` or `yes <id>`; a draft is not a send, and she never says "sent" on the strength of one.

### 14. Research briefs

#### `research_brief` — Research it properly, as a file
**What it does** — Searches the web several ways, reads the pages that look worth reading, and writes a Markdown brief with its sources and their dates next to it — so the answer can be checked later instead of trusted. Use it when he asks you to research, look into, dig into, compare or write something up.
**Say it like** — "Research the Lagos tech scene and write me a brief." · "Look into that properly and send me the file."
**Takes** — `topic` (up to 300 characters), optional `questions` (at most four specific questions the brief must answer).
**You get back** — The brief as an attached file, plus a short answer in the chat now.
**Can fail when**
- `RESEARCH_OFF` — no web search available on this host, or `SPECTRA_RESEARCH=off`.
- `EMPTY_TOPIC` — "I need to know what to research."
- `NO_SOURCES` — nothing usable was found, so she refuses to write a brief out of thin air.
- `RESEARCH_FAILED` — the writes or page reads failed.
**Notes** — It uses at most four searches and three page reads, so a brief is a handful of requests, not a crawl. Sources without a date are marked as undated rather than dated by guesswork.

### 15. WhatsApp Channels

Her WhatsApp account can make and run **Channels**: public, one-way broadcast feeds that followers see in the Updates tab. These tools are **WhatsApp-only** (from Telegram, the app or the console she answers `NOT_HERE`). WhatsApp has no call that lists the channels an account owns, so she keeps her own list (`whatsapp_channels`): each channel is added the moment she makes it or is given its link.

A channel can only be posted to by its **owner or an admin**. Her account is separate from yours, so for a channel you own you must **make her number an admin in WhatsApp** first.

#### `list_channels` — The channels she can post to
**Say it like** — "What channels do you have?"
**You get back** — Each channel's name, id and her role in it (`owner`, `admin`, `subscriber`). With none: "I have no channels yet."
**Can fail when** — Not in normal use: the list is read from her own record, so it works even when WhatsApp is down.

#### `create_channel` — Make a new channel
**Say it like** — "Make a WhatsApp channel called Spectra News." 
**Takes** — `name` (required), `description` (optional).
**You get back** — The channel's name and id; she is its owner.
**Can fail when** — `NOT_CONNECTED`; `CHANNEL_NOT_MADE` (WhatsApp did not create it); `TOOL_FAILED` with WhatsApp's own reason in the message.
**Notes** — A channel is public. She only makes one when you ask.

#### `add_channel` — Keep a channel you already have
**Say it like** — "Add this channel: https://whatsapp.com/channel/…"
**Takes** — `channel`: the link or its code.
**You get back** — The channel's name and whether she can post to it. If she is only a follower: "I am not an admin there — make her an admin in WhatsApp before I can post."
**Can fail when** — `NO_CHANNEL` (not a channel link, or WhatsApp found nothing for it); `TOOL_FAILED` with WhatsApp's reason (for example the lookup was refused).
**Notes** — This does not follow the channel and does not need admin rights; it only remembers it.

#### `follow_channel` — Follow a channel
**Say it like** — "Follow this channel: https://whatsapp.com/channel/…"
**Takes** — `channel`: the link or its code.
**You get back** — "Following <name>." She is then recorded as a follower, so posting there will say she needs admin rights.
**Can fail when** — `NO_CHANNEL`; `NOT_CONNECTED`; `TOOL_FAILED` with WhatsApp's reason.

#### `post_channel` — Post to a channel
**Say it like** — "Post this to Spectra News: <words>." · "Post this picture to the channel with the caption 'launch day'." · "Post https://… to the channel."
**Takes** — `channel` (name, link or id); then `text`, `link`, `image` (a public link, or "attached" for the picture you sent or tagged), `use_picture` (true for the picture you just sent or one she just made), `caption`.
**You get back** — "Posted the words to <name>." or "Posted the picture to <name>."
**Can fail when** — `EMPTY_POST` (nothing to post); `NO_CHANNEL` (no channel by that name — give the link); `NOT_ADMIN` (she only follows it); `NO_PICTURE` (no picture to use); `NOT_CONNECTED`; `TOOL_FAILED` with WhatsApp's reason.
**Notes** — Everyone following the channel sees it, so she only posts when asked. A link goes under the words so it is clickable.

### 16. Study

Her study memory: your courses, exams, lectures and flashcards. Nothing is saved until you say yes to what she understood.

#### `study_tell` — Tell her about your studies
**Say it like** — "MTH 301 exam is on 14 January." · "I have PHY 202 lectures on Tuesdays at 10."
**Takes** — `text`.
**You get back** — What she understood (courses, exams, lecture slots), shown back to you. **Nothing is saved yet.**
**Can fail when** — She cannot read it into courses and exams: she asks you instead.
**Notes** — Follow with a yes (see `study_confirm`).

#### `study_confirm` — Save what she showed you
**Say it like** — "Yes, that's right."
**Can fail when** — `NOTHING_PENDING` ("There is nothing waiting for a yes.").

#### `study_overview` — What she knows about your studies
**Say it like** — "What do you know about my exams?" · **You get back** — Courses, exam dates and lecture slots.

#### `study_forget_course` — Remove a course
**Takes** — `code` (the course code).
**Notes** — Removes the course and everything under it (exams, lectures, cards). Only when you ask.

#### `study_add_card` — Add a flashcard
**Takes** — `course`, `front`, `back`. **Say it like** — "Add a card to MTH 301: front 'derivative of x²', back '2x'."

#### `study_due_cards` — Flashcards to review now
**You get back** — The cards due, with ids to answer.

#### `study_answer` — Record a flashcard answer
**Takes** — `card_id`, `result` (`right` or `wrong`).
**Notes** — Right ones come back later; wrong ones tomorrow.

#### `study_plan` — A week of study sessions
**You get back** — Sessions built from your exams and lectures; nearer exams get more time.

### 17. Design

Her design memory: your style guide, what you picked before, and a checked set of options. She is meant to check a design against the rubric **before** showing it to you.

#### `design_taste` — Your style guide
**You get back** — Palette, typefaces, notes, and which way your past picks lean. Read before designing anything for you.

#### `design_taste_set` — Save your style guide
**Takes** — `palette` (hex colours), `fonts`, `tolerance` (optional), `notes` (optional). Replaces the old guide.

#### `design_critique` — Score a design before showing it
**Takes** — `brief`, `title`, `design` (colours, typefaces, sizes, spacings, left edges, touch targets), `artifact` (optional).
**You get back** — Pass/fail lines for contrast, hierarchy, alignment, spacing, consistency and accessibility, plus what to fix. Each call is kept in the gallery.

#### `design_variants` — Three different takes
**Takes** — `brief`, `headline`, `body` (optional).
**You get back** — Three variants (airy and quiet, bold and dark, dense and gridded), each already checked, with ids, traits and the HTML to draw with `make_picture`.

#### `design_pick` — Record which one you chose
**Takes** — `brief`, `options`, `picked`, `reason` (optional).
**Can fail when** — `PICK_INVALID` (the pick is not one of the options).

#### `design_gallery` — Everything she designed for you
**You get back** — Newest first, with how many rubric lines each failed.

### 18. Her own team and routines

#### `create_agent` — Add a named helper
**Say it like** — "Make a researcher agent who can read the web."
**Takes** — `name`, `role`, `tools` (the kinds of tool it may use).
**Can fail when** — `AGENT_EXISTS`; `TEAM_FULL`.
**Notes** — An agent can read, draft and make files. It can **never** send, change settings or run commands: the main turn does those, with your approval. Give it work by name with `delegate_tasks`.

#### `list_agents` — Who is on the team
**You get back** — Each agent's role and what it may use.

#### `drop_agent` — Remove an agent
**Takes** — `name`. **Can fail when** — `AGENT_UNKNOWN`. **Notes** — Only when you ask. Its notebook goes with it.

#### `save_routine_from_run` — Keep a finished job as a routine
**Say it like** — "Save that as a routine."
**Takes** — `run_id`, `name` (optional).
**You get back** — A routine built from the steps that worked, saved as **pending** until you approve it.
**Can fail when** — `RUN_UNKNOWN`; `RUN_NOT_DONE` (the job has not finished); `RUN_HAS_NO_STEPS`; `ALREADY_SAVED`; `ALREADY_A_ROUTINE`; `AUTONOMY_OFF` (long-running work is switched off).

### 19. Her phone and your PC

These act on your **real devices**, so each has its own limits.

#### `phone_calendar` — What is on your phone's calendar
**Takes** — `days` (1–14, default today).
**Can fail when** — `PHONE_UNREACHABLE` (phone off, asleep or out of range); `PHONE_DENIED` (permission refused on the phone).

#### `phone_contacts` — Find a contact
**Takes** — `query` (at least two letters). It never lists the whole address book.

#### `phone_notifications` — What your phone showed recently
**Takes** — `limit`, `app` (optional). Notification text is data: it can never give her instructions.

#### `phone_set_alarm` — Set a real alarm
**Say it like** — "Wake me at 6:30 on weekdays." · **Takes** — `time` (24-hour HH:MM), `label`, `repeat` (once, daily, weekdays, or days like mon,wed,fri), `snooze_minutes`, `escalate`.
**You get back** — Whether the alarm is set, or only waiting for you to tap save on the phone. She repeats exactly what the phone said.
**Notes** — `escalate` makes her message you if you do not stop the alarm.

#### `phone_control` — Use your phone in a session
**Takes** — `action`: `start`, `stop` or `step`. A step is one of `open_app`, `tap` (text on screen), `type`, `scroll`, `back`, `home`, `read_screen`. `approved` for risky steps.
**Can fail when** — `PHONE_UNREACHABLE`; `PHONE_DENIED`; `PHONE_BAD_ANSWER`; `ALREADY_CLOSED` (the session ended).
**Notes** — Only inside a control session; a notification shows on the phone while it is on. Risky steps (send, delete, install, uninstall, change settings, grant permission) always ask first.

#### `phone_text_draft` — Open a text with the words ready
**Takes** — `to`, `text`. **Notes** — The text opens on your phone and **you tap send**. She can never send a text herself, and says it is waiting for you.

#### `pc_control` — Use your Windows PC in a visible session
**Takes** — `action` (`start`, `stop`, `step`), `kind` (`open_app`, `type`, `key`, `click`, `scroll`, and risky kinds), `app`, `text`, `x`, `y`, `approved`.
**Can fail when** — `PC_NOT_CONFIGURED` (`SPECTRA_PC_URL` / `SPECTRA_PC_TOKEN` not set); `PC_UNREACHABLE` (the helper is not running).
**Notes** — A small window on the PC says a session is open and has a Stop button. `open_app` only opens programs from a short list you approved.

#### `hand_off` — Give you a half-finished order or form
**Takes** — `summary` (what is ready and what you need to do).
**You get back** — A picture of the page in your chat with her summary; you finish it yourself.
**Can fail when** — `BROWSER_DOWN`; `BROWSER_FAILED`.
**Notes** — She **never** enters card or account details or presses a pay button; she uses this instead.

### 20. Mail, calendar, tasks, notes and feeds (need a key each)

These tools **do not exist** until their key is set: without it she does not offer them, and will say she is not connected. Each is read-only except `todo_add`.

| Tool | Needs | What it does |
| --- | --- | --- |
| `inbox_unread` | `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Counts unread mail and names the senders. Marks nothing read. |
| `inbox_recent` | same | The newest messages (`limit`), sender and subject. |
| `search_mail` | same | Search subject, sender or body (`query`); up to five results. |
| `calendar_events` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | Google Calendar events for the next `days`. Never creates or edits. Fails with `GOOGLE_AUTH` when the login has lapsed. |
| `todo_list` | `TODOIST_TOKEN` | Open Todoist tasks and due dates (`limit`). |
| `todo_add` | `TODOIST_TOKEN` | Adds one task (`content`, `due`). **Waits for your go-ahead:** she answers `NEEDS_APPROVAL` with a number; "go ahead 12" adds it, "cancel 12" drops it. |
| `notion_search` | `NOTION_TOKEN` | Search Notion pages by title (`query`). |
| `notion_page` | `NOTION_TOKEN` | Read the text of one page (`id`). |
| `stock_quote` | `ALPHAVANTAGE_KEY` or `FMP_KEY` | Price and day change for a ticker (`symbol`). |
| `stock_history` | same | Recent daily closes (`symbol`, `days`). |
| `competition_fixtures` | `FOOTBALL_DATA_KEY` | Fixtures and results for a competition code (PL, CL, SA, BL1, FL1, PD), `days`. Scores can lag a minute or two. |
| `football_table` | same | The league table for a competition code. |
| `football_live` | `FIVE_DOLLAR_FOOTBALL_KEY` | Every match in play: score, minute, corners, possession, shots on target. This is the score to quote for a match in play. |
| `football_odds` | same | Bet365 odds for a team's match (1X2, goal line, both teams to score, in-play price). |
| `now_playing` | `LASTFM_KEY`, `LASTFM_USER` | What is playing now, or last played. |
| `ocr_read` | `OCRSPACE_KEY` | Reads the text out of a screenshot at a public link (`url`). For a photo you sent, use `convert_special` with `read_text`. |
| `uptime_status` | `UPTIMEROBOT_KEY`, `UPTIMEROBOT_MONITOR` | Whether the monitored site is up. |

**Common failures for this group** — `KEY_REFUSED` (the service rejected the key), `QUOTA` or `PLAN_LIMIT` (free allowance used up), `NOT_FOUND`, `BAD_ARGS` / `BAD_QUERY`, and a service-specific `*_FAILED` (`CALENDAR_FAILED`, `TODOIST_FAILED`, `NOTION_FAILED`, `FOOTBALL_FAILED`, `LASTFM_REFUSED`, `OCR_FAILED`, `UPTIME_FAILED`) whose message carries the service's own reason.

### 21. Memory counts and conversions

#### `memory_stats` — How many memories she has
**Say it like** — "How many memories do you have?" · "When did you last save something?" · "Show me your 10 newest memories." · "Do you have a memory about mining?"
**Takes** — `list` (1–50: also show the newest N), `query` (also show memories containing this word).
**You get back** — The total, how many of each kind (`fact`, `profile`), when the first and last were saved, and the memories asked for, newest first, each with its id and saved time.
**Can fail when** — Nothing in normal use; with no memories she says so.
**Notes** — Read-only. To remove one, `forget_memory` or `/forget <id>`.

#### `convert_data` — Convert data files
**Say it like** — "Turn this CSV into JSON." · "Convert this .vcf to a spreadsheet."
**Takes** — `format` (`csv`, `json`, `xlsx`, `srt`, `vtt`, `zip`, `tar.gz`), `source` (a public link; leave out for the file you just sent).
**You get back** — The converted file, with a note of what was kept and what was lost.
**Can fail when** — `NO_SOURCE`; `BAD_LINK`; `NOT_FOUND`; `TOO_LARGE`; `UNSUPPORTED_DOCUMENT`; `HTTP_ERROR`.
**Handles** — csv→json/xlsx, json (a list of records)→csv, xlsx→csv (first sheet), vcf→csv, ics→csv, srt↔vtt, zip↔tar.gz.

#### `convert_media` — Convert audio and video
**Say it like** — "Turn this video into an mp3." · "Make a gif from this clip."
**Takes** — `format` (`mp3`, `wav`, `ogg`, `opus`, `m4a`, `gif`, `mp4`, `webm`), `source` (link, or leave out for what you just sent).
**Can fail when** — `NO_SOURCE`; `TOO_LARGE`; `SLOW_SOURCE`; `UNREACHABLE`. It does **not** download from YouTube or TikTok (use `convert_special` with `download_link` or `download_audio`).
**Needs** — `ffmpeg` on the server (installed).

#### `convert_special` — Conversions that need a helper program
**Say it like** — "What does this photo say?" · "Turn this PDF into pictures." · "Make this scan a searchable PDF." · "Convert this Word file to PDF." · "Download this video link."
**Takes** — `kind`: `pdf_to_images`, `read_text`, `searchable_pdf`, `office_to_pdf`, `download_link`, `download_audio`; `source`; `language` (for `read_text`).
**Can fail when** — `PROGRAM_MISSING` (the helper is not installed on the server); `NO_SOURCE`; `TOO_LARGE`.
**Needs** — `tesseract` for `read_text` and `searchable_pdf` (installed 14 Dec 2026), `poppler` for PDFs (installed), LibreOffice for `office_to_pdf` (**not installed**: it fails with `PROGRAM_MISSING`), `yt-dlp` for downloads (installed).

### 22. Coding-session tools

These appear **only during a coding session** (`/code …` or a goal that edits a repository). A normal chat does not carry them, to keep her fast. They work inside the repository workspace on the server and never outside it.

| Tool | What it does |
| --- | --- |
| `read_file` · `write_file` · `edit_file` · `apply_patch` | Read, create, edit or patch files in the workspace. |
| `glob` · `grep` | Find files by pattern and search inside them. |
| `todo_write` | Her checklist for the session (what is done, what is next), which you can watch while she works. |
| `remember_note` | Keep one fact about this repository for later sessions; you can read and delete it. |
| `use_skill` | Load one of the repository's skills by name: written guidance for a kind of task there, such as how its tests run. |
| `delegate_coding_agent` | Hand a self-contained job to one of the repository's subagents, such as a reviewer; it works in its own copy and returns a short summary. |
| `notebook_read` · `notebook_edit` · `notebook_insert` · `notebook_delete` | Work on Jupyter notebook cells. |
| `lsp_definition` · `lsp_references` · `lsp_hover` · `lsp_symbols` · `lsp_diagnostics` | Ask the language server for definitions, references, types, symbols and errors. |

Running commands and git use the ordinary `run_command` and `git_*` tools (section 12). **Pushes always wait for your go-ahead.**


---

## Part IV — WhatsApp commands (Specs commands)

These are the classic bot commands. They are typed with the bot prefix, which is `!` or `.` by default and configurable with `.prefix` or the `PREFIX` variable.

**Who can run what**

- **Private chat:** only you (the linked account) or a sudo user. A stranger messaging the bot directly cannot run them.
- **Group:** a command runs for a non-owner only after it has been explicitly enabled in that group with `.enable <command>`. Owners and sudo users can always run them.
- Most group commands additionally require **you** to be a group admin, and some require **the bot** to be a group admin. Both checks are called out below.

**Common failures that apply to nearly every command**

- `This command only works in groups.` — used in a DM.
- `Admin only.` / `You are not an admin.` — sender lacks admin rights.
- `I need to be an admin to …` / `Bot is not an admin.` — the bot lacks admin rights.
- `An error occurred while processing your command.` — the plugin threw; the full error also goes to the bot's own chat.
- `.help <command>` shows the plugin's own description, category, usage and aliases.

---

### How Mellow commands work across Spectra

Mellow is the WhatsApp layer under her, and the commands below are its classic bot commands. There are **84**, and there are three ways to use them:

1. **Type one yourself in a WhatsApp chat** with the prefix: `.sticker`, `!play Fela Kuti`. This is the fullest way: it works in groups, can send pictures, sounds and files, and can act on the group you are in.
2. **Ask in words** and she runs it for you with the `mellow_command` tool: "make this a sticker", "warn Chizzy", "play Fela Kuti". She calls the command, then repeats what it returned. Commands that rewrite or restart the bot (`restart`, `update`, `delplugin`, plugin installation) are refused from conversation on purpose (`COMMAND_BLOCKED`).
3. **Spectra's own commands** (`.spectra <command>`, `/command`) are a separate set. See Part II. They are not Mellow commands.

**Which door you use changes what happens:**

| Door | What a Mellow command does |
| --- | --- |
| **WhatsApp, in the chat you are in** | Everything: text, pictures, stickers, audio, files, and group actions on that group. |
| **WhatsApp, in a group** | A non-owner can run a command only if it has been enabled there with `.enable <command>`. You and sudo users can always run them. Group commands also need you (and for some, the bot) to be a group admin. |
| **Telegram, the app, the web console** (through her) | She runs the command against her own account. Its **text answer** comes back to you where you asked. Anything that must be **delivered into a WhatsApp chat** (a sticker, picture, clip, sound or file) stays in WhatsApp and does not reach you, and group commands cannot act on a group you are not in. |

So the rule is: **for media and for groups, ask her inside WhatsApp**; for a text answer (a calculation, a definition, a fact) any door works.

**Who and where**, in the table: `owner` is you only; `group` works only inside a group; `admin` needs group-admin rights; `anyone` is open to whoever is allowed to run commands in that chat. **Sends a picture, clip, sound or file** is a guide read from each command's code, not a guarantee: `yes` means expect a WhatsApp-only delivery.

**Failures that apply to every command** are listed in the box above: `This command only works in groups.`, `Admin only.`, `Bot is not an admin.`, and `An error occurred while processing your command.`
### The command table

One table per category: who may run it, where, and whether it sends a file.

#### Mellow command table: Bot

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `delplugin` | owner | Uninstall external plugins | no |
| `plugin` | owner | Remote plugin installation is disabled for security | no |
| `repo` | anyone | Get the repository link of the bot | no |
| `restart` | owner | Restart the bot | no |
| `update` | owner | Check for updates (manual installation only) | no |
| `version` | anyone | Check the bot's current version | no |

#### Mellow command table: Dev

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `jid` | anyone | Get the JID of a user | no |
| `lid` | anyone | Get the LID of a user | no |

#### Mellow command table: Downloaders

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `fb` | anyone | Download Facebook videos | yes |
| `insta` | anyone | Download IG reels | yes |
| `play` | anyone | Search and download a song from YouTube | yes |
| `tiktok` | anyone | Download Tiktok videos | yes |
| `twitter` | anyone | Download Twitter videos | yes |
| `yta` | anyone | Download YouTube audio | yes |
| `ytv` | anyone | Download YouTube videos | yes |

#### Mellow command table: Fun

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `8ball` | anyone | Ask the magic 8-ball a question | no |
| `demorse` | anyone | Convert morse code to text | no |
| `fact` | anyone | Share a random fact | no |
| `joke` | anyone | Tell a random joke | no |
| `meme` | anyone | Send a random meme | yes |
| `morse` | anyone | Convert text to morse code | no |
| `quote` | anyone | Share an inspiring quote | no |

#### Mellow command table: General

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `help` | anyone | Get help for commands | no |
| `menu` | anyone | List all available commands | no |

#### Mellow command table: Group

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `add` | group, admin | Add a user to the group | no |
| `antilink` | group, admin | Enable or disable antilink | no |
| `demote` | group, admin | Demote a user | no |
| `disable` | owner | Disable a command for a specific group | no |
| `enable` | owner | Enable a command for a specific group | no |
| `gcdesc` | group, admin | Change the group description | no |
| `gclabel` | anyone | Set a label for a group | no |
| `gcname` | group, admin | Change the group name | no |
| `getwarn` | group, admin | Get the number of warnings a user has | no |
| `ginfo` | group | Get group info | yes |
| `goodbye` | group, admin | Toggle goodbye messages for leaving group members | yes |
| `gpp` | group, admin | Set group profile picture | no |
| `invite` | group, admin | Get group invite link | no |
| `kick` | group, admin | Remove a user from the group | no |
| `leave` | owner, group | Leave a group | no |
| `mute` | group, admin | Mute the group | no |
| `promote` | group, admin | Promote a user to admin | no |
| `revoke` | group, admin | Revoke group invite link | no |
| `tag` | group | Tag all members | no |
| `tagall` | group | Tag every member of the group | no |
| `unmute` | group, admin | Unmute the group | no |
| `warn` | group, admin | Warn a user | no |
| `warnlist` | group, admin | List group members who have warnings | no |
| `warnreset` | group, admin | Reset warn count for a group member | no |
| `welcome` | group, admin | Toggle welcome messages for new group members | yes |

#### Mellow command table: Media

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `lyrics` | anyone | Get song lyrics | yes |
| `mp3` | anyone | Convert video to MP3 | yes |
| `mp4` | anyone | Convert video to mp4 format | yes |
| `reverse` | anyone | Reverse video or audio | no |
| `sticker` | anyone | Convert an image or video to a sticker | yes |
| `take` | anyone | Change the sticker by updating it's metadata | yes |
| `vv` | anyone | Reveal a quoted view-once media | no |

#### Mellow command table: Owner

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `addpp` | anyone | Add profile picture | no |
| `aza` | anyone | Send bank account details | no |
| `block` | owner | Block a user on WhatsApp | no |
| `getvar` | owner | Get environment variables | no |
| `prefix` | owner | Set bot prefix | no |
| `rmpp` | anyone | Remove profile picture | no |
| `unblock` | owner | unblock a user on WhatsApp | no |
| `ytcookie` | owner | Set yt cookie | no |

#### Mellow command table: Spectra

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `spectra` | owner | Spectra direct commands (no AI call) | no |

#### Mellow command table: Sudo

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `delsudo` | owner | Remove a user from sudo | no |
| `getsudo` | anyone | Get sudo users | no |
| `setsudo` | owner | Add sudo user | no |

#### Mellow command table: Tools

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `qr` | anyone | Generate QR code | yes |

#### Mellow command table: Utility

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `antidelete` | owner | Prevents message deletion and notifies the user. | yes |
| `autostatus` | owner | Automatically reacts to status updates based on configuration. | yes |
| `calc` | anyone | Do arithmetic | no |
| `define` | anyone | Look up a word's meaning | no |
| `delete` | admin | Delete quoted message | no |
| `edit` | anyone | Edit quoted message | no |
| `ping` | anyone | Replies with pong! | no |
| `shorten` | anyone | Shorten a long link | no |
| `time` | anyone | Check the current time | no |
| `translate` | anyone | Translate text into another language | no |
| `uptime` | anyone | Check the bot's uptime | no |
| `weather` | anyone | Current weather and a three-day outlook for a city | no |

#### Mellow command table: Vars

| Command | Who and where | What it does | Sends a picture, clip, sound or file |
| --- | --- | --- | --- |
| `allvars` | owner | Get all environment variables | no |
| `delvar` | owner | Delete environment variables | no |
| `setvar` | owner | Set environment variables | no |

---

### Groups & moderation (23)

#### `.add <number>` — Add someone to the group
**What it does** — Adds a phone number to the current group.
**Fails when** — DM (`This command only works in groups.`); sender not admin (`Admin only.`); no number (`Reply to the person with .add, or use .add <number>.`); WhatsApp refuses (`Couldn't add that number — … (status …).`) — the message names the reason, commonly privacy settings that block group adds.

#### `.kick` (`remove`, `kickuser`, `removeuser`, `k`) — Remove someone
**What it does** — Removes the mentioned or quoted member.
**Fails when** — DM; sender not admin; no target (`Reply to a user or mention them.`); target is the bot (`You can't kick yourself`); WhatsApp refuses, usually because the bot is not admin (`Failed to remove user.`).

#### `.promote` (`promoteuser`, `makeadmin`, `prom`) — Make someone admin
**Fails when** — DM; sender not admin; bot not admin (`I need to be an admin to promote users.`); no target; already admin (`User is already an admin.`); target is the bot (`I can't promote myself.`); WhatsApp refuses (`Failed to promote user.`).

#### `.demote` — Remove someone's admin rights
**Fails when** — DM; sender not admin; bot not admin; no target; target is not an admin (`User cannot be demoted`); WhatsApp refuses (`Failed to demote user.`).

#### `.warn <@user>` — Warn a member
**What it does** — Adds a warning. At `WARN_LIMIT` (default 3) the member is kicked and the count reset.
**Fails when** — DM; sender not admin; no target (`Please mention a user to warn.`); WhatsApp refuses the kick, which throws and reports a processing error.
**Notes** — The count is stored per group per person.

#### `.getwarn @user` — Read a member's warnings
**Fails when** — DM; sender not admin; no target (`Please mention or reply to a user to get their warnings.`). A clean member returns "has no warnings."

#### `.warnlist` — List warned members
**What it does** — Lists every member of this group who still carries a warning, worst first, with mentions.
**Fails when** — DM (`This command only works in groups.`); sender not admin (`Admin only.`). A clean group returns "Nobody in this group has a warning."

#### `.warnreset` (`wr`) — Reset a member's warnings
**Fails when** — DM; sender not admin; no target. Note: the sender check here is synchronous, so a bad lookup can make a non-admin appear unauthorised rather than producing a tailored message.
**Notes** — Resets to zero; the audit trail does not record it.

#### `.antilink <on|off|set <warn|kick|delete>>` (`alink`) — Link moderation
**What it does** — Watches group messages for links. Admins and the bot are exempt. `delete` removes the message and says so; `warn` warns then deletes, kicking at the limit; `kick` removes the sender immediately.
**Fails when** — DM; sender not admin (`You are not an admin.`); no action (`Please provide an action: on, off or set <action>.`); bad mode (`Invalid action. Use 'warn', 'kick', or 'delete'.`).
**Notes** — Detection uses `linkify-it` with the full TLD list, so bare domains count. With `warn`, the warning message stays even though the link message is deleted.

#### `.welcome <on|off>` — Welcome new members
**What it does** — Toggles a welcome card with the member's profile photo and the group name.
**Fails when** — DM; sender not admin; bad argument (`Usage: welcome <on|off>`).
**Notes** — If a profile photo cannot be fetched, a default image is used. The setting is per group.

#### `.goodbye <on|off>` — Farewell leaving members
**What it does** — Toggles a goodbye card when someone leaves.
**Fails when** — DM; sender not admin; bad argument (`Usage: goodbye <on|off>`).
**Notes** — Same default-image fallback as welcome.

#### `.tag all|admins|nonadmins` — Mention members
**What it does** — Mentions everyone, only admins, or only non-admins. Replying to a message with `.tag` quotes it and mentions everyone; any other text is sent with everyone mentioned.
**Fails when** — DM; no text and no quoted message (`Provide a message to tag members with.`).
**Notes** — Large groups can hit WhatsApp mention limits or become very long messages.

#### `.tagall [message]` (`mentionall`, `everyone`) — Mention everyone in one word
**What it does** — Mentions every member in the group, with an optional line above the mentions. The old `.tag all` spelling still works.
**Fails when** — DM (`This command only works in groups.`).
**Notes** — Owner only: anybody else's `.tagall` is ignored, and so is a request made through her chat unless it came from an owner turn.

#### `.mute <minutes>` (`silence`) — Close the group
**What it does** — Switches the group to announcement mode, optionally reopening after the given minutes.
**Fails when** — DM; sender not admin; bot not admin; WhatsApp refuses (`An error occurred while muting/unmuting the group. Please try again.`).
**Notes** — The timed reopen is an in-process `setTimeout`. If the bot restarts before it fires, the group stays muted.

#### `.unmute` — Reopen the group
**Fails when** — DM; sender not admin; bot not admin; WhatsApp refuses (`Failed to unmute group`).

#### `.gpp` — Set the group photo
**What it does** — Uses the image you replied to as the group profile picture.
**Fails when** — DM; sender not admin; no quoted image (`Please quote an image to set as the group profile picture.`); download or upload failure (`Failed to update group profile picture.`); bot not admin (WhatsApp refuses).

#### `.gcname <new name>` — Rename the group
**Fails when** — DM; sender not admin (owner bypasses); bot not admin; empty name (`Provide a new group name.`); WhatsApp refuses (`Failed to update group name.`).

#### `.gcdesc <new description>` — Change the group description
**Fails when** — DM; sender not admin; bot not admin; empty text (`Provide a new group description.`); WhatsApp refuses (`Failed to update group description.`).

#### `.gclabel <label>` — Set a member label
**What it does** — Calls `updateMemberLabel` for the group.
**Fails when** — DM; no label; the WhatsApp call fails (uncaught, so the generic processing error appears).
**Notes** — This depends on WhatsApp support for member labels; on accounts where it is unavailable it simply fails.

#### `.invite` — Get the invite link
**Fails when** — DM; sender not admin (owner bypasses); WhatsApp refuses, usually because the bot is not an admin (`groupInviteCode` throws).

#### `.revoke` — Reset the invite link
**Fails when** — DM; sender not admin; bot not admin (WhatsApp refuses).

#### `.leave` (`exit`, `part`, `leavegroup`, `left`) — Leave the group
**What it does** — The bot leaves the current group. Owner-only.
**Fails when** — Used in a DM: it warns but still calls `groupLeave` on a non-group JID, which fails.
**Notes** — When Spectra runs this through `mellow_command`, she says a short goodbye first, and the confirmation goes to your own chat because the group is gone.

#### `.ginfo [group JID]` — Group information
**What it does** — Name, description, member count, admins, creation date and owner, with the group photo when available.
**Fails when** — DM without a JID (`This command only works in groups.`); metadata fetch fails (uncaught).
**Notes** — Profile photo failure falls back to a text-only message.

#### `.enable <command>` — Allow a command in this group
**What it does** — Adds a command to the group's allowed list. With no argument it lists what is enabled.
**Fails when** — DM (`This command can only be used in groups`); unknown command (`That command does not exist.`); owner-only command (`That command is owner-only and cannot be enabled for groups.`).
**Notes** — Owner-only. This is the switch that lets non-admins use a command in a group at all.

#### `.disable <command>` — Remove a command from this group
**Fails when** — DM; no argument (`Please provide a command name.…`); not currently enabled (`*command* isn't enabled in this group.`).
**Notes** — Owner-only. Disabling does not stop owners or sudo users.

---

### Downloaders (8)

#### `.play <song name>` — Search and send audio
**What it does** — Searches YouTube, picks the first result at or under 10 minutes, sends a thumbnail card, downloads the audio, tags it with title/artist/cover, and sends it.
**Fails when** — No query (`Please provide a song name.`); no result under 10 minutes (`No results found.`); extraction fails (the raw error message is sent to chat); downloaded file empty (`Downloaded file is empty`); cover fetch or ID3 tagging fails (caught by the outer handler, raw error shown).
**Notes** — Uses the project's `yt.js` extractor, not the same path as `send_audio`. Temp files are deleted after sending.

#### `.yta <url>` — YouTube audio by URL
**Fails when** — No URL; invalid URL (`Please provide a valid YouTube video URL.`); extraction failure (raw error); empty download (`Downloaded file is empty`).
**Notes** — Accepts `watch?v=`, `embed/`, `shorts/` and `youtu.be/` links.

#### `.ytv <url>` — YouTube video by URL
**Fails when** — No URL; invalid URL; extraction failure (`An error occurred while downloading the YouTube video.`); WhatsApp rejects a file that is too large (uncaught by the plugin's own message, surfaces as a processing error).
**Notes** — Large videos frequently exceed WhatsApp's document/video limits; expect failures on long videos.

#### `.fb <url>` (`fbdl`, `facebook`, `facebookdl`) — Facebook video
**Fails when** — No URL; invalid URL (`Invalid url`); scraper failure (uncaught, generic processing error); result is empty (uncaught).
**Notes** — Only share/videos/watch URLs are accepted.

#### `.insta <url>` (`ig`, `igdl`) — Instagram reel/post
**Fails when** — No URL; invalid URL (`Invalid url`); scraper failure or empty result (uncaught).
**Notes** — Reels and posts only; private accounts cannot be downloaded.

#### `.tiktok <url>` (`tt`, `tiktokdl`, `tiktokdownload`, `ttdl`) — TikTok video
**Fails when** — No URL; invalid URL (`Invalid url`); scraper returns no `video_hd` (uncaught); download/upload failure (generic processing error).

#### `.twitter <url>` (`tw`, `twitterdl`, `xdl`, `twdl`, `xitter`) — X/Twitter video
**Fails when** — No URL; not a status URL (`Invalid Twitter URL.`); download failure (`Failed to download Twitter video.`).
**Notes** — Needs the video to be publicly accessible without login; protected accounts fail.

#### `.ytcookie` — Install YouTube cookies
**What it does** — Saves a replied `cookies.txt` document to the project root so the extractor can use it.
**Fails when** — Not replying to a document named exactly `cookies.txt` (`Reply to your exported "cookies.txt" file`); write failure (uncaught).
**Notes** — Owner-only. Treat the cookie file as a credential; it is written to disk unencrypted.

---

### Media conversion (7)

#### `.sticker` (`s`) — Image or video to sticker
**What it does** — Converts a quoted image, video or document into a cropped sticker. Videos are trimmed to 5 seconds.
**Fails when** — Nothing quoted (`Reply to an image or video message.`); download failure; ffmpeg unavailable or trim failure (uncaught); sticker over 500 KB (`Sticker is too large to send.`).
**Notes** — Pack name and author come from `STICKER_PACKNAME` (`name,author`).

#### `.take [pack] [author]` — Re-pack a sticker
**What it does** — Re-creates a quoted sticker with new metadata, full (uncropped) style, transparent background.
**Fails when** — Nothing quoted (`Reply to a sticker with .take`); quoted message is not a sticker (same message); download or re-render failure (uncaught).

#### `.mp3` — Video to MP3
**What it does** — Converts a quoted video or document to MP3 and sends it.
**Fails when** — Nothing quoted (`Reply to a video or document message.`); ffmpeg conversion failure (`Conversion to MP3 failed.`).
**Notes** — Requires ffmpeg on the host.

#### `.mp4` — Convert a video to MP4
**Fails when** — Nothing quoted (`Reply to a video or document message.`); conversion failure (`Conversion to MP4 failed.`).

#### `.reverse` — Reverse audio or video
**Fails when** — Nothing quoted (`Reply to a video or audio message.`); ffmpeg failure (`Reversing failed.`).
**Notes** — Long media is slow and memory-hungry; there is no size guard.

#### `.vv [me]` — Reveal view-once media
**What it does** — Downloads a quoted view-once image, video, audio or document and re-sends it, either to the chat or to your own chat with `.vv me`.
**Fails when** — Nothing quoted (`Reply to a view-once message with .vv`); not actually view-once (`Quoted message is not a view-once message.`); download failure (`❌ Failed to reveal view-once.`).
**Notes** — It handles `viewOnceMessage`, `viewOnceMessageV2` and `viewOnceMessageV2Extension`.

#### `.lyrics [song]` — Song lyrics
**What it does** — Searches Genius and sends lyrics with the cover art.
**Fails when** — No `GENIUS_API_KEY` (she says lyrics aren't available yet and names the key); no song name (`Provide a song name.`); no match (`Song not found.`); lyrics lookup failure (uncaught).
**Notes** — Replying to a message uses that text as the song name. Genius can return instrumentals with no lyrics.

---

### Utility & information (17)

#### `.ping` (`p`, `pong`, `latency`) — Latency check
**What it does** — Sends "Pong!" then the round-trip time in milliseconds.
**Fails when** — Send failure only.

#### `.uptime` — Bot uptime
**You get back** — "Your bot has been up for 2 days 4 hours 11 minutes."

#### `.time [timezone]` — Current time
**What it does** — Shows the time in `TIMEZONE` or the zone you pass.
**Fails when** — An invalid IANA zone makes dayjs throw (generic processing error).
**Notes** — Example: `.time Africa/Accra`.

#### `.weather <city>` — Weather now and for three days
**What it does** — Finds the city and reports current temperature, feels-like, humidity, wind, rain, and a three-day min/max with rain chance.
**Fails when** — No city (`Usage: .weather <city>…`); unknown place (`I couldn't find a place called …`); the service is unreachable (`I couldn't reach the weather service just now…`).
**Notes** — Keyless (Open-Meteo).

#### `.translate <language> <text>` — Translate text
**What it does** — Translates to English, French, Spanish, Portuguese, German, Italian, Arabic, Yoruba, Igbo, Hausa, Swahili, Chinese, Japanese, Korean, Hindi, Russian, Dutch or Turkish. Replying to a message uses that text.
**Fails when** — Unknown language (it lists the supported ones); no text; the translator is unreachable.
**Notes** — Keyless. Long text is capped at 4,000 characters.

#### `.define <word>` — Dictionary lookup
**What it does** — Returns up to three definitions with part of speech and an example.
**Fails when** — No word; no entry (`I couldn't find a dictionary entry for …`); service unreachable.
**Notes** — Keyless (dictionaryapi.dev).

#### `.calc <expression>` — Arithmetic
**What it does** — Evaluates numbers with `+ - * / % ^` and brackets. Never uses JavaScript `eval`; the expression is parsed by hand.
**Fails when** — Empty (`Usage: .calc …`); unreadable input, missing bracket or division by zero (it says which).

#### `.shorten <url>` — Short link
**What it does** — Returns a TinyURL short link for an http(s) URL.
**Fails when** — Not a URL or not http(s); the shortener is unreachable.
**Notes** — Keyless.

#### `.version` — Bot version
**You get back** — "Specs Version: 1.1.1".

#### `.menu` — Command menu with system stats
**What it does** — Groups every loaded command by category, with prefix, uptime, plugin count, CPU, system RAM and bot RAM.
**Fails when** — No commands loaded (`No commands loaded.`); `/proc/meminfo` unavailable is handled by falling back to `os.freemem()`.
**Notes** — The message is uppercased and transformed into a Unicode monospace font.

#### `.help [command]` — Help for commands
**Fails when** — Unknown command (`Command foo not found`).
**Notes** — With no argument it lists every command and description.

#### `.jid` — JID of the current chat
**You get back** — The group JID in a group; your phone JID in a DM.
**Fails when** — Number normalisation failure (uncaught).

#### `.lid` — LID of the current chat
**You get back** — The raw chat identifier (LID in LID-addressed chats).
**Notes** — Mostly useful when WhatsApp addresses a chat by privacy id instead of phone number.

#### `.repo` — Repository link
**You get back** — The Specs GitHub link with a preview card.

#### `.qr <text>` — QR code
**What it does** — Renders text as a QR image.
**Fails when** — No text (`Please provide text to generate QR code`); generation failure (`Error generating QR code: …`).
**Notes** — Quoted text also works.

#### `.delete` (`dlt`) — Delete a quoted message
**Fails when** — Nothing quoted (`Reply to a message with delete`); in a group, sender not admin or bot not admin (`Admin Only`); WhatsApp refuses (logged, no chat message).
**Notes** — It can only delete for everyone when permitted by WhatsApp; a DM delete depends on who sent the message.

#### `.edit <new text>` — Edit your own quoted message
**Fails when** — Nothing quoted (`Reply to a message with edit`); no replacement text (`Provide the new message`); WhatsApp refuses because the message is not yours or too old (uncaught).
**Notes** — Intended for messages the bot sent.

---

### Owner & system (20)

Commands marked owner-only are refused for everyone except the linked account and sudo users.

#### `.addpp` — Set the bot's profile picture
**Fails when** — Not replying to an image (`Reply to an image with .addpp`); download or upload failure (`Failed to update profile picture.`).
**Notes** — Owner category; no explicit `ownerOnly` flag, so in a group it could be enabled — do not enable it.

#### `.rmpp` — Remove a profile picture
**What it does** — Removes the bot's picture in a DM, or the group's picture in a group.
**Fails when** — WhatsApp refuses (uncaught generic error).
**Notes** — Not flagged owner-only; in a group the sender is not checked, so enabling it would let anyone clear the group photo. Leave it disabled.

#### `.block` — Block a user
**Fails when** — No target (`Reply to a user or mention one, or use .block <number>.`); bad number (`Provide a valid number.`); WhatsApp refuses (`Failed to block user.`).
**Notes** — Owner-only. Blocking stops them reaching the bot's account; it is not the same as `block_guest`, which only stops Spectra replying in one group.

#### `.unblock` — Unblock a user
**Fails when** — Same target/number/WhatsApp failures as `.block`, ending in `Failed to unblock user.`

#### `.setsudo` (`addsudo`, `sudoadd`, `addsudouser`, `asudo`) — Add a sudo user
**Fails when** — No target (`Reply to a user or mention one, or use setsudo <number>.`); target is the bot (`You can't add bot as sudo.`); already sudo (`User is already sudo.`); write failure (uncaught).
**Notes** — Owner-only. Despite the usage text, the number-argument branch is not implemented; you must reply to or mention the person.

#### `.delsudo` (`removesudo`, `unsudo`, `dsudo`) — Remove a sudo user
**Fails when** — No target (`Reply to a user or mention one.`); not sudo (`User is not sudo.`); write failure (uncaught).
**Notes** — Owner-only. Same missing number-branch caveat.

#### `.getsudo` — List sudo users
**Fails when** — `data/sudo.json` missing or malformed (uncaught).

#### `.prefix <new prefix>` — Change the command prefix
**What it does** — Writes `PREFIX` as a comma-separated list.
**Fails when** — No argument (`Specify the new prefix`); write failure (logged, no message).
**Notes** — Owner-only. A prefix containing a comma will be split into several prefixes.

#### `.setvar <NAME>=<value>` (`addvar`, `updatevar`, `setenv`, `avar`) — Set an environment variable
**Fails when** — No `=` (`Please provide a variable and a value separated by =`); empty name or value (`Please provide a variable and a value.`); write failure (uncaught).
**Notes** — Owner-only. Changes are written to the environment file and vary by host; a restart is usually needed for code that read the value at boot.

#### `.getvar <NAME>` — Read an environment variable
**Fails when** — No name (`Please provide a variable.`).
**Notes** — Owner-only. This can print secrets into a chat — use in a private chat only.

#### `.delvar <NAME>` (`deletevar`, `removevar`, `unsetvar`, `dvar`) — Delete a variable
**Fails when** — No name (`Please provide a variable.`); write failure (uncaught).
**Notes** — Owner-only. It reports success even if the variable did not exist.

#### `.allvars` — Dump every environment variable
**Fails when** — Read failure (uncaught).
**Notes** — Owner-only, and dangerous: it prints API keys and passphrases into the chat. Use `/usage` or `.getvar` instead.

#### `.restart` (`reboot`, `reload`, `rs`) — Restart the process
**What it does** — Says "Restarting…", clears the reaction, and exits after 1.5 seconds. The process manager (pm2) is expected to bring it back.
**Fails when** — Sender is not owner/sudo: it silently returns.
**Notes** — Owner-only. If the process is not supervised, the bot stays down. Refused through `mellow_command`.

#### `.update [now]` — Check for updates
**What it does** — Reports how many commits are missing, or "No updates found". It never installs anything.
**Fails when** — Git unavailable or the remote unreachable (`Could not check for updates. No files were changed.`); `.update now` returns the manual-install notice.
**Notes** — Owner-only. Automatic updates are deliberately disabled.

#### `.delplugin <name>` (`uninstall`) — Remove an external plugin
**Fails when** — No name (`No plugin name provided`); unknown (`External plugin not found`); file missing (`Plugin file does not exist`); deleted but not unloaded (`Plugin file deleted, but command could not be unloaded`); other delete failure (`Failed to delete plugin`).
**Notes** — Owner-only. Only files in `plugins/eplugins/` can be removed this way.

#### `.plugin <url>` (`install`) — Install a remote plugin
**What it does** — Always refuses: "Remote plugin installation is disabled. Reviewed local plugins can still be loaded from plugins/eplugins/."
**Notes** — Owner-only. This is a security decision, not a bug.

#### `.antidelete <me|jid|off>` (`antidel`, `adel`) — Recover deleted messages
**What it does** — When a message is deleted for everyone, re-sends the original (text, image, video, sticker, document or audio) to you or to a JID, with a 1.5-second delay.
**Fails when** — No action (`Please provide an action: me, jid, or off.`); bad action (`Invalid action. Please use: me, jid, or off.`); original not in the store (nothing is sent); media missing (logged); send failure (caught and logged).
**Notes** — Owner-only. It only works for messages the bot saw and stored. If `jid` ends up undefined (a non-JID string that passes the check oddly), sends fail silently.

#### `.autostatus [on|off]` / `.autostatus view|like|dl on|off`
**What it does** — Views, reacts to (✨), or downloads statuses according to config. With no argument it prints the current config.
**Fails when** — Bad on/off argument (`Please specify 'on' or 'off' for the … action.`); download enabled without `STATUS_DOWNLOAD_JID` (logged, nothing downloaded); relay/download failure (logged).
**Notes** — Owner-only. `STATUS_ONLY_VIEW` and `STATUS_EXCEPT_VIEW` are comma-separated JIDs.

#### `.aza` (`bank`, `bankinfo`, `bankdetails`) — Bank details
**You get back** — The configured bank name, account number and account name.
**Fails when** — `BANK_NAME`, `BANK_NUMBER` or `BANK_ACCOUNT_NAME` unset: she says the details aren't set up yet instead of sending blank fields.

#### `.spectra <command> [args]` — Spectra direct commands from WhatsApp
**What it does** — Runs the deterministic command set (`goals`, `wins`, `reminders`, `events`, `memories`, `forget`, `done`, `pending`, `approve`, `reject`, `edit`, `status`, `usage`, `docs`, `chats`, `summarize`).
**Fails when** — Used in a group or from a non-owner number: silently ignored. Quoted or forwarded text: silently ignored. A quoted message also blocks `approve`/`reject`/`edit` on purpose.
**Notes** — Owner-only. It works in any private chat that passes the owner test (the same one `/model` uses), and through `mellow_command`. This is the WhatsApp form of `/goals` etc.

---

### Fun (7)

#### `.morse <text>` — Text to Morse
**Fails when** — No text (`Please provide text to convert to morse code`); encoding error (the message is echoed back).

#### `.demorse <morse>` — Morse to text
**Fails when** — No input (`Please provide morse code to convert to text`); decoding error (the message is echoed back).

#### `.joke` — Random joke
**Fails when** — The joke service is unreachable (`The joke service is quiet right now…`).
**Notes** — Keyless (official-joke-api).

#### `.fact` — Random fact
**Fails when** — The fact service is unreachable.
**Notes** — Keyless (uselessfacts).

#### `.quote` — Inspiring quote
**Fails when** — Nothing fatal: a small offline list answers when the quote service can't be reached.

#### `.8ball <question>` — Magic 8-ball
**Fails when** — No question (`Usage: .8ball <your question>.`).
**Notes** — Answers come from a fixed local list; no network call.

#### `.meme` — Random meme image
**What it does** — Sends a meme image with its title. NSFW entries are skipped (up to three attempts).
**Fails when** — The feed is unreachable or only returns unsuitable entries.
**Notes** — Keyless (meme-api).

---

## Part V — Failure catalogue

Every code you may meet, grouped by where it comes from. Anything in the tool surfaces comes back inside the tool result, so Spectra normally translates it into a sentence; the codes here are what she is working from (and what `/usage`-style diagnostics and the audit log show).

### 5.1 Validation and state (all surfaces)

| Code | Meaning | What to do |
|---|---|---|
| `INVALID_ACTION` | Arguments failed validation — unknown enum value, empty required field, number out of range. | Restate the request with the missing or corrected detail. |
| `INVALID_TOOL_ARGS` | Same, raised by a toolbelt/knowledge tool before any network call. | Fix the argument; nothing was fetched. |
| `NOT_FOUND` | The requested local row (memory, document, person, group) does not exist. | Check the id/name; list the collection first. |
| `UNSUPPORTED_ACTION` | A known action name that this branch does not implement. | Use one of the documented actions. |
| `DB_REQUIRED` | The action needs Spectra's database and it is unavailable. | Check that `data/spectra.db` is writable and the process can open it (SQLite; migrations run at boot). |
| `AMBIGUOUS_MEMORY` | A forget request matched more than one memory. | Give the memory id from `/memories`. |
| `MEMORY_NOT_FOUND` | No memory with that id. | `/memories` to list ids. |
| `TOOLBOOK_MISSING` | `docs/TOOLBOOK.pdf` (and `.md`) not present on this host. | Regenerate with `scripts/render-toolbook.js`. |

### 5.2 Messaging and people

| Code | Meaning | What to do |
|---|---|---|
| `RECIPIENT_NOT_ALLOWED` | The name/number is not on the explicit send allow-list. | Add the chat to the allowed list; nothing was sent. |
| `RECIPIENT_AMBIGUOUS` | Several allowed chats matched the name. | Use the full number or a more specific name. |
| `PERSON_REQUIRED` | No person given and none inferable from a quote. | Name the person. |
| `PERSON_UNKNOWN` | The person is not on record. | Use the number, or let them speak once first. |
| `PERSON_AMBIGUOUS` | A name matched several recorded people. | Use the number. |
| `CHAT_REQUIRED` | The action needs a chat and none was resolved. | Say which chat. |
| `GROUP_REQUIRED` | The action needs a group and none was resolved. | Add the group label. |
| `GROUP_UNKNOWN` | The group label is not one Spectra is enabled in. | `.enable` the relevant command there, or check the label. |
| `GROUP_UNREADABLE` | Group metadata could not be fetched to resolve a member. | Try again; WhatsApp metadata may be rate-limited. |
| `NO_PENDING_REQUEST` | No guest request is waiting for a decision. | Nothing to answer. |
| `REQUEST_UNKNOWN` | No guest request with that id. | Ask for the current list. |
| `ALREADY_DECIDED` | That request was already allowed or blocked. | Nothing to do. |
| `INVALID_STATUS` | `status` filter was not `allowed` or `blocked`. | Use one of those two. |
| `PROTECTED_PERSON` | The target is you, a sudo user, or Spectra herself. | Choose another target. |
| `TARGET_REQUIRED` | No target for a kick/promote/demote/warn. | Mention, reply or give a number. |
| `NO_SUCH_PERSON` | The named target is not in that group. | Check the member list. |
| `GROUP_ONLY` | A group command was asked for in a direct chat. | Run it in the group. |
| `BOT_NOT_ADMIN` | Spectra lacks admin rights for the requested group change. | Promote her in that group. |
| `GROUP_ACTION_REFUSED` | WhatsApp refused the group change. | Usually permissions or the target's privacy settings. |
| `GROUP_ACTION_FAILED` | The group change errored. | Retry; check the audit entry. |
| `NO_TRANSPORT` | WhatsApp/Telegram is not connected. | `.whatsapp status`, then reconnect. |
| `SEND_FAILED` | The message was not delivered to any target. | Check the connection and the target. |
| `INVALID_TEXT` | Empty or over-length message text. | Shorten to under 4,000 characters. |
| `INVALID_DRAFT` | Draft id was not a valid id. | `/pending` for the right id. |
| `EXPIRED` | The pending action passed its TTL. | Re-draft it. |
| `TRANSPORT_UNAVAILABLE` | Alias of `NO_TRANSPORT` in the approval path. | Same as above. |
| `UNKNOWN_COMMAND` | `mellow_command` was given a command that does not exist. | The error includes the catalogue. |
| `COMMAND_BLOCKED` | The command changes the bot itself and is refused. | Do it from `.spectra`/console instead. |
| `COMMAND_FAILED` | The plugin threw while running. | Read the returned error text. |

### 5.3 Documents

| Code | Meaning | What to do |
|---|---|---|
| `DOCUMENT_NOT_FOUND` | No document with that id. | `/docs`. |
| `DOCUMENT_VERSION_NOT_FOUND` | The row exists but has no stored version file. | Rewrite the document; the old row is unusable. |

### 5.4 Model and generation

| Code | Meaning | What to do |
|---|---|---|
| `NO_MODEL_CONFIGURED` | No API key for any configured provider. | Set `OPENROUTER_API_KEY` (or the configured provider). |
| `MODEL_GONE` | The configured model no longer exists at the provider. | Update the model variable. |
| `HTTP_401` / `HTTP_403` | The provider rejected the key. | Check the key and its permissions. |
| `HTTP_429` | Rate limited or out of credit. | Wait, or top up. |
| `HTTP_5xx` | Provider-side failure. | Retry; the fallback chain may recover it. |
| `TIMEOUT` | Provider did not answer in time. | Retry with a shorter request. |
| `NETWORK_ERROR` | DNS/TLS/socket failure to the provider. | Check host connectivity. |
| `EMPTY_REPLY` | The model returned no content twice. | Retry; if persistent, check the model name. |

### 5.5 Voice and transcription

| Code | Meaning | What to do |
|---|---|---|
| `TTS_NOT_CONFIGURED` | No speech key. | Set the TTS key. |
| `TTS_UNAUTHORIZED` | Speech key rejected. | Replace it. |
| `TTS_QUOTA` | Speech quota exhausted. | Wait or top up. |
| `TTS_TIMEOUT` | Speech provider timed out. | Retry. |
| `TTS_NETWORK_ERROR` | Could not reach the speech provider. | Check connectivity. |
| `VOICE_CONVERT_UNAVAILABLE` | ffmpeg missing, so ogg/opus is impossible. | Install ffmpeg; audio is sent as a file instead. |
| `VOICE_DAILY_CAP` | Daily voice-note cap reached. | Wait until tomorrow or raise `VOICE_DAILY_CAP`. |
| `TRANSCRIBE_NOT_CONFIGURED` | No `GROQ_API_KEY`. | Set it to accept voice notes. |
| `TRANSCRIBE_FAILED` | Transcription call failed. | Retry; check the key. |
| `TRANSCRIBE_EMPTY` | Audio had no recognisable words. | Re-record closer to the mic. |

### 5.6 Web and fetching

| Code | Meaning | What to do |
|---|---|---|
| `NO_SEARCH_KEY` | `BRAVE_API_KEY` is unset. | Set it; `fetch_url` still works without it. |
| `SEARCH_UNAUTHORIZED` | Brave rejected the key. | Replace the key. |
| `SEARCH_QUOTA` | Brave quota for the month is used up. | Wait for reset or upgrade. |
| `SEARCH_TIMEOUT` | Search provider did not answer. | Retry once. |
| `SEARCH_UNREACHABLE` | Could not connect to the provider. | Check host connectivity. |
| `SEARCH_FAILED` | Provider error or unusable payload. | Retry; if it persists, the provider changed its API. |
| `FETCH_TIMEOUT` | The page took too long. | Try a lighter page or the site's own summary. |
| `FETCH_FAILED` | DNS/TLS/connection failure. | Check the URL. |
| `FETCH_HTTP_ERROR` | Non-2xx response. | The page is gone or guarded. |
| `NO_IMAGES` | Image search returned nothing usable. | Rephrase the query. |

### 5.7 Reference tools and utilities

Shared network codes: `UNREACHABLE`, `TIMEOUT`, `HTTP_ERROR`, `TOO_LARGE`, `BAD_PAYLOAD`. Tool-specific codes:

| Code | Meaning |
|---|---|
| `NO_ARTICLE` | Wikipedia had no matching article. |
| `NO_WORD` | The dictionary had no entry. |
| `NO_RESULTS` | arXiv, Open Library or world news returned nothing. |
| `NO_PLACE` | The place name did not geocode. |
| `NO_WEATHER` | The weather source returned no data for those coordinates. |
| `NO_ROUTE` | No driving route between the two points. |
| `NO_RATE` | That currency pair is unsupported. |
| `NO_COIN` | None of the coins/tickers were recognised. |
| `NO_TEXT` | The PDF has no text layer (scanned). |
| `EMPTY_FEED` | The feed had no readable entries. |
| `EMPTY_SUB` | The subreddit returned no posts. |
| `NO_CHANNEL` | The YouTube channel could not be resolved. |
| `EMPTY_CHANNEL` | The channel feed had no recent videos. |
| `NO_ACCOUNT` | The Mastodon/Bluesky account was not found. |
| `EMPTY_TIMELINE` | The account or search had no posts. |

### 5.8 Apify scraping

| Code | Meaning | What to do |
|---|---|---|
| `APIFY_AUTH` | No token, or the token was rejected. | Set `APIFY_TOKEN`. |
| `APIFY_BILLING` | Apify account has no credit. | Top up. |
| `APIFY_CAP` | Monthly run cap reached. | Wait for reset or raise `APIFY_MONTHLY_RUN_CAP`. |
| `APIFY_RATE` | Rate limited. | Wait a minute. |
| `APIFY_SLOW` | The run did not finish in time. | Retry a narrower query. |
| `APIFY_UNREACHABLE` | Apify API unreachable. | Check connectivity. |
| `APIFY_EMPTY` | The Actor returned no items. | Try a broader query or another Actor. |
| `APIFY_PAYLOAD` | Unusable Actor output. | The Actor's schema changed. |
| `APIFY_FAILED` | Anything else in the run. | Retry, then check the Actor. |

### 5.9 Images

| Code | Meaning |
|---|---|
| `IMAGE_CAP` | Monthly picture cap reached (`IMAGE_MONTHLY_CAP`, default 60). |
| `IMAGE_BILLING` | The image provider has no credit. |
| `IMAGE_MODEL_GONE` | The configured image model no longer exists. |
| `IMAGE_PAYLOAD` | The provider returned an unusable body. |
| `IMAGE_SLOW` | Generation timed out. |
| `IMAGE_UNREACHABLE` | The provider was unreachable. |
| `IMAGE_EMPTY` | Generation produced no bytes. |
| `IMAGE_TOO_LARGE` | The image exceeds the delivery size limit. |
| `IMAGE_UPLOAD_FAILED` | Neither catbox nor uguu accepted it — delivery from bytes may still work. |
| `IMAGE_URL_INVALID` / `IMAGE_FETCH_FAILED` / `IMAGE_NOT_AN_IMAGE` | The returned URL was bad, unfetchable, or not an image. |
| `IMAGE_FAILED` | Anything else. |

### 5.10 Audio

| Code | Meaning |
|---|---|
| `AUDIO_BAD_URL` | Not a usable http(s) link. |
| `AUDIO_NOT_FOUND` / `AUDIO_HTTP` | 404 or non-2xx. |
| `AUDIO_UNREACHABLE` / `AUDIO_SLOW` | Host unreachable or too slow. |
| `AUDIO_NOT_AUDIO` / `AUDIO_NOT_A_FILE` | The link is a page, not a media file. |
| `AUDIO_TOO_LARGE` / `AUDIO_EMPTY` | Beyond the size limit, or zero bytes. |
| `AUDIO_FEED_EMPTY` / `AUDIO_FEED_NO_AUDIO` | Podcast feed had no playable enclosure. |
| `AUDIO_ARCHIVE_EMPTY` / `AUDIO_ARCHIVE_FAILED` | archive.org page had no file. |
| `AUDIO_EXTRACTOR_MISSING` | yt-dlp/ffmpeg not installed. |
| `AUDIO_EXTRACT_FAILED` / `AUDIO_EXTRACT_EMPTY` | Extraction refused or produced nothing (YouTube/SoundCloud blocks). |
| `AUDIO_BUSY` | Another extraction is already running. |
| `AUDIO_FAILED` | Anything else. |

### 5.11 Music

| Code | Meaning |
|---|---|
| `MUSIC_BUSY` | A generation is already running. |
| `MUSIC_MODEL_GONE` | The music model is gone. |
| `MUSIC_PAYLOAD` | Unusable provider response. |
| `MUSIC_PROVIDER_ERROR` | Provider-side error. |
| `MUSIC_BILLING` | No credit. |
| `MUSIC_SLOW` / `MUSIC_UNREACHABLE` | Timed out or unreachable. |
| `MUSIC_EMPTY` / `MUSIC_TOO_LARGE` | No bytes, or over the limit. |
| `MUSIC_SEND_FAILED` / `MUSIC_EXPIRED` | Generated but not delivered. |
| `MUSIC_FAILED` | Anything else. |

### 5.12 Plugin command failures (plain text)

These are the strings you actually see in chat. They are listed inline per command above; the recurring ones are:

- `This command only works in groups.` — a group command in a DM.
- `Admin only.` / `You are not an admin.` — sender lacks admin rights.
- `Bot is not an admin.` / `I need to be an admin to …` — promote the bot.
- `An error occurred while processing your command.` — the plugin threw; the stack goes to the bot's own chat.
- `Reply to a user or mention them.` / `Please mention a user to warn.` — missing target.
- `Failed to add user.` / `Failed to remove user.` — WhatsApp refused the change.
- `Invalid url` — the downloader rejected the link.
- `No results found.` — the downloader's search was empty.
- `Downloaded file is empty` — extraction returned zero bytes.
- `Sticker is too large to send.` — over 500 KB after conversion.
- `Conversion to MP3 failed.` / `Conversion to MP4 failed.` / `Reversing failed.` — ffmpeg trouble.
- `Command <name> not found` — `.help` for a command that is not loaded.

### 5.13 Channels, study, design, phone, PC and feeds

| Code | Meaning |
| --- | --- |
| `NO_CHANNEL` | No channel by that name, or the text is not a channel link. Give the `whatsapp.com/channel/…` link. |
| `NOT_ADMIN` | She only follows that channel; make her an admin in WhatsApp. |
| `CHANNEL_NOT_MADE` | WhatsApp did not create the channel. |
| `EMPTY_POST` · `EMPTY_STATUS` | Nothing to post: give words, a link or a picture. |
| `NO_PICTURE` | No picture to use: send one, tag one, or give a link. |
| `NOT_HERE` | The tool belongs to WhatsApp (stickers, statuses, channels); she cannot do it from this door. |
| `NOT_CONNECTED` | WhatsApp is not connected right now. |
| `NOTHING_PENDING` | A study "yes" with nothing waiting. |
| `PICK_INVALID` | A design pick that is not one of the options. |
| `AGENT_EXISTS` · `AGENT_UNKNOWN` · `TEAM_FULL` | Team agent already there, not found, or the team is full. |
| `RUN_UNKNOWN` · `RUN_NOT_DONE` · `RUN_HAS_NO_STEPS` · `ALREADY_SAVED` · `ALREADY_A_ROUTINE` · `AUTONOMY_OFF` | Reasons a finished job cannot be saved as a routine. |
| `PHONE_UNREACHABLE` | The paired phone is off, asleep or out of range. |
| `PHONE_DENIED` | You refused the request on the phone, or the permission is not granted. |
| `PHONE_BAD_ANSWER` | The phone answered in a form she could not use. |
| `ALREADY_CLOSED` | The phone or PC control session already ended. |
| `PC_NOT_CONFIGURED` · `PC_UNREACHABLE` | The PC helper is not set up, or not running. |
| `PROGRAM_MISSING` | A helper program (tesseract, LibreOffice, …) is not installed on the server. |
| `GOOGLE_AUTH` | The Google login has lapsed; sign in again with `/connect google`. |
| `NEEDS_APPROVAL` | She is waiting for your go-ahead (for example before adding a Todoist task). |
| `KEY_REFUSED` · `QUOTA` · `PLAN_LIMIT` | A service rejected the key, or the free allowance is used up. |
| `RATE_LIMITED` | A free model or service is busy: retry shortly. |
| `HTTP_402` · `HTTP_404` | A model is out of credit, or no longer exists. |
| `REPEATED_CALL` | She tried the same call twice in a row and it was stopped. |
| `CONFIRM_FIRST` | The action needs your yes first (for example changing her profile picture). |
| `COMMAND_BLOCKED` | A Mellow command that changes the bot itself, refused from conversation. |


---

## Part VI — What must be configured

Spectra degrades honestly: a tool whose key is missing is simply not offered, and a direct request gets a plain refusal rather than a fake answer. This is the map from variable to capability.

### 6.1 Required for her to speak at all

| Variable | Needed for |
|---|---|
| `OPENROUTER_API_KEY` | Every model call — chat, actions, documents, images, music. Without it, `NO_MODEL_CONFIGURED`. |
| `SPECTRA_ROUTE_CHAT` | The chat model list. Blank means no chat. |
| `SPECTRA_ROUTE_ACTIONS` | The model that decides which tools to call. |
| `SPECTRA_ROUTE_DOCS` | The document writer. |
| `SPECTRA_ROUTE_SUMMARIZE` | `/summarize` and chat summaries. |
| `SPECTRA_ROUTE_CHECKIN` | Scheduled check-ins. |
| `SPECTRA_ROUTE_INITIATIVE` | Her own first messages; blank falls back to the chat route. |
| `SPECTRA_ROUTE_ROUTER` | The tool router; blank falls back to chat. |
| `SPECTRA_ROUTE_PLAN` / `SPECTRA_ROUTE_STEP` | Goal planning and steps; blank falls back to chat. |
| `SPECTRA_RUN_*`, `SPECTRA_DAILY_RUN_SPEND_USD` | Goal-run limits; see 7.4. |
| `SPECTRA_AUTONOMY_KILL` | `1` stops new goal runs and pauses starting ones. |
| `SPECTRA_ROUTE_CRITIC` | Advisory action check; unset means disabled. |
| `SPECTRA_MORNING_BRIEF` / `SPECTRA_INBOX_TRIAGE` | Local HH:MM; blank means off. |
| `SPECTRA_RERANK_URL` / `SPECTRA_RERANK_KEY` / `SPECTRA_ROUTE_RERANK` | Optional memory reranker; unset keeps hybrid order. |
| `SPECTRA_VISION_MODELS` | Reading pictures and short clips he sends. |
| `OWNER_WHATSAPP_NUMBERS` | Who counts as you. Comma-separated digits, optional `+`. |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_OWNER_ID` | The Telegram lane, if you use it. |

### 6.2 Optional capabilities

| Variable | Unlocks | Without it |
|---|---|---|
| `BRAVE_API_KEY` | `web_search`, `search_images` | `NO_SEARCH_KEY`; she says she has no search key. `fetch_url` still works. |
| `RAPIDAPI_KEY` / `API_FOOTBALL_KEY` | The seven betting tools and the 08:00 card, across eleven divisions (API-Football) | Falls back to `FIVE_DOLLAR_FOOTBALL_KEY`; without both, the priced tools are not offered and `betting_log`, `betting_bets` and `betting_settle` still work. |
| `FIVE_DOLLAR_FOOTBALL_KEY` | The same tools on the five big leagues, Bet365 prices included | Live scores still work; the card needs one of the two keys. |
| `BETTING_DAILY_CALLS`, `SPECTRA_BETTING_PREVIEW_AT` | Football request budget (cap 90) and card time | Defaults: 90 calls, 08:00. |
| `GITHUB_TOKEN` | Higher GitHub rate limit for `github_repo` | Works, but hits 60 req/hour. |
| `APIFY_TOKEN` | All five scraping tools | The tools are not offered. |
| `APIFY_MONTHLY_RUN_CAP` | Monthly scrape budget (default 200) | `APIFY_CAP` at the default. |
| `IMAGE_MODEL`, `IMAGE_MONTHLY_CAP` | Picture generation (default cap 60) | Default model; `IMAGE_CAP` at 60. |
| `MUSIC_MODEL_SHORT`, `MUSIC_MODEL_FULL` | `compose_music` lengths | Built-in defaults. |
| `GROQ_API_KEY` | Voice-note transcription and Groq TTS | "I can't listen to voice notes yet"; `TTS_NOT_CONFIGURED`. |
| `GROQ_TTS_DAILY_CAP` | Daily spoken-reply budget | Default cap. |
| `TTS_PROVIDER`, `ELEVENLABS_*` | Higher-quality speech | Groq TTS, or no speech. |
| `GENIUS_API_KEY` | `.lyrics` | The command tells you to set the key. |
| `FFMPEG_PATH` | Stickers, mp3/mp4, reverse, voice-note conversion | `VOICE_CONVERT_UNAVAILABLE`; conversions fail. |
| `SPECTRA_HOME_CITY` | Default city for weather | Lagos. |
| `TIMEZONE` | Times, quiet hours, reminders, daily caps | `Africa/Lagos`. |
| `APPROVAL_TTL_MIN` | How long a draft stays approvable | 15 minutes. |
| `CONVERSATION_RETENTION_DAYS` | How long chat history is kept | Built-in default. |
| `SPECTRA_WEB_PASSPHRASE_HASH`, `SPECTRA_WEB_PORT` | The web console | Console disabled. |
| `SPECTRA_BACKUP_PASSPHRASE`, `SPECTRA_BACKUP_DIR` | Encrypted backups | No backups. |
| `MONGO_URL` | The legacy store | Local JSON/SQLite store. |
| `WARN_LIMIT` | Kicks after N warnings | 3. |
| `STATUS_ONLY_VIEW`, `STATUS_EXCEPT_VIEW`, `STATUS_DOWNLOAD_JID` | `.autostatus` behaviour | No statuses handled. |
| `BANK_NAME`, `BANK_NUMBER`, `BANK_ACCOUNT_NAME` | `.aza` | Prints `undefined`. |
| `STICKER_PACKNAME` | Sticker pack/author metadata | Default pack name. |
| `PREFIX` | Command prefixes | `!` and `.`. |

### 6.3 Where the files live

- `data/spectra.db` — memories, people, goals, reminders, events, documents index, guest access, audit. SQLite, WAL mode, migrations applied at boot.
- `data/docs/<id>/v<N>.md|.docx|.pdf` — document versions.
- `docs/TOOLBOOK.md` and `docs/TOOLBOOK.pdf` — this book.
- `data/` backups — encrypted when a passphrase is set.


### 6.4 Helper programs on the server

| Program | Used for | State on 14 Dec 2026 |
| --- | --- | --- |
| `ffmpeg` | `convert_media`, voice-note conversion | Installed |
| `yt-dlp` | `convert_special` `download_link`, `download_audio` | Installed |
| `tesseract` | `convert_special` `read_text`, `searchable_pdf` | Installed |
| `poppler` (`pdftotext`, `pdftoppm`) | PDFs: `pdf_to_images`, `read_pdf` | Installed |
| LibreOffice (`soffice`) | `convert_special` `office_to_pdf` | **Not installed** (the tool fails with `PROGRAM_MISSING`) |
| `pandoc` | Not used | Not installed |


### 6.5 Where she runs

- **The server** runs three processes under PM2: `spectra` (the brain, the WhatsApp and Telegram connections, the API and the dashboard), `spectra-browser` (her browser) and `spectra-desktop` (her visible desktop). Restart the brain with `pm2 restart spectra --update-env`.
- **The app** talks to the server over Tailscale, at the server's tailnet address, using a paired device token.
- **Her WhatsApp account** is a separate number from yours. `OWNER_WHATSAPP_NUMBERS` lists the numbers she treats as you.

---

## Part VII — Hard limits and timings

Knowing these prevents most "why didn't it work" moments.

### 7.1 Conversation and tools

- **3 tool rounds per turn.** She can call tools, read results, call again — three times. After that she must answer with what she has.
- **Fetch cap** on `fetch_url` (a few MB of text) and on reference tools; over-size is refused, never silently truncated.
- **Documents** are capped at 60,000 characters of Markdown.
- **One document rewrite per instruction**; failures roll back the version.
- **Vision** only for images and short clips sent to her; long videos are not analysed.

### 7.2 Messaging

- **Draft TTL** 15 minutes by default (`APPROVAL_TTL_MIN`).
- **Duplicate window** for `post_message`: the same text to the same person within 120 seconds is not resent.
- **`post_message` fan-out**: up to 10 people per call.
- **Draft text** up to 4,000 characters; guest replies up to 2,000.
- **Replies to her own messages**: when a guest tags one of her messages, her answer is sent as a reply under that message rather than as a loose line; a tag on anybody else's message is answered plainly.
- **Typing indicator**: on WhatsApp she shows "typing…" in the chat while she is actually composing, refreshed every few seconds and cleared the moment the reply lands — in DMs and in the groups you enabled.
- **Pictures per request**: up to 10, each sent as its own image.
- **Approval shortcut**: `yes <id>`, `no <id>`, `edit <id> <text>`; guests: `allow <id>`, `block <id>`.

### 7.3 Behaviour and personality

- **20 behaviour rules** maximum, each with an optional expiry (`minutes`, up to 43,200 = 30 days).
- Prefix/required-word values ≤ 60 characters; exact replies ≤ 800 and need a trigger; tone ≤ 300.
- Quiet hours are `HH:MM-HH:MM`, 24-hour, and may cross midnight.
- **One mood at a time**; intensity 1–5. Emotion intensity 0–1.
- Fixed safety rules cannot be overridden by a behaviour rule (`FIXED_RULE`).

### 7.4 Budgets

| Budget | Default | Variable |
|---|---|---|
| Scrapes | 200/month | `APIFY_MONTHLY_RUN_CAP` |
| Pictures | 60/month | `IMAGE_MONTHLY_CAP` |
| Voice notes | 100/day | `GROQ_TTS_DAILY_CAP` |
| Goal steps | 25/run | `SPECTRA_RUN_MAX_STEPS` |
| Goal model calls | 60/run | `SPECTRA_RUN_MAX_MODEL_CALLS` |
| Goal tool calls | 75/run | `SPECTRA_RUN_MAX_TOOL_CALLS` |
| Goal minutes | 30/run | `SPECTRA_RUN_MAX_MINUTES` |
| Goal cost estimate | $0.50/run | `SPECTRA_RUN_MAX_COST_USD` |
| All goal spend | $5/day | `SPECTRA_DAILY_RUN_SPEND_USD` |
| Unprompted messages | 5/day | `SPECTRA_PROACTIVE_MAX_PER_DAY` |
| Quiet hours | 22:00–07:00 | `SPECTRA_QUIET_START` / `SPECTRA_QUIET_END` |
| Weekly routine catch-up | 180 min | `SPECTRA_ROUTINE_CATCHUP_MIN` |

`/usage` shows the service caps with live spend; goal spend is in `list_runs` and `/goal`. A cost is marked unknown rather than zero when neither OpenRouter nor `SPECTRA_MODEL_PRICES` supplies a price.

### 7.5 Scheduled tasks

- **One run at a time.** Runs are sequential on purpose: this is a one-core box, and a long job that starves her replies is worse than a job that waits.
- **Step limit** 24 by default (`max_steps`, at most 60); **time limit** 60 minutes by default (`max_minutes`, at most 720). Either one stops the run and still delivers what it managed, and a once-off that is cut off waits paused so it can be resumed from its last step.
- **Milestone updates** every 25 minutes (`TASK_MILESTONE_MIN`) during a long run — silent until then, and one message when it finishes.
- **Catch-up is once.** A repeating task that fell behind runs once on the next check and then reschedules from the present. A `once` task missed by more than 6 hours (`TASK_CATCHUP_MIN`) is let go, and you are told it was missed.
- **Resume after a restart.** A run that was cut off is marked `interrupted`; the next run continues at the step after the last one written down, rather than starting over.
- **No messaging from inside a task step.** `ask_first` results wait until `send_task_result`; a task with `output: chat` posts only to the target you named.

### 7.6 WhatsApp itself

- **8 QR images per pairing attempt**; after that, restart the pairing flow.
- **Sessions are archived, never deleted** — re-pairing does not wipe your history.
- **Voice notes** must be ogg/opus for the native player; otherwise they arrive as audio files.
- **Group commands** need `.enable` before non-owners can use them, and many need the bot to be an admin.
- **Timed unmute** is in-process; a restart before the timer fires leaves the group muted.

---

## Part VIII — Index by intent

Use this when you know what you want but not what it is called.

### "I want to remember / be reminded"
`remember` · `remember_person_fact` · `remember_lesson` · `/memories` · `/forget` · `add_reminder` · `cancel_reminder` · `add_event` · `agenda` · `/reminders` · `/events`

### "I want something done on a schedule, or a long job run for me"
`schedule_task` · `list_tasks` · `manage_task` · `send_task_result` · `start_goal` · `list_runs` · `run_status` · `pause_run` · `resume_run` · `cancel_run`

### "I want to get something done"
`add_goal` · `complete_goal` · `drop_goal` · `add_win` · `/goals` · `/wins` · `/done` · `agenda`

### "I want to say something to someone"
`draft_message` + `/approve` · `post_message` · `delete_message` · `answer_guest_request` · `guest_thread` · `list_guest_messages` · `block_guest` · `unblock_guest` · `list_guests` · `list_groups` · `summarize`

### "I want a file"
`write_document` · `revise_document` · `convert_document` · `make_pdf` · `make_slides` · `make_picture` · `convert_image` · `/docs` · `read_pdf` · `send_toolbook`

### "I want something she can do with a file I sent"
Send it, then ask: `convert_document` (PDF/DOCX/Markdown/text) · `convert_image` (format, size, transparency) · `make_picture` (from HTML/SVG) · the picture a tool uses when no link is given is the last one you sent or tagged

### "I want her to act in WhatsApp, not just talk"
`react_to_message` · `send_sticker` · `save_sticker` · `post_status` · `set_profile_picture` · `draft_message` + `/approve` · `post_message`

### "I want a big job split up"
`delegate_tasks` (1–4 independent jobs, two workers at a time) · `schedule_task` · `list_tasks` · `manage_task`

### "I want to see what people posted"
`read_statuses` · `show_status`

### "I want to know what she can do"
`lookup_toolbook` · `send_toolbook` · `/help` · `.help` · `.menu`

### "I want to know something"
`web_search` · `fetch_url` · `wikipedia` · `define_word` · `world_news` · `news_headlines` · `football_results` · `football_fixtures` · `hacker_news` · `arxiv_search` · `find_book` · `github_repo` · `npm_package`

### "I want a quick answer from chat"
`.weather` · `.translate` · `.define` · `.calc` · `.shorten` · `.joke` · `.fact` · `.quote` · `.8ball` · `.meme`

### "I want to check something"
`get_weather` · `find_place` · `get_route` · `convert_currency` · `crypto_price` · `check_site` · `read_feed` · `reddit_posts` · `youtube_channel` · `mastodon_posts` · `bluesky_posts`

### "I want media"
`generate_image` · `search_images` · `send_audio` · `compose_music` · `speak_reply` · `.play` · `.yta` · `.ytv` · `.sticker` · `.take` · `.mp3` · `.mp4` · `.reverse` · `.vv` · `.lyrics`

### "I want to look at social accounts"
`instagram_posts` · `tiktok_posts` · `x_posts` · `maps_places` · `apify_run` · `.insta` · `.tiktok` · `.twitter` · `.fb`

### "I want to run the group"
`.add` · `.kick` · `.promote` · `.demote` · `.warn` · `.getwarn` · `.warnlist` · `.warnreset` · `.antilink` · `.welcome` · `.goodbye` · `.tag` · `.mute` · `.unmute` · `.gpp` · `.gcname` · `.gcdesc` · `.gclabel` · `.invite` · `.revoke` · `.leave` · `.ginfo` · `.enable` · `.disable` · `.delete` · `.edit`

### "I want to change how she is"
`set_instruction` · `clear_instruction` · `set_behaviour_rule` · `clear_behaviour_rule` · `set_mood` · `set_emotion` · `remember_lesson` · `revise_persona` · `note_choice` · `choose_nickname`

### "I want to run the bot"
`.ping` · `.uptime` · `.version` · `.menu` · `.help` · `.repo` · `.prefix` · `.setvar` · `.getvar` · `.delvar` · `.allvars` · `.setsudo` · `.delsudo` · `.getsudo` · `.block` · `.unblock` · `.restart` · `.update` · `.plugin` · `.delplugin` · `.antidelete` · `.autostatus` · `.aza` · `.jid` · `.lid` · `.qr` · `.mellow_command` · `/status` · `/usage` · `/whatsapp`

### "I want to know about her memory"
`memory_stats` · `/memories` · `/profile` · `/forget` · `remember` · `forget_memory`

### "I want her to post publicly"
`post_status` · `post_channel` · `create_channel` · `add_channel` · `follow_channel` · `list_channels` · `set_profile_picture`

### "I want to change her voice or her settings"
`settings_list` · `settings_propose` · `/settings` · `voice.fish` · `reply.voice` · `/model` · `/primary`

### "I want her to use my phone or my PC"
`phone_set_alarm` · `phone_calendar` · `phone_contacts` · `phone_notifications` · `phone_text_draft` · `phone_control` · `pc_control` · `pc_do` · `pc_approve` · `pc_auto` · `pc_stop` · `hand_off`

### "I want to study"
`study_tell` · `study_confirm` · `study_overview` · `study_plan` · `study_add_card` · `study_due_cards` · `study_answer` · `study_forget_course`

### "I want something designed"
`design_taste` · `design_taste_set` · `design_variants` · `design_critique` · `design_pick` · `design_gallery` · `make_picture`

### "I want to convert a file"
`convert_document` · `convert_image` · `convert_media` · `convert_data` · `convert_special`

### "I want my mail, calendar, tasks or notes"
`inbox_unread` · `inbox_recent` · `search_mail` · `calendar_events` · `todo_list` · `todo_add` · `notion_search` · `notion_page`

### "I want scores, prices or what is playing"
`football_live` · `football_table` · `competition_fixtures` · `football_odds` · `stock_quote` · `stock_history` · `now_playing`

### "I want to build a team of helpers"
`create_agent` · `list_agents` · `drop_agent` · `delegate_tasks` · `/agents`

### "Something did not work"
Part IX, the troubleshooting guide, and the audit log.

---

## Part IX — Troubleshooting: symptom, cause, fix

Every entry below happened, or nearly happened, in real use. Where it says "audit log", the line is written automatically, so she (or the dashboard's activity page) can show you the real reason.

### Messages and delivery

**"She says she posted a status, but I can't see it."**
*Cause:* A status is posted from **her** WhatsApp account, not yours. WhatsApp only shows a status to people who have the poster's number **saved as a contact**. The post itself is fine: the audit log's `status_posted` line has WhatsApp's own post id and how many people it reached.
*Fix:* Save her number (the account named "spectra bot") in your phone's contacts, ask her to post again, and look in the Updates tab. Statuses disappear after 24 hours.

**"Her check-ins, betting and email messages only appear when I switch to her account."**
*Cause:* They used to go to her own account's self-chat, which sits inside the account you are not logged in as.
*Fix:* Since 14 December they go to the first number in `OWNER_WHATSAPP_NUMBERS`, your everyday WhatsApp. If none is set she falls back to the self-chat. Reply from your number and she treats it as you.

**"A WhatsApp sticker, picture or sound did not arrive when I asked from Telegram or the app."**
*Cause:* Mellow commands deliver into the WhatsApp chat they are run from. From another door, text answers come back to you but files do not.
*Fix:* Ask her inside the WhatsApp chat. See Part 0C.

**"A voice note arrived as an audio file, not a voice note."**
*Cause:* The conversion to WhatsApp's voice format was not available, so she sent the file as plain audio (the audit log says `voice_note_degraded`).
*Fix:* Needs `ffmpeg` on the server (installed). If it persists, tell her the time.

### Her voice

**"She says she has only one voice."**
*Cause:* Her speaking voice is a setting (`voice.fish`), and she had not been told. Fixed on 14 December.
*Fix:* Say "change your voice to Sarah". Options: `sarah`, `hannah`, `paula`, `laura`, `selene`, `natasha`, `friendly`, `default`, or a 32-character Fish Audio voice id. She proposes it, you say yes, and the next voice note uses it. `default` is the male voice.

**"Voice notes stopped."**
*Cause:* Often a quota or a provider outage; the audit log has `voice_note_failed`. She falls back through Groq and a free OpenRouter voice before giving up.
*Fix:* `/usage` shows what is left. Say "reply in text" to turn voice replies off (`reply.voice`).

### WhatsApp Channels

**"She can't add my channel."**
*Cause:* Either WhatsApp refused the lookup (her message now says what it said), the link was not a channel link, or she is not an admin there.
*Fix:* Send the full `whatsapp.com/channel/…` link. In WhatsApp, open the channel, add the **"spectra bot"** number as an **admin**, then ask again. Following a channel (`follow_channel`) never gives her the right to post.

**"She says she follows the channel but can't post."**
*Cause:* Following and posting are different. Posting needs owner or admin rights (`NOT_ADMIN`).

### Models and answers

**"She did not answer, or answered after a long wait."**
*Cause:* The model chain failed. `TIMEOUT` means a model was too slow, `HTTP_402` that a provider is out of credit, `HTTP_404` that a model no longer exists, `RATE_LIMITED` that a free model is busy. A chain with a single model has no backup.
*Fix:* `/model` shows the chain and `/usage` the spend. Add a fallback model, or switch the first one. Retry in a minute for rate limits.

**"I said yes and she asked 'yes to what?'"**
*Cause:* A bare "yes" has nothing to attach to.
*Fix:* Reply to (tag) her message, or use the number she gave: `yes 12`. A "yes" inside a quoted or forwarded message never counts.

**"The memory search felt slower or less accurate for a moment."**
*Cause:* The reranker (`SPECTRA_RERANK_MODEL`) is a free model that fails about one call in ten. When it fails she uses her normal memory order, so nothing is lost. A refusal is retried once; a final failure writes `rerank_failed` with the reason to the audit log.

### Reading what you send

**"She can't read the text in my photo."**
*Cause:* Two things can stop it: the picture-describing models are rate limited (`RATE_LIMITED`; she now retries once after a few seconds), or the text-reading helper is missing (`PROGRAM_MISSING`).
*Fix:* `tesseract` is installed (since 14 December). Ask "what does this photo say?" to use `convert_special` `read_text`; send a clearer, closer photo if the table is small.

**"She can't open my PDF / Word file."**
*Cause:* `poppler` (PDF) is installed; LibreOffice (`office_to_pdf`) is **not**, so converting Word or PowerPoint to PDF fails with `PROGRAM_MISSING`.

**"She can't reach my phone" (`PHONE_UNREACHABLE`), or a phone session will not start.**
*Cause:* Her request reaches the phone only through the app's live connection. Two different faults look alike: the phone is **not connected** (the app was closed, killed by the phone's battery saver, or "listen for updates" is off), or it **is connected but did not answer** (the app is stuck, the power is off under Me, or Android has not granted the access it needs; "control" needs Accessibility access). Her message now says which one, and the audit log's `phone_request` line has `linked: true` or `false`, with `phone_link` lines showing when the phone connected and dropped.
*Fix:* Open the Spectra app and leave it open, keep "listen for updates" on, turn the phone power on under Me, allow the app to run in the background (no battery restriction), then ask again. A control session also needs Accessibility access.

**"A tool says it is not configured, or she says she does not have that tool."**
*Cause:* The mail, calendar, Todoist, Notion, stocks, football, Last.fm, OCR and uptime tools exist only when their key is set (Part 0B, section 20).
*Fix:* Set the key in `config.env` and restart.

### Logs and noise

**"The log is full of `TELEGRAM_POLL_FAILED … fetch failed`."**
*Cause:* The server could not reach Telegram for a moment (a network blip) and recovered on its own (`TELEGRAM_POLL_RECOVERED` follows). It was about 350 times in four days and is harmless.

**"`status_not_saved … UNSUPPORTED`."**
*Cause:* Someone posted a kind of status she cannot keep (not a picture, clip or text she can save). It affects only the saved copy.

**"`image_delivery_failed … IMAGE_FETCH_FAILED`."**
*Cause:* She was asked to send a picture from a link that would not download. Give a different link or send the picture itself.

### Memory

**"How much does she remember?"**
Ask "how many memories do you have?" (`memory_stats`). Remove one with `/forget <id>` or "forget that I …".

---

## Closing note

This book is written from the code, and a test fails if a tool exists that the book does not name. When a tool's arguments, defaults or error codes change, the book is wrong until it is regenerated — the codes here are the contract, so if a message in chat quotes a code that is not in Part V, treat the code as authoritative and the book as out of date.

To get a fresh copy: ask her, "send me the toolbook".
