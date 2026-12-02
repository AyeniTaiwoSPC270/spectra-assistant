# Spectra app: channels and chat (Plan 2A)

Status: approved by the owner on 2026-12-02. Builds on `2026-12-02-spectra-app-design-system.md` and the Plan 1 app (pairing, Home).

## Decisions

| Question | Decision |
| --- | --- |
| What is #general | The one continuous conversation she already has across Telegram, WhatsApp and the app. The app shows all of it. |
| What is a topic channel | A thread with its own message history and focus. She answers there with that channel's teammate in mind. She still has the owner's memories, goals and tools, and every safety rule is unchanged. |
| Who creates channels | The owner, in the app: a name and optionally one existing teammate. |
| How a message is sent | The server accepts it at once and the reply arrives as a live event and is stored. A closed app or a lost signal loses nothing. |
| Split | 2A is this document: stored channels, chat endpoints, the Chat screen, tap-through from Home. 2B is the Team screen and the create-a-teammate picker. |

## Data

Migration 031, self-contained (no foreign keys, `IF NOT EXISTS`) so an older database always opens:

- `channels(id, name, agent, read_through, created_at, archived_at)`. A live name is unique. `agent` is a teammate's name or null. `read_through` is the id of the last message the owner has seen.
- `channel_messages(id, channel_id, role, agent, text, ts)`. `role` is `user`, `assistant` or `agent` (a teammate's report).
- #general is not a row. Its messages are the existing `conversations` table, and its read marker is the `state` key `app:general:read`.

Rules: a name is 2 to 24 lowercase letters, digits, dashes or underscores, starting with a letter; `general` is reserved; at most 12 live channels; a teammate must exist; a message is at most 8000 characters.

## How a topic-channel turn runs

1. The server stores the owner's message in `channel_messages`, then returns `202 { accepted, messageId }`.
2. A stop or continue word is handled before the model, exactly as on Telegram and WhatsApp (`ownerStopIntent`, `applyOwnerStop`). It never reaches the model, and it works even when every provider is down.
3. Otherwise the turn is queued. App turns run one at a time.
4. The brain runs with a `thread` option: its history is the channel's last 30 messages, and one paragraph is added to her prompt naming the channel and its teammate. Memories, goals, tools, approvals, the taint hold and the worker rules are untouched. The brain does not save anything for a thread; the caller does.
5. Reports from `delegate_tasks` are saved as `agent` messages under the channel's teammate, then her reply is saved as `assistant`, so a report appears before her summary of it.
6. A `channel_message` event is emitted for every message saved. A failed turn saves a short, plain apology from her instead of leaving the owner waiting.

A #general turn runs through the existing `chatText` path unchanged, apart from the stop interception in step 2.

## Server API (`/api/app`, bearer token or open under no-auth)

| Route | Does |
| --- | --- |
| `POST /channels` `{name, agent?}` | Create. 201 with the channel, or 400 with a code (`BAD_NAME`, `RESERVED`, `NO_SUCH_AGENT`, `TOO_MANY`, `NAME_TAKEN`). |
| `DELETE /channels/:id` | Archive. |
| `GET /channels/:id/messages?beforeId&afterId&limit` | Messages, oldest first. `:id` is `general` or a number. |
| `POST /channels/:id/messages` `{text}` | Send. 202, or 400 for empty or too long text, 404 for an unknown channel. |
| `POST /channels/:id/read` `{through}` | Move the read marker forward. |
| `GET /home` | Now lists #general plus the stored channels, with real unread counts and a working state while a turn runs. Teammates without a channel no longer appear. |

## App

- **Chat screen:** the owner's bubbles in `primary`, Spectra's in `surface` with a small Spectra, a teammate's in `surface` with their blob and name. A composer with a Send button and a Stop button that shows while a turn is pending. The top bar shows the channel name and, for topic channels, a back arrow.
- **Her face:** the avatar shows the thinking face while a turn is pending and the idle face otherwise.
- **Navigation:** the Chat tab is #general. Tapping a Home row opens that channel. Tapping her corner avatar on any other screen opens #general.
- **Create channel:** a "New channel" button at the end of the Home list opens a dialog with a name field and the existing teammates as choices. When it is created the dialog closes and the new row appears on Home by itself.
- **Sending:** a message shows at once as pending. If the send fails it shows "Not sent. Tap to retry". The live event stream and a 30-second poll keep the list current.

## Left out

The Team screen and picker (2B). Memory extraction from topic-channel messages, so facts mentioned inside a topic channel do not yet become memories. Voice, files, search, message editing. Notifications while the app is closed (Plan 3).
