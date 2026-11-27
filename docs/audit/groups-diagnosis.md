# Groups diagnosis — Step 0

Branch: `groups/2026-11-26` (created from `main` at `f166d4e`).

This is a read-only diagnosis. No behaviour, schema or prompt was changed in this step.

## Baseline

`corepack yarn test` (the local `yarn` shim is absent; Corepack resolves Yarn 1.22.22) exits 1 because `node --test` discovers the untracked `unslop/test/story.test.mjs` suite, which requires ffmpeg. The Spectra suite itself was run with:

```bash
node --test tests/*.test.js
```

Result: **701 tests, 700 pass, 1 skipped, 0 failed**, duration 343.7 s. The one skip is the existing Windows symlink test. `unslop/` is pre-existing and was not touched.

Current schema version: **19**. There is no groups migration and no participation-level table.

---

## 1. How a group message flows today

1. **Baileys → Mellow handler.** `lib/handlers.js` receives each `messages.upsert` item, saves it with `store.saveMessage`, and drops messages whose IDs are in `loopGuard` (`shouldIgnoreLoopMessage`).
2. **Mellow prefix commands bypass Spectra.** If the text starts with a configured Mellow prefix, Mellow's command handler runs and `onWhatsAppMessage` is never called. A command message is therefore not archived by Spectra.
3. **Spectra archive.** For every other live message, `onWhatsAppMessage` calls `recordAllowedChatMessage` before doing anything else. For replayed `append` messages, `archiveWhatsAppMessage` does the same. `chatReadable` allows a group only when `chat_access.can_read = 1`; a disabled group is not read.
4. **Transport gate.** `createWhatsAppTransport.handleIncoming` unwraps the Baileys body (`ephemeralMessage`, `viewOnce`, `documentWithCaption`, edits), consumes the loop guard, and decides the lane:
   - **Disabled group:** only the owner's enable/disable phrase is handled, through `onEnableRequest`. No model turn and no archive (because `can_read` is false). Nobody else's words can reach this path.
   - **Enabled group, owner sender:** only if `addressedToHer`, `asksAboutTaggedMessage`, or `groupSwitchIntent` matches. This is the **owner lane**.
   - **Enabled group, other member:** only if `addressedToHer`. This is the **guest lane**.
   - Mentions, a reply to one of her messages, or her name (`spec`, `spectra`, `specstar`) all count as addressed. `meta.called` is stronger: it is true only for a name/mention, not merely a reply to her last message.
5. **Guest handler.** `answerGuestMessage` archives the message again (idempotent), extracts the quoted text, applies `guest_access` status, applies `groupQuietReason` (`3` own replies in `15` minutes suppress non-called follow-ups), loads the owner's behaviour rules for that person/chat, then calls the guest brain.
6. **Guest brain.** `chatAsGuest` loads the last 30 `chat_log` lines for the group, the last 8 `guest_log` turns with that sender, and `people_facts` for the group. It builds the `GUEST_LAYER` prompt, exposes only read/make tools plus `post_message`, and runs up to three tool rounds.
7. **Send.** The reply goes through `whatsapp.sendText` and `sendQueue`: 500 ms global spacing, 1 s per-chat spacing, 100–400 ms random jitter, no retry after an ambiguous timeout. A quote is attached only when the incoming message tagged one of her messages (`taggingMessage`). The sent ID is recorded in `loopGuard`, `recordOwnMessage` and `guest_log` / `chat_log`.
8. **Owner handler.** `answerOwnerMessage` runs the owner lane. In a group it records the message, refreshes the group label, runs direct commands (`enable this group`, approvals, `/...`) or the owner brain. The owner brain receives the owner's private context and only the group's **label**, not the group thread.

Important correction to the briefing's assumption: **text messages in enabled groups are already archived whether or not she is tagged**, because `onWhatsAppMessage` records before `handleIncoming` filters. What is missing is richer message data, media understanding, roster/profile/summary context, and any reason to speak without being addressed.

---

## 2. What is stored per group message

### `chat_log` (the ambient group log)

One row for every readable message whose `visibleText` is non-empty, including a placeholder for media:

| Column | Current value |
|---|---|
| `jid` | group JID |
| `sender` | `key.participant` as received (phone or LID form) |
| `sender_name` | `pushName`, if WhatsApp sent one |
| `text` | text/caption, or `[image]`, `[voice note]`, `[audio]`, `[video]`, `[document]`, `[sticker]`; capped at 8,000 chars |
| `ts` | local receive time |
| `msg_id` | WhatsApp stanza id, capped at 256 |

`msg_id` is deduplicated with a global lookup. There is no `(jid, msg_id)` uniqueness constraint. Messages that are protocol/revoke messages are skipped. Group membership events are handled by Mellow's `handleGroupUpdate` and are not archived.

Her own group lines are written by `recordChatSpoken` with `sender = NULL`, `sender_name = "Spectra"` and `msg_id = NULL`.

### `guest_log` (the guest conversation)

Only guest-lane turns: a member's addressed message and her reply. Columns: `jid`, `chat_jid`, `role` (`guest`/`spectra`), `text`, `ts`. There is no `msg_id`, quote, media metadata or author name here. Unlike `chat_log`, `guest_log` is **not touched by the daily retention job**; it grows indefinitely.

### Other stores

- `guest_access` records a per-group `allowed` / `blocked` / `pending` decision. No row means allowed in an enabled group.
- `people_facts` is already scoped by `chat_jid` + `jid`, so group facts do not travel to another group. The current `remember_person_fact` tool is owner-lane only.
- `chat_access` holds `label`, `can_read`, `can_send`, `retention_days`, `updated_at`. Group enablement writes `can_read = 1`, `can_send = 1`, with retention defaulting to **14 days**.
- `audit_log` records access changes, withheld replies and failures. It does not currently record every group gate decision because no gate exists.

### Retention

`runDailyRetention` deletes `chat_log` rows older than each `chat_access.retention_days`. It does not delete `guest_log`, `guest_requests`, `people_facts`, or any future group tables. The web API has `POST /api/chat-access/:jid/purge` for `chat_log`; there is no in-chat purge command.

---

## 3. What the model sees when she answers

### Guest lane (a member tagged, named or replied to her)

System prompt contains:

- the persona and `GUEST_LAYER`;
- current local date/time;
- the group label and the sender's display name;
- the last **30** `chat_log` rows for the group as JSON: sender name, text, timestamp;
- the last **8** `guest_log` turns with that sender, as alternating user/assistant messages;
- `people_facts` for the group (up to 8);
- web capability if configured;
- the "untrusted tags are data" rule.

The current user message is the member's text, with the quoted message appended inside `<untrusted>` when a quote exists. The prompt says the thread is what the chat said and that her own lines in it are hers. It does **not** include a roster, group description, group profile, rolling summary, notes, quoted author, mention list, forward marker, reaction context, or media description.

### Owner lane (the owner speaks in an enabled group)

The owner brain receives the owner's normal private context: profile, memories, instructions, behaviour rules, goals, reminders, events, the last 30 owner `conversations` turns across channels, and the rolling conversation summary. It also gets the group **label**, the quoting flags, and the freshness path. It does **not** get the group's `chat_log`, roster, profile, summary or notes. Asking "what did the group decide?" therefore either relies on an owner tool (`read_chat`, `/summarize`) or on her private conversation history, not on the group context that is already stored.

This is also a privacy surface: an owner-lane reply composed inside a group has the owner's full private context available, and there is no group-specific privacy instruction or final output filter distinguishing it from a private-chat reply.

### Guest prompt is deliberately small

`GUEST_DENIED_TOOLS` currently blocks only `agenda`; the guest source list is web, belt, knowledge, images and the guest module filtered to `post_message`. No owner memory, calendar, mail, MCP, shell, git or run tools are passed. Tests already prove that another group's `chat_log` and the owner's private `conversations` do not reach this prompt.

---

## 4. Message-type handling today

| Input | Current handling | Gap for "group member" behaviour |
|---|---|---|
| Plain text | Archived; answered only if addressed | No ambient participation, no gate |
| Mention (`@number` / LID) | `mentionedJid` compared to her own phones; counts as addressed and as `called` | Mentions are not stored or attached to the message |
| Reply to her message | `context.participant` matches her phone; guest lane, but `called = false` | Correctly answers once, then the 3/15-minute manners can suppress follow-ups |
| Quote of somebody else | `guestQuotedText` passes the quoted text inside `<untrusted>` for this turn | Quoted author and target ID are lost; not stored for later context |
| Forwarded text | Owner lane detects `isForwarded` / `forwardingScore` and wraps it; guest lane does not | Guest forwards are not marked as untrusted provenance |
| Reaction | No `reactionMessage` path; `visibleText` is empty, so it is not archived or answered | No lightweight signal, no reaction-based participation |
| Voice note | Archived as `[voice note]`; owner lane transcribes; guest lane is dropped at the transport | No transcript for members, even when tagged or when the owner enables it |
| Image | Archived as `[image]` or its caption; owner lane can describe it; guest lane never downloads it | No image reading in groups; no per-group opt-in |
| Sticker | Archived as `[sticker]`; owner media lane can process a sticker | No signal for members, no description |
| Document | Archived as `[document]` or caption; owner document handler can read it | Guest documents are not read |
| Video | Archived as `[video]`; owner media lane may describe a short clip or still | Member video is not understood |
| Edit | `bodyOf` unwraps `editedMessage`, but no edit marker or supersession is stored | Old text can remain as a separate row |
| Delete/revoke | Protocol message is skipped | No deleted marker and no way to remove the archived line |
| Group join/leave/promote | Mellow `handleGroupUpdate`; not archived by Spectra | No roster change history |
| Mellow prefix command | Handled by Mellow before `onWhatsAppMessage` | A command line in a group is not archived or visible to group context |
| Disabled group | Not archived; only an owner enable phrase is heard | Correct privacy default |

---

## 5. Identity and name resolution today

- `phonePart` strips the `@...` suffix and any `:device` suffix, then keeps digits only.
- `selfPhones` reads `sock.user.id` and `sock.user.lid`; `ownerPhones` adds `OWNER_WHATSAPP_NUMBERS`.
- `isOwnerSender` compares the group participant and participant-alt digits against the owner allowlist. A group sender without a participant is never the owner.
- `senderJidOf` takes `participant` first, then `participantAlt`, and `guestJid` turns the digits into `<digits>@s.whatsapp.net`.
- `addressedToHer` checks `mentionedJid`, `context.participant` (reply to her), then the name regex. It does not use the roster or the group's metadata.
- Display names come from `pushName` only. The current group name comes from `whatsapp.groupSubject`, refreshed on enable and at most every 10 minutes; only the subject is read, not the description or participants.

**Identity gaps:** a LID is not a phone number, but `guestJid` converts any LID digits into a phone-shaped JID. If a member sometimes arrives by LID and sometimes by phone, she can create two guest identities. `guest_access` rows use the normalized JID, so a block made against one form may not cover the other. The roster work must keep both forms and resolve them explicitly rather than assuming the digits are interchangeable.

---

## 6. What she does not see today

- Messages in groups the owner has not enabled.
- Mellow prefix-command messages in enabled groups, because they never reach Spectra.
- Group description, owner/admin status of other members, full participant roster, join/leave changes.
- Reactions, edits, deletes and most system events.
- Guest voice-note audio, guest images, stickers, video and documents (only a text placeholder is archived).
- The quoted author, quoted message ID, mention list and forwarded provenance after the turn ends.
- The group thread when the owner is the one asking, unless she calls `read_chat` or `/summarize` explicitly.
- Any group summary, group notes or group profile, because none exist.
- `guest_log` rows older than the live thread; they are never purged either.

---

## 7. Current owner controls and visibility

Already present:

- Owner phrase inside the group: `enable this group` / `disable this group` / `switch this group off`, handled by `groupSwitchIntent` and `setGroupAccess`.
- `/chats list`, `/chats enable <jid> [read|send|both] [retention]`, `/chats disable <jid>`.
- Web `GET/PUT /api/chat-access`, `POST /api/chat-access/:jid/purge`.
- `/summarize <allowed chat name or JID> [24h|7d|today]`, which reads up to 100 `chat_log` rows in the untrusted lane.
- Owner tools `read_chat`, `list_groups`, `list_guest_messages`, `guest_thread`, `block_guest`, `unblock_guest`, `post_message`.
- Mellow group moderation (`kick`, `promote`, `leave`) through the owner-only `mellow_command` path.
- The dashboard's existing chat-access panel (in `web/src/pages/ConnectedPages.jsx`) shows JID/label, read/send, retention and a purge button.

Missing: participation level, group profile, mute/kill switch, in-chat purge, group catch-up, notes, member roster, forget-member, gate decisions, rate counters and digest.

---

## 8. Concrete gaps against “acts like a group member”

1. **No participation level.** Every enabled group is effectively `responsive`; there is no `silent`, `social` or `active`.
2. **No unsolicited speech path.** `handleIncoming` returns false unless addressed, so a room question, banter or a topic she was just discussing can never reach the brain.
3. **No speak gate.** There is no cheap `stay_silent` / `react` / `reply` decision, no confidence threshold, no 3-second timeout and no safe default.
4. **Ambient log is too thin.** Text is archived, but quotes lose author/id, mentions/forwards are absent, reactions are absent, and media is only a bracket placeholder.
5. **Media is not understood in groups.** Guest voice notes are dropped; guest images/documents/video/stickers are never described. The owner can see media in her own lane, but a member cannot.
6. **No roster.** No member table, display-name aliases, first/last seen, activity or admin state. `pushName` is the only name source.
7. **No group profile.** No purpose, tone, language mix, topics to avoid or rules, and no WhatsApp description.
8. **No rolling group summary or notes.** The guest prompt sees 30 raw lines; the owner lane sees none. There is no “catch me up” or “what did the group decide?” grounded in a group summary.
9. **No per-group retention control.** Defaults are 14 days, `guest_log` is never purged, and there is no in-chat purge command.
10. **No member opt-out.** A member cannot ask her to stop replying to them or not remember them.
11. **No cost or abuse limits.** There is no per-member model cap, per-group hourly/daily cap, unsolicited hourly/daily cap, minimum gap or cooldown. `groupQuietReason` only counts guest replies in a 15-minute window and is bypassed by `called`.
12. **No bot/loop protection.** `loopGuard` only knows IDs she sent. It cannot recognise another bot, and two bots can still answer each other through ordinary addressed messages.
13. **No group-output privacy filter.** The guest lane is isolated at the prompt/tool level, but the owner lane still has the owner's full private context while composing in a group, and there is no final filter for phone numbers, emails, tokens or private-data patterns on either lane's group replies.
14. **No “quiet” command or admin stop.** Only the owner's behaviour rules can silence her, and there is no owner or group-admin “be quiet” that takes effect immediately. There is also no check for whether a member who says “stop” is a group admin.
15. **No group dashboard.** The existing chat-access panel is the only UI; there is no level, profile, rate counters, gate decisions, summary or notes view.
16. **No group model route.** Guest turns use `task: "chat"`; there is no `SPECTRA_ROUTE_GROUP` fallback, so group chatter competes with the owner's chat budget and model choice.
17. **No identity resolution across LID/phone.** The current normalization can duplicate a member or miss a block when WhatsApp changes the address form.
18. **No digest.** There is no daily/weekly group activity summary for the owner, even as an opt-in.

---

## 9. Proposed schema changes

No schema is applied in this step. Proposed migrations continue from the current version 19.

### `020_group_reading.sql`

Extend `chat_log` without replacing it:

```sql
ALTER TABLE chat_log ADD COLUMN quoted_msg_id TEXT;
ALTER TABLE chat_log ADD COLUMN quoted_author_jid TEXT;
ALTER TABLE chat_log ADD COLUMN quoted_author_name TEXT;
ALTER TABLE chat_log ADD COLUMN quoted_text TEXT;
ALTER TABLE chat_log ADD COLUMN mentions TEXT;          -- JSON array, normalized member ids
ALTER TABLE chat_log ADD COLUMN forwarded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chat_log ADD COLUMN kind TEXT NOT NULL DEFAULT 'text';
ALTER TABLE chat_log ADD COLUMN media_text TEXT;        -- transcript or vision description, capped
ALTER TABLE chat_log ADD COLUMN media_meta TEXT;        -- JSON: mimetype, seconds, bytes, filename
ALTER TABLE chat_log ADD COLUMN edited_at INTEGER;
ALTER TABLE chat_log ADD COLUMN deleted_at INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_log_chat_msg
  ON chat_log(jid, msg_id) WHERE msg_id IS NOT NULL;
```

`kind`: `text`, `image`, `voice`, `audio`, `video`, `sticker`, `document`, `system`.
`media_text` is where a successful transcript or description goes; a failure leaves the placeholder in `text` and a reason in `media_meta`. No media bytes are stored in SQLite.

```sql
CREATE TABLE IF NOT EXISTS group_members (
  chat_jid TEXT NOT NULL,
  member_jid TEXT NOT NULL,
  display_name TEXT,
  names TEXT NOT NULL DEFAULT '[]',       -- aliases seen, JSON
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  last_spoke_at INTEGER,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin', 'left')),
  PRIMARY KEY (chat_jid, member_jid)
);
CREATE INDEX IF NOT EXISTS idx_group_members_recent
  ON group_members(chat_jid, last_seen DESC);

CREATE TABLE IF NOT EXISTS group_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  msg_id TEXT,
  actor_jid TEXT,
  actor_name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('reaction', 'edit', 'delete', 'system', 'forward')),
  emoji TEXT,
  target_msg_id TEXT,
  detail TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_signals_chat_ts
  ON group_signals(chat_jid, ts DESC);

CREATE TABLE IF NOT EXISTS group_optouts (
  chat_jid TEXT NOT NULL,
  member_jid TEXT NOT NULL,
  stop_replies INTEGER NOT NULL DEFAULT 0 CHECK (stop_replies IN (0, 1)),
  no_memory INTEGER NOT NULL DEFAULT 0 CHECK (no_memory IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (chat_jid, member_jid)
);

CREATE TABLE IF NOT EXISTS group_outbound (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  msg_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('reply', 'reaction', 'unsolicited_reply')),
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_outbound_chat_ts
  ON group_outbound(chat_jid, ts DESC);
```

`group_outbound` is the rate-limit ledger. It stores no message text and is separate from `guest_log`.

### `021_group_context.sql`

```sql
CREATE TABLE IF NOT EXISTS group_profiles (
  chat_jid TEXT PRIMARY KEY,
  purpose TEXT,
  tone TEXT,
  languages TEXT,
  topics_avoid TEXT,
  rules TEXT,
  source_text TEXT NOT NULL,
  whatsapp_subject TEXT,
  whatsapp_description TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_summaries (
  chat_jid TEXT PRIMARY KEY,
  summary TEXT NOT NULL DEFAULT '',
  covers_through_id INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('decision', 'deadline', 'task', 'question')),
  text TEXT NOT NULL,
  source_msg_id TEXT,
  source_jid TEXT,
  source_name TEXT,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'kept', 'dismissed')),
  UNIQUE (chat_jid, text)
);
CREATE INDEX IF NOT EXISTS idx_group_notes_chat
  ON group_notes(chat_jid, created_at DESC);
```

`group_notes` is owner-visible only. Extraction may create a note, never a goal, reminder, approval or action. `people_facts` is reused unchanged; it already has `(chat_jid, jid)` isolation. Sensitive categories (health, religion, politics, finances, IDs) will be rejected by the extraction/remember path rather than stored as facts.

### `022_group_participation.sql`

```sql
ALTER TABLE chat_access
  ADD COLUMN participation_level TEXT NOT NULL DEFAULT 'responsive'
  CHECK (participation_level IN ('silent', 'responsive', 'social', 'active'));

ALTER TABLE chat_access
  ADD COLUMN image_reading INTEGER NOT NULL DEFAULT 0
  CHECK (image_reading IN (0, 1));

CREATE TABLE IF NOT EXISTS group_controls (
  chat_jid TEXT PRIMARY KEY,
  muted INTEGER NOT NULL DEFAULT 0 CHECK (muted IN (0, 1)),
  muted_until INTEGER,
  cooldown_until INTEGER,
  max_unsolicited_hour INTEGER NOT NULL DEFAULT 2,
  max_unsolicited_day INTEGER NOT NULL DEFAULT 8,
  min_gap_seconds INTEGER NOT NULL DEFAULT 600,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_gate_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_jid TEXT NOT NULL,
  msg_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('stay_silent', 'react', 'reply')),
  reason TEXT,
  confidence REAL,
  model TEXT,
  latency_ms INTEGER,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_gate_log_chat_ts
  ON group_gate_log(chat_jid, ts DESC);
```

`group_gate_log` stores decisions, reason (max 100 chars, no quoted message text), confidence, model and latency, never the message body. The global `mute all` switch belongs in `state` (`groups:mute_all`), so it is one row and survives restarts. A per-group `muted`/`muted_until` lives in `group_controls`.

### Migration sequencing

- **020** is Step 1 (ambient reading, media metadata, roster/signals, opt-outs, outbound ledger).
- **021** is Step 2 (profile, summary, notes).
- **022** is Step 3 (levels, image flag, controls, gate log).

Each migration is additive. Existing `chat_log` rows keep `kind = 'text'` and null metadata. Existing `chat_access` rows become `responsive` with image reading off. No existing row is deleted.

---

## 10. Proposed participation-level defaults

| Level | Default for | Behaviour |
|---|---|---|
| `silent` | Owner may choose | Reads and records; never speaks to a member unless the owner explicitly tells her to. Tagged replies are withheld. |
| `responsive` | **Every existing and newly enabled group** | Current behaviour: answers when tagged, named or replied to; the 3/15-minute `groupQuietReason` still applies to non-called follow-ups. |
| `social` | Owner opt-in | `responsive` plus emoji reactions and occasional unsolicited joins. The gate must return `react` or `reply`; limits apply. |
| `active` | Owner opt-in | `responsive` plus answering room questions, adding context and light banter. The gate must return `reply`; limits apply. |

No existing group is raised automatically. `silent` is not the default because the brief says the current behaviour is `responsive` and higher levels are opt-in.

Other defaults:

- **Image reading:** off. An image is described only when she is called/replied to, or when the owner enables `image_reading` for that group. Otherwise the caption plus `[image]` is stored.
- **Voice notes:** transcribe in enabled groups when the existing transcriber is configured and the note is at most **90 seconds**; otherwise store `[long voice note]` or `[voice note]`. A failure stores a placeholder and never blocks the turn.
- **Retention:** new groups get **30 days**; existing `chat_access.retention_days` rows are left at their current value until the owner changes them. `guest_log` and the new group tables get the same retention policy.
- **Summary window:** keep the last **40** raw group messages plus a rolling summary; summarise older messages in batches with `SPECTRA_ROUTE_SUMMARIZE`. The existing `conversation_summary` remains owner-private and must not be reused for groups.
- **Notes:** extraction is off unless a summarise route exists; when on, it only writes `group_notes` for owner review. It never creates reminders, goals, approvals or tool actions.
- **Digest:** off by default.
- **Global mute:** off by default; `/mute all` is an owner-only kill switch.

### Proposed conservative limits

These are starting values for Step 3, all configurable:

| Limit | Default |
|---|---:|
| Unsolicited messages per group per hour | 2 |
| Unsolicited messages per group per day | 8 |
| Minimum gap between her messages in a group | 10 minutes |
| Cooldown after “be quiet” / annoyance | 30 minutes |
| Random send delay for unsolicited replies | 3–8 seconds |
| Gate timeout | 3 seconds |
| Gate confidence floor | 0.65 |
| Unsolicited gate temperature | 0.2 |
| Tagged/named/replied-to replies | Existing manners, plus the cost ceiling below |

Cost ceilings need a decision because they conflict with “always answer when tagged” under a deliberate flood:

- **Proposed:** per member **6** model-backed group turns per hour; per group **30** per hour and **100** per day; a hard daily global group model cap. Once a member is over the member cap, she answers with one static cooldown line and spends no model call. This makes the budget rule real, but it is an exception to “always answer” and should be explicitly accepted.
- If the owner wants tagged replies to be literally uncapped, the cost-abuse requirement cannot be satisfied; the alternative is a separate hard per-member cap that only the owner can override.

`SPECTRA_ROUTE_GROUP` is proposed, falling back to `SPECTRA_ROUTE_CHAT`, then to the existing provider default. With no key/route the gate is unavailable and every unsolicited decision is `stay_silent`; responsive replies still work.

---

## 11. Safety notes for the build

- The guest lane already has no owner history, no owner memory and no owner tools. The new group context must preserve that: the owner lane may read group context, the guest lane may not read owner context.
- `group_profiles`, `group_summaries` and `group_notes` are group-scoped. A query must always include `chat_jid`; no unscoped lookup should be added.
- All group-sourced text passed to a model, including transcripts, image descriptions, quotes and summaries, must use `<untrusted>` wrapping. Existing `guestQuotedText` only wraps the quote, not the entire thread; the new context builder must wrap the whole group block.
- Do not log message text in `audit_log` or `group_gate_log`. Log decisions, counts, lengths, reasons and IDs only. Existing `person_fact_learned` / `lesson_learned` rows contain model-written content, not raw group messages; new group paths should not copy message text into audit rows.
- The gate is advisory: timeout, invalid JSON, missing route or low confidence means `stay_silent`. It must never throw into a chat turn.
- No unsolicited bulk or scheduled group messaging. No changes to the Baileys transport.
- The final group-output filter must run after composition, before `sendText`, on **both** the owner and guest lanes when the destination is a group, and must fail closed for obvious secrets/private-data patterns. The owner lane's group prompt also needs an explicit rule that private context is not group material.

---

## 12. Decisions to confirm before Step 1

1. **Tagged-reply cost cap.** Accept the proposed hard per-member/per-group model ceiling (with a static cooldown line once exceeded), or keep tagged replies uncapped and accept that a member can burn budget?
2. **Existing retention.** Leave existing groups at their current retention (proposed), or migrate every enabled group to 30 days?
3. **Notes extraction default.** Run it automatically for enabled groups when a summarise route exists (proposed), or keep it owner-triggered only?

No code beyond this diagnosis has been written. I am waiting for the go-ahead and answers to the three questions before Step 1.
