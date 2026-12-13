# Spectra app: separate chats, a drawer shell and settings

Date: 2026-12-13. Branch: feat/agent-capabilities. Status: approved in conversation ("do everything together,
write the spec and execute it, no plans, just a todo").

## Goal

Make the Android app feel like Claude's: you open it on a greeting and a big message box, a New chat is a fresh
conversation, old chats live in a history you can search, rename, pin and delete, an incognito chat saves nothing,
and a Settings area (Account, Usage, Appearance, Capabilities, Privacy, Connections, Notifications) replaces the
old "You" tab. The look stays Spectra's own Prism look; only the structure follows the screenshots.

Not in this build: Characters chats (opening a chat with a character that has its own voice), wake word, a
per-chat persona/project folder, a device list in Settings. They are left out on purpose, see "Not yet".

## What exists today (and is reused)

- `channels` + `channel_messages` (migration 031): separate threads with their own messages and an optional
  teammate. Capped at 12, named `#lowercase`. `#general` is not a row; it is the shared `conversations` stream that
  WhatsApp and Telegram also use.
- `appChat.js` runs a turn for a channel (`runTurn(text, thread)`) and the brain reads only that thread's last 30
  messages (`channels.turns`) while memory, goals and tools stay shared (`threadNote`).
- The app polls `/api/app/channels/:id/messages` and gets `channel_message` events.
- Android already has theme (System/Light/Dark), model usage, memory, primary channel, powers, control and unpair.

## Design

### Chats are channels with a `kind`

Migration 049 adds to `channels`: `kind` (`channel` default, or `chat`), `title`, `pinned`, `updated_at`.
A chat gets a generated unique `name` (`chat-<base36 time>-<n>`) so the live-name index still holds; the name is
never shown. Legacy channels keep `kind = 'channel'`, are not counted against anything new, and still appear in
Today (the old Home) as topic channels with teammates.

- Cap: 500 live chats. The 12 limit applies to topic channels only.
- Title: free text, at most 80 characters. A new chat has no title until its first user message; then the title is
  the first line of that message cut to 48 characters at a word boundary. No model call. The owner can rename.
- `updated_at` moves on every message in the chat. History is ordered pinned first, then newest.
- Main (`general`) is always the first row of history, labelled "Main", marked `main: true`. It cannot be renamed,
  pinned off or deleted.

### Incognito chats live in memory only

`POST /api/app/chats {incognito:true}` returns an id `i-<random>`. Messages for it are held in a Map inside
`appChat`, never written to `channels`, `channel_messages`, `message_runs`, the library, `conversations` or
memory. For a turn in one:

- the brain gets `thread.incognito = true` and `thread.turns` (the in-memory history) instead of the database;
- memory retrieval is skipped (no memories, no reranking), the memory-writing tools (`remember`, `update_profile`,
  `forget`, standing instructions, lessons) are removed from the turn's tools, and the system prompt says this
  chat is incognito and she must not claim to remember it later;
- pictures and files she makes are returned in the reply but not registered in the library.

An incognito chat is dropped when the app deletes it, when the server restarts, or after 2 idle hours. Usage
counts (tokens, spend) are still recorded because they hold no content. Incognito is not a privacy promise against
the model provider: the app says "Not saved to your history or memory", not "private".

### API (all owner-only, CSRF on writes, like the existing channel routes)

| Route | Does |
| --- | --- |
| `GET /api/app/chats?q=` | `{ items: [{ id, title, pinned, main, updatedAt, preview, unread, agent }] }`; `q` matches title and message text, case-insensitive, max 50 hits, at most 200 chars |
| `POST /api/app/chats` | body `{ incognito?: boolean }` -> `201 { id, title, incognito }` |
| `PATCH /api/app/chats/:id` | body `{ title?, pinned? }`; refused for Main and incognito |
| `DELETE /api/app/chats/:id` | archives a saved chat, drops an incognito one |
| existing `/api/app/channels/:id/messages` (GET, POST) and `/read` | accept chat ids and `i-` ids |

`normaliseChannelId` accepts `general`, a positive integer, or `i-` plus 6 to 20 lowercase letters or digits.
After the first user message of a chat, an event `{type:"chat", action:"titled", id}` is emitted.

### Android shell

- The bottom tab bar is gone. The screen is one chat at a time with a **drawer** that slides in from the left
  (scrim behind it, Back closes it).
- Opening screen = **New chat**: a greeting ("Good morning, Taiwo" or just "Good morning" when the owner turned
  personalized greetings off or gave no name), a rounded message box with attach, mic and send, and an incognito
  switch (ghost icon, top right). Nothing is created on the server until the first message is sent, so opening the
  app and leaving makes no empty chats.
- Drawer, top to bottom: New chat, Search (filters history as you type), Library, Scheduled (routines), Today (the
  old Home: what needs you, what is running), Tasks, Ideas, Computer, Code; then **Recents** (Main, pinned, then
  by day: Today, Yesterday, Earlier); then a footer with the owner's name, "Spectra", and a gear for Settings.
- Long-press a chat in Recents: Rename, Pin or Unpin, Delete (asks first). Opening an incognito chat shows a
  slim "Incognito. Not saved to your history or memory." strip under the top bar. Leaving it keeps it until it is
  deleted or expires, so a screen rotation does not lose it.
- A chat's top bar: menu button (opens the drawer), title, and the avatar. The existing chat screen, composer,
  attachments, voice and message bubbles are reused unchanged.

### Android settings

A Claude-style Settings screen: a list of categories, each opening its own page with Back.

- **Account**: name (shown in the greeting and the drawer footer), personalized greeting switch, this phone's name
  and server, Unpair.
- **Usage**: per-model tokens and spend for the last 30 days (existing data), with the total on top.
- **Appearance**: Phone / Light / Dark.
- **Notifications**: let her message first, notification settings, keep her listening.
- **Voice**: tap or live, read replies aloud.
- **Capabilities**: what she can reach on this phone, rules and reset, connect apps, tasks show plan first,
  Pause Spectra.
- **Privacy & memory**: what she remembers, the incognito explanation, morning brief mute.
- **Connections**: where she starts things (the pinned channel).
- **Personality** and **Code** rows open the existing screens.

Name and greeting switch are stored in this phone's preferences only; they are display settings.

## Files

Server: `lib/spectra/migrations/049_chats.sql`, `lib/spectra/channels.js` (chat functions), `lib/spectra/appChat.js`
(incognito, auto title, `chats` reads), `lib/spectra/brain.js` and `lib/spectra/index.js` (incognito turn),
`lib/spectra/api/server.js` (routes), tests `tests/chats.test.js`, `tests/appChatsApi.test.js`,
`tests/incognitoChat.test.js`.

Android: `data/ChatsModels.kt`, `SpectraApi.kt` (+ gateway), `ui/chats/*` (ViewModels, Drawer, NewChat screen,
history), `ui/settings/*`, `AppRoot.kt`, `AppGraph.kt`, `UiGraph.kt`, `TestGraph.kt`, `ChatScreen.kt` (menu button,
incognito strip), `Preferences.kt` (name, greeting).

## Errors and edge cases

- Opening the app offline: the drawer shows Main and a "Can't reach her" line; New chat still opens and keeps the
  typed text; the failed send shows the existing retry.
- A chat deleted on another device: opening it shows the existing "No signal / not found" state and the drawer
  refreshes.
- An incognito id the server no longer has (restart or expiry): the screen says it ended and offers New chat.
- Title and rename text is trimmed, empty is refused, control characters are removed.

## Testing

Server: node tests for the store (create, title from first message, rename, pin, search, cap, archive, legacy
channels unaffected), for the API (auth, CSRF, validation, search, Main immutable), and for incognito (nothing in
any table after a full turn, memory tools absent, memory not retrieved, expiry). Android: unit tests for the
history grouping and greeting text, the ViewModels over fakes, and the existing UI tests kept compiling.
Then the real build (`./gradlew :app:assembleDebug`) and `yarn test`.

## Not yet

Characters chats, per-chat instructions, a device list in Settings, syncing incognito across devices, exporting a
chat, and memory extraction from saved chats (saved chats use shared memory through her normal tools, as topic
channels do today; automatic fact pickup from them is a follow-up).

## Todo

- [x] Migration 049 and chat functions in `channels.js` with tests
- [x] Incognito sessions, auto title and chats reads in `appChat.js` with tests
- [x] Brain: incognito turn (no memory, no memory tools, note)
- [x] API routes with tests
- [x] Android data layer (models, gateway, API, repository)
- [x] Android: preferences, history grouping, ViewModels
- [x] Android: drawer, New chat screen, chat top bar, shell rewrite
- [x] Android: settings screens
- [x] Android build, unit tests, `yarn test`, lint
- [x] README and docs, commit
