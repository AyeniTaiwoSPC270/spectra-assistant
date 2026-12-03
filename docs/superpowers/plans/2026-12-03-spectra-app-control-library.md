# Spectra app: control, library, feed, computer, routines and agent (combined spec and plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline). Steps use checkbox (`- [ ]`) syntax. Build on branch `feat/app-control-library` (from `main` at `1dc286c`). Commit on the branch only. Do NOT merge, push, deploy or install anything: the owner reviews first.

**Goal:** Close the gap between Spectra's app and the combined Grok Bot / Claude Duet / dots / Muse spec (`Grok, Claude, dots and Muse combined product spec.pdf`, 18 combined screens) for the screens the owner chose, and add uploads and sharing in chat.

**Architecture:** The server stays the brain and gains small, tested modules: standing rules and per-app ceilings read by the one existing action gate, a pause switch, two-level reset, a persistent Library, a daily Feed of ideas, a computer view (screenshot, take control, teach), a routines API and an agent (persona) API. The app gains one data-layer area and one screen group per feature, built from the existing Prism components, and its navigation is changed from a pile of booleans to one overlay value.

**Tech stack:** Node 22 ESM, Express, better-sqlite3, zod, `node --test`; Kotlin 2.0, Jetpack Compose, OkHttp, kotlinx.serialization, coroutines, Robolectric + MockWebServer. No new dependencies on either side.

---

# Part 1: Spec

## 1.1 What the owner decided (2026-12-03)

| Question | Answer |
| --- | --- |
| Scope | One combined spec and plan, then inline execution |
| Order | Control, then Goals-free screens: Library with chat upload, Feed and Ideas, Computer view and Secure sign-in, Routines and skills, Agent. (Order inside the plan: S1 to S10 server, B0 to B11 app) |
| Rules shape | Per action type (Act freely / Ask first / Hand off) **plus** a per-app ceiling (Read only / Draft only / Ask / Act). The stricter of the two wins |
| Reset | Two levels: "Forget what she has learned" and "Reset everything". Chat, files, pairing, connections, team and persona stay |
| Control placement | A Control section in Me; a Pause switch on Home; Activity as a filter on Work |
| Screens wanted | Feed and Ideas (#7), Computer view (#11) and Secure sign-in (#12), Routines and skills (#13), Library (#14), Create or edit your agent (#2), Memory and persona (#15), Connect apps with access levels (#3) |
| Screens not wanted | Goals (#8), Share and team (#17), Group chats (#6), Wallet (#16) |
| Chat | Attach photos (gallery or camera), files and documents, and voice notes. Long-press her message or file to share, copy or save it. She sees pictures, hears audio and reads documents |
| Upload retention | Pictures and files are kept in the Library until the owner deletes them. Audio is never kept, only its words |

## 1.2 What is already built (do not rebuild)

Home, chat and channels, Team, Work and run detail with plan review and approvals, morning brief, Memory (with provenance and forget), Me (voice, phone powers, phone log), share-in from other apps (`POST /api/app/share`), widget and tile, foreground connection and notifications, file cards for what she makes. Server: runs with budgets, the action gate (`lib/spectra/autonomy.js`), routines (`routines.js`), watchers, browser and desktop services, connections, MCP, mail.

## 1.3 Design decisions

### Rules and ceilings (S1)

- **Action modes** are stored per action class in `standing_rules`. Defaults when a class has no row: `draft` and `write_local_files` are **free** (as today at draft level and above); `send_message`, `send_email`, `calendar_write`, `external_mcp_write`, `shell_command`, `git_push`, `browser_action_with_login`, `self_change` are **ask**; `payment` is **hand off**. `read` and `internal` are not rule-able (they never touch anyone).
- **Locked rows** (cannot be set to Act freely): `shell_command`, `git_push`, `browser_action_with_login`, `self_change` (the existing `NEVER_AUTO`), shown as "Always asks", and `payment`, shown as "She never pays" and fixed at Hand off. These can still be set to **Hand off** (stricter), except `payment`, which is already there. *Note: the earlier chat design said "locked to Hand off"; that would have broken shell, push and login approvals that today ask the owner, so they stay at Ask and are only locked against loosening.*
- **Act freely** on a class that may be pre-approved behaves like a standing, uncapped, non-expiring grant. The first use of the class is still shown to the owner once (`standing_rules.first_use_confirmed`), a destructive action always asks, and a critic concern always asks. Setting a class to Act freely resets that confirmation.
- **Hand off** denies the action with the code `RULE_HAND_OFF` and a message telling the model to prepare it and hand it over; nothing is attempted.
- **App ceilings** are stored per app in `app_ceilings`: `read < draft < ask < act`, default `act` (no row). A tool belongs to an app via `appForTool(name)`. The level a class needs: `draft`, `write_local_files` need `draft`; `send_message`, `send_email`, `calendar_write`, `external_mcp_write`, `shell_command`, `git_push`, `browser_action_with_login`, `payment` need `act`. If the app's ceiling is `read` and the class needs more, deny `APP_READ_ONLY`; if `draft` and the class needs `act`, deny `APP_DRAFT_ONLY`; if `ask`, the action must wait for the owner (no standing rule and no per-run grant may auto-approve it).
- **Precedence:** observe/draft run level (existing) → app ceiling → rule mode → per-run grant → pending approval. A hand-off rule or a ceiling denial beats any grant. A grant can still cover a class whose rule is Ask.
- **Scope, honestly:** the gate governs goal runs and routine runs (the same code path). A plain chat turn keeps the approvals each module already has (mail send, MCP writes, and so on). The Control screen says so.
- Only the owner writes rules and ceilings, from the app with a device token (`requireCsrf` satisfied by it). No model tool can change them; `appForTool` and the tables are not exposed to the tool belt.
- Apps: `mail`, `calendar`, `messages`, `github`, `notion`, `todoist`, `browser`, and `mcp:<server>` for each configured MCP server.

### Pause and reset (S2)

- **Pause** is `state` key `app:paused`. While on: the run tick starts nothing, due routines do not start, watchers and proactive messages hold, the feed does not generate. Pausing also moves runs that are `queued` or `running` to `paused` and remembers their ids (`app:paused:runs`); resuming resumes only those, so a run the owner paused by hand stays paused. Anything waiting for a yes stays visible.
- **Reset memory** deletes `memories` where `kind != 'profile'`, and all lessons. **Reset everything** also deletes profile lines, routines (all statuses), watchers, run grants, standing rules, app ceilings, feed items and library rows for nothing (the Library is **not** touched). It never touches chat history, stored files, pairing, connections, the team or the persona file. Both need `confirm: true`, both are audited with counts only, and the app shows `GET /api/app/reset/preview` counts before the confirm button appears.

### Library, upload and share (S4, S5)

- `library_items` rows reference bytes held by `appFiles` (`file_id`). `appFiles` pruning (14 days, 200 files) skips ids the library still holds; deleting a library item removes its row and its bytes.
- Sources: `upload` (chat attach, share sheet) and `made` (a document, picture, sheet, deck or screenshot she made, registered when the chat line is built). Each row keeps a `summary` of at most 600 characters: what the picture shows, or the opening words of a document. Audio uploads and voice notes are transcribed, wrapped as untrusted data, and **not stored**; they are not in the Library.
- She **sees** a picture (vision describes it), **reads** a document (pdf, docx, pptx, text, markdown, csv, json) and **hears** audio (transcription). Everything from another source is wrapped in `<untrusted>`; only the owner's own caption sits outside it. Limit 15 MB per upload.
- The sent message carries a `[[file:id|name|mime|size]]` line so the owner's own bubble shows a card.
- Share-out: long-press a message or card for Share, Copy or Save. A file is shared through a `FileProvider` cache copy and an `ACTION_SEND` intent. No new permission: the camera is used through the system `TakePicture` contract, so the app still declares no camera permission.

### Feed and Ideas (S6)

- `feed_items`: title (80), why (160), goal (300), topic (30), status `new | liked | disliked | started | dismissed`. At most five `new` items; items expire after three days.
- One generation a day around 08:00 local (a scheduler hook beside `proactivity.tick`), plus a manual refresh limited to three a day. Input to the model: the owner's non-volatile memory facts (20), routine names, the last ten run goals, and the titles and topics he liked or disliked. Output is validated JSON; an unreadable answer is dropped, never guessed. Topics disliked three times are excluded.
- An idea only suggests. Tapping **Do it** creates a goal run held for plan review (`planReview: true`), the same door as New task. Nothing runs, sends or notifies by itself; the feed never pushes a notification.
- Switch: `state` key `app:feed:enabled`, **default off** (found while testing: a daily model call he never asked for is unprompted spend, and the scheduler would have made it in every test runtime). The Feed screen says "Ideas are off" with the switch. Paused means no generation.

### Computer view and Secure sign-in (S7, S8)

- **Watch:** the app polls `GET /api/app/computer/screenshot` every three seconds while the screen is visible and not at all otherwise.
- **Take control:** starts the desktop service and returns its viewer URL. A loopback URL is useless on a phone, so the answer says `reachable: false` with a plain explanation (set `SPECTRA_DESKTOP_PUBLIC_URL`); the app only loads a viewer URL whose host passes the same private-network check as the pairing address, in an in-app WebView with JavaScript on. **Release** stops the desktop and she carries on.
- **Secure sign-in is this window.** The owner types the password into her real browser through the viewer, so she never sees it and the app never collects a password, a card or a code. No vault is built: API tokens stay in the existing encrypted `connections` store, and browser sign-ins live in her browser profile. A banner on the screen says "She can't see what you type here."
- **Teach by demonstration:** while control is taken, "Teach her this" records page navigations, clicks (by visible text or role) and typed text in the browser service. Password fields, one-time-code fields and anything the payment guard flags are recorded as "(owner types this)" and the text is dropped. Stopping turns the recording into a **pending routine** (status `pending`, trigger manual); only the owner can approve it, in Routines. Never auto-approved, never scheduled by the recording.
- She never pays and never clicks pay: `paymentGuard.js` is not touched.

### Routines and skills (S9)

- A routine is a saved method: named steps replayed by the same runner and gates. The screen lists routines with status (`pending`, `active`, `disabled`), trigger label, steps, success counts and the last run; the owner can approve, reject, enable, disable (pause), run now, and delete. Creating a routine stays two-step: a recorded or proposed routine lands `pending`.

### Agent: name, persona, memory (S10)

- Her name is Spectra and stays fixed in code (`IDENTITY_LAYER` is not owner-editable). The Agent screen edits what the owner can: the **persona file** (8000 characters, each save audited with sizes only) and the **standing instructions** (list, add, remove through `instructions.js`). It shows **what she calls you** read-only: `identity.js` says the nickname is hers to choose and a change must come from her agreeing, so the app has no way to write it (decided while building S10). It links to Memory. Making and changing teammates stays on the Team tab.

### Navigation (B0)

`MainShell` keeps one `overlay` value (sealed `Overlay`: Work, Run(id), Brief, Memory, PhoneLog, Control, Apps, Library, Feed, Computer, Routines, Agent, Chat(target)) instead of eight booleans. Back peels the overlay; tapping a tab clears it. Entry points: Home gets a row of shortcuts (Feed, Library, Routines, Computer) and a Pause switch; Me gets Control, Connect apps, and "Her personality".

## 1.4 Screens: the PDF's list against this plan

| # | PDF screen | Where it lands |
| --- | --- | --- |
| 2 | Create your agent | Agent (B10); teammates stay on Team |
| 3 | Connect apps | Apps (B3) |
| 4 | Rules and notifications | Control (B2) |
| 7 | Feed and ideas | Feed (B7) |
| 9 | Tasks and activity | Work, plus Activity filter (B2) |
| 11 | Computer view | Computer (B8) |
| 12 | Secure login | Take control window (B8); no vault |
| 13 | Routines and skills | Routines (B9) |
| 14 | Library | Library (B6) |
| 15 | Memory and persona | Memory (exists) + Agent (B10) |
| 18 | Settings (pause, reset) | Control (B2) |
| 8, 16, 17, 6 | Goals, Wallet, Share and team, Group chats | Not built (owner declined; Wallet conflicts with "she never pays") |

## 1.5 JSON contracts (the server tasks produce these, the app tasks consume them)

All under `/api/app`, device-token authenticated; every write goes through `requireCsrf`; errors are `{ error: { code, message } }` as the existing routes do (`sendError`).

```
GET  /rules   -> { classes: [{ id, label, mode: "free|ask|handoff", locked: bool, canFree: bool, fixed: bool, note: string|null }],
                   scope: "Rules apply to tasks and routines. A plain chat message keeps its own approvals." }
PUT  /rules/:class        body { mode } -> { id, mode }        (409 LOCKED_CLASS, 400 UNKNOWN_CLASS|INVALID_MODE)
GET  /apps    -> { items: [{ id, label, connected: bool, via: "connection|env|mcp|builtin", ceiling: "read|draft|ask|act",
                             provider: "google|github|notion|todoist"|null, tokenEntry: bool }] }
PUT  /apps/:id/ceiling    body { ceiling } -> { id, ceiling }  (404 UNKNOWN_APP, 400 INVALID_CEILING)
GET  /pause   -> { paused: bool, since: number|null }
POST /pause   body { paused: bool } -> { paused, runsChanged: number }
GET  /reset/preview?level=memory|everything -> { level, counts: { memories, lessons, profile, routines, watchers, grants, rules, ceilings, feed } }
POST /reset   body { level, confirm: true } -> { level, deleted: { ...same keys } }   (400 CONFIRM_REQUIRED)
GET  /activity?before=&limit= -> { items: [{ id, ts, kind: "asked|approved|refused|ran|failed|changed|paused|reset|shared|deleted", text }], hasMore }
GET  /library?kind=&before=&limit= -> { items: [{ id, kind: "image|document|audio|file|sheet|deck|other", name, mime, size,
                                                  source: "upload|made", channel, summary, fileId, createdAt }], hasMore,
                                         counts: { all, image, document, other } }
DELETE /library/:id -> { ok: true, removed: bool }
POST /share   (existing) also accepts audio/* bodies (transcribed, not kept) and docx/pptx
GET  /feed    -> { enabled, items: [{ id, title, why, goal, topic, status, createdAt }], refreshesLeft }
POST /feed/:id/vote       body { vote: "up|down" } -> { id, status }
POST /feed/:id/start      -> { runId }
POST /feed/:id/dismiss    -> { id, status }
POST /feed/refresh        -> { added }                           (429 REFRESH_LIMIT)
PUT  /feed/settings       body { enabled } -> { enabled }
GET  /computer -> { browser: { running }, desktop: { running, url: string|null, reachable: bool }, teaching: { active, steps } }
GET  /computer/screenshot -> image/jpeg                          (404 NO_SHOT)
POST /computer/control    -> { url, reachable, note }
POST /computer/release    -> { ok: true }
POST /computer/teach/start -> { ok: true }
POST /computer/teach/stop  body { name } -> { routineId, steps }
GET  /routines -> { items: [{ id, name, phrase, trigger: { label }|null, status, autonomy, steps: [{ title, instruction }],
                              runCount, successCount, failureCount, lastRun: { id, state, at }|null }] }
POST /routines/:id/approve | reject | enable | disable | run   -> { ok: true, ... }
DELETE /routines/:id -> { ok: true }
GET  /agent -> { persona: { text, chars, max }, nickname: string|null, instructions: [{ id, text }] }
PUT  /agent/persona       body { text } -> { chars }
POST /agent/instructions  body { text } -> { id }
DELETE /agent/instructions/:id -> { ok: true }
GET  /home    (existing) gains `paused: bool`
```

## 1.6 Not in this plan, and why

- A password vault, stored cards or any wallet: she never pays and never sees a password.
- Goals, Share and team, group chats, meetings: not wanted.
- Rules for plain chat turns: each module already asks; a second layer would make him approve the same thing twice. Revisit with the owner.
- Driving the phone's screen, a wake word, always-on listening: unchanged from the earlier plan.

---

# Part 2: Plan

## Global constraints (every task obeys these)

- **She never pays, and never sends to a person on her own.** `lib/spectra/paymentGuard.js` and the gate's `NEVER_AUTO` set are never weakened; no rule can loosen them.
- **Owner only, token only.** Every new write route uses `requireCsrf`. A phone cannot unpair another. No model tool can call anything added here.
- **Content from outside is data.** Pictures, documents, transcripts, page text and recorded steps reach the model inside `<untrusted>`.
- **Logs hold counts, not contents.** `audit_log` rows for rules, pause, reset, library, feed, share and teach store ids, classes, kinds and counts only: never message text, file names, transcripts, typed text or persona text.
- **Voice listens only while visibly listening**; audio is never kept on the phone or the server.
- **No new dependencies.** No Firebase. The app declares no camera, storage-read, location, call or SMS permission.
- **Prism only.** Use the tokens, type, shapes, components and motion in `docs/superpowers/specs/2026-12-02-spectra-app-design-system.md`; any new value goes into that spec in the same commit. Copy is warm and a little cheeky, plain for money, sending to people and deleting.
- **Migrations 037 onward, one file per task, never edited after commit.** Tests use temporary databases. Nothing here is deployed.
- **Never print message text, tokens or config values** in logs, test output or commit messages.
- **Commits:** one per task, message says what changed and why, ends with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Do not push.
- **Leave `unslop/` and `docs/audit/spectra-failure-log-2026-11-23.md` alone.**

## Execution notes

- Server: `node --test tests/<file>.test.js`. Never `node --test tests/` (runs nothing useful). The whole suite is slow (about 1,000 tests): run it in three parts with `--test-reporter=tap`, or it hits the 10-minute command limit. Lint changed files with `npx eslint <files>`.
- Server test harness: `tests/helpers/appApi.js` (`withAppApi(run, { runtime, env })`) gives `get/post/put/patch/del` over a paired phone on a temp database. Add `put` to it in S3 (it has no `put` today).
- Android: `cd android && timeout 540 ./gradlew --offline :app:testDebugUnitTest --tests "<pattern>"`, then `./gradlew --stop`. Use `./gradlew`, never the installed Gradle. If `--offline` fails for a missing artifact, retry once without it. The machine runs low on memory: never run two Gradle jobs at once; never restart a job the harness killed unasked.
- Shell quirks: write scripts to files instead of inline `node -e` with quotes; quote paths with spaces.
- Android pitfalls already found: every request on `Dispatchers.IO` (`SpectraApi.execute` does); a loop started in `viewModelScope` never ends under `runTest` (open resources only while observed); a platform `Dialog` breaks Compose idle under Robolectric (use an in-tree overlay); `assertExists` and `assertDoesNotExist` are node methods; the repo `.gitignore` ignores `test/` so `android/.gitignore` re-includes `app/src/test/`.
- If a task's tests cannot go green, stop that task, record what blocked it in `docs/superpowers/handoff/2026-12-03-control-library.md` (Task W1) and move to the next independent task. Do not fake a pass.
- After the last task, update `android/README.md` (new routes, checklist) and write the handoff note.

## File structure

**Server (new)**

| File | Responsibility |
| --- | --- |
| `lib/spectra/migrations/037_standing_rules.sql` | `standing_rules`, `app_ceilings` |
| `lib/spectra/migrations/038_library.sql` | `library_items` |
| `lib/spectra/migrations/039_feed.sql` | `feed_items` |
| `lib/spectra/rules.js` | `createRules(db)`, `appForTool`, `APPS`, class labels and defaults |
| `lib/spectra/pause.js` | `createPauseSwitch({ db, now })` |
| `lib/spectra/reset.js` | `previewReset`, `applyReset` |
| `lib/spectra/api/appControl.js` | pure builders: rules, apps, activity |
| `lib/spectra/library.js` | `createLibrary({ db, appFiles, now })` |
| `lib/spectra/feed.js` | `createFeed({ db, provider, now, timezone })` |
| `lib/spectra/api/appComputer.js` | computer state and the teach-to-routine conversion |
| `lib/spectra/api/appRoutines.js` | routine cards for the phone |
| `lib/spectra/api/appAgent.js` | persona, nickname and instructions reads and writes |
| `tests/rules.test.js`, `pauseReset.test.js`, `appControl.test.js`, `library.test.js`, `appUpload.test.js`, `feed.test.js`, `appComputer.test.js`, `teach.test.js`, `appRoutines.test.js`, `appAgent.test.js` | one per server task |

**Server (modified):** `lib/spectra/autonomy.js`, `runner.js`, `routines.js` (tick), `proactivity.js` (tick), `scheduler.js` and `index.js` (feed hook and wiring), `appFiles.js`, `appChat.js`, `appShare.js`, `browserService.js`, `browser.js`, `api/server.js`, `api/appHome.js`, `tests/helpers/appApi.js`.

**Android (new)** under `android/app/src/main/java/ng/spectra/app/`:

| Path | Responsibility |
| --- | --- |
| `data/ControlModels.kt`, `data/ControlGateway.kt` | rules, apps, pause, reset, activity |
| `data/LibraryModels.kt`, `data/LibraryGateway.kt` | library list and delete, file bytes |
| `data/FeedModels.kt`, `data/FeedGateway.kt` | feed reads and actions |
| `data/ComputerModels.kt`, `data/ComputerGateway.kt` | computer state, screenshot, control, teach |
| `data/RoutinesModels.kt`, `data/RoutinesGateway.kt` | routines |
| `data/AgentModels.kt`, `data/AgentGateway.kt` | persona, nickname, instructions |
| `ui/Overlay.kt` | the sealed `Overlay` and its saver |
| `ui/control/*` | Control screen, Activity list, Reset dialogs |
| `ui/apps/*` | Connect apps screen |
| `ui/library/*` | Library screen |
| `ui/feed/*` | Feed screen |
| `ui/computer/*` | Computer screen, viewer WebView, teach controls |
| `ui/routines/*` | Routines screen |
| `ui/agent/*` | Agent screen |
| `ui/chat/AttachBar.kt`, `chat/AttachViewModel.kt`, `chat/Attachment.kt`, `chat/ShareOut.kt` | attach, send, share out |
| `data/AttachmentReader.kt` | reads a picked `Uri` into bytes (interface + Android implementation) |

Everything else is edited in place (`ui/AppRoot.kt`, `ui/UiGraph.kt`, `AppGraph.kt`, `ui/home/*`, `ui/me/*`, `ui/work/WorkScreen.kt`, `ui/chat/*`, `data/SpectraApi.kt`, `AndroidManifest.xml`, `res/xml/file_paths.xml`).

---

# Part A: the server

### Task S1: Standing rules, app ceilings and the gate

**Files:**
- Create: `lib/spectra/migrations/037_standing_rules.sql`, `lib/spectra/rules.js`, `tests/rules.test.js`
- Modify: `lib/spectra/autonomy.js`, `lib/spectra/runner.js` (pass `rules` into `createActionGate`), `lib/spectra/index.js` (build `rules` once)

**Interfaces:**
- Produces: `createRules(db, { now })` → `{ modeFor(actionClass) , ruleRow(actionClass), setMode(actionClass, mode, now), confirmFirstUse(actionClass), ceilingFor(appId), setCeiling(appId, ceiling, now), list() , clear() }`; `appForTool(name)` → app id or `null`; `CLASS_INFO` (id, label, default mode, needs level, locked, canFree); `APP_INFO`; `CEILING_RANK`.
- Produces: `createActionGate({ db, now, critic, rules })`: `rules` optional; absent means today's behaviour exactly.
- New deny codes: `RULE_HAND_OFF`, `APP_READ_ONLY`, `APP_DRAFT_ONLY`.

- [ ] **Step 1: Write the migration.**

```sql
-- What the owner has decided for good, as opposed to per-run grants. Written only from the app.
CREATE TABLE IF NOT EXISTS standing_rules (
  action_class TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('free', 'ask', 'handoff')),
  first_use_confirmed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS app_ceilings (
  app TEXT PRIMARY KEY,
  ceiling TEXT NOT NULL CHECK (ceiling IN ('read', 'draft', 'ask', 'act')),
  updated_at INTEGER NOT NULL
);
```

- [ ] **Step 2: Write failing tests** in `tests/rules.test.js` (temp db via `openSpectraDb`). Cases, each asserting the exact verdict from `createActionGate({ db, rules }).authorize({ run, stepId, tool, args })` with `run = { id, goal, autonomy: "act_with_approval" }` inserted through `createRun`:
  1. no `rules` passed: `post_message` still returns `ask` (regression guard).
  2. rule `send_message = handoff`: verdict `deny`, `code: "RULE_HAND_OFF"`, and no `run_actions` row is created.
  3. rule `send_message = free`: first call returns `ask` with a pending row whose `first_use = 1`; after `approveRunAction`, `standing_rules.first_use_confirmed = 1`; the next call (different args) returns `allow` with `granted: true` and an approved row `decided_via = 'rule'`.
  4. rule `free` plus a critic that returns concerns: verdict `ask`.
  5. a destructive `run_command` (`rm -rf x`) with any rule: `ask` or passthrough as today, never auto.
  6. `setMode("shell_command", "free")` returns `{ ok: false, code: "LOCKED_CLASS" }`; `setMode("payment", "ask")` returns `LOCKED_CLASS`; `setMode("shell_command", "handoff")` is accepted and `run_command` is then denied `RULE_HAND_OFF`.
  7. `setMode("send_message", "free")` then `setMode("send_message", "ask")` then `free` again: `first_use_confirmed` is `0` after each change.
  8. ceiling `mail = read`: `draft_email_reply` (class `draft`) is denied `APP_READ_ONLY`; `read_email` still allowed.
  9. ceiling `mail = draft`: `draft_email_reply` allowed; `send_email`-class tool denied `APP_DRAFT_ONLY`. (Use the tool names `draft_email_reply` and an `mcp` write for the second if no mail send tool is classed `send_email`; check `TOOL_CLASS`.)
  10. ceiling `github = ask` with a per-run grant for `external_mcp_write`: still `ask`.
  11. rule `draft = ask`: `write_document` (class `write_local_files`, rule free) allowed, `draft_message` becomes `ask`.
  12. `appForTool("read_email") === "mail"`, `appForTool("notion_search") === "notion"`, `appForTool("browse_page") === "browser"`, `appForTool("files__write") === "mcp:files"`, `appForTool("remember") === null`.
  13. rules are never reachable from a model: assert no tool name in `toolbelt` exposes `setMode` (grep test: `rules.js` is not imported by `toolbelt.js`, `runTools.js`, `taskTools.js`, `mellowTools.js`).

- [ ] **Step 3: Run them to see them fail**: `node --test tests/rules.test.js` → FAIL (module missing).

- [ ] **Step 4: Implement `rules.js`.** Key content:

```js
import { ACTION_CLASSES, NEVER_AUTO, PRE_APPROVABLE } from "./autonomy.js";

export const CEILING_RANK = { read: 0, draft: 1, ask: 2, act: 3 };
const NEEDS = { draft: "draft", write_local_files: "draft" }; // everything else rule-able needs "act"

export const CLASS_INFO = {
  draft: { label: "Draft something", mode: "free" },
  write_local_files: { label: "Make files and documents", mode: "free" },
  send_message: { label: "Send a message", mode: "ask" },
  send_email: { label: "Send an email", mode: "ask" },
  calendar_write: { label: "Change your calendar or reminders", mode: "ask" },
  external_mcp_write: { label: "Change something in a connected app", mode: "ask" },
  shell_command: { label: "Run a command on the server", mode: "ask" },
  git_push: { label: "Push code", mode: "ask" },
  browser_action_with_login: { label: "Act in her browser while signed in", mode: "ask" },
  self_change: { label: "Change her own rules or memory", mode: "ask" },
  payment: { label: "Pay for something", mode: "handoff" },
};
// a class is lockedFree when it may never be set to Act freely; payment is fixed entirely
```

  `createRules` reads/writes the two tables; `modeFor` returns the stored mode or the default; `setMode` rejects unknown classes (`UNKNOWN_CLASS`), invalid modes (`INVALID_MODE`), `free` on `NEVER_AUTO` (`LOCKED_CLASS`), anything on `payment` (`LOCKED_CLASS`), and resets `first_use_confirmed = 0`; `appForTool` is a table of tool names to app ids plus `mcp:<server>` for any name containing `__`; `ceilingFor` defaults to `"act"`.

- [ ] **Step 5: Patch the gate.** In `createActionGate`, accept `rules = null`. In `authorize`, after the `existing?.status` branches and **before** the `harmless` test, compute (only when `rules`):

```js
const appId = rules ? appForTool(tool) : null;
const ceiling = rules && appId ? rules.ceilingFor(appId) : "act";
const needs = NEEDS[actionClass] || "act";
const mode = rules ? rules.modeFor(actionClass) : null;
if (rules && actionClass !== "read" && actionClass !== "internal") {
  if (ceiling === "read")
    return deny("APP_READ_ONLY", "That app is set to read only, so I can look but not change anything there.");
  if (ceiling === "draft" && needs === "act")
    return deny("APP_DRAFT_ONLY", "That app is set to draft only. I can prepare it and hand it to you.");
  if (mode === "handoff")
    return deny("RULE_HAND_OFF", "You set this to hand off. Prepare it and hand it to him; do not do it.");
}
const forceAsk = Boolean(rules && ceiling === "ask" && needs === "act");
```

  where `deny(code, message)` builds `{ decision: "deny", actionClass, key, summary, code, message }`. Change `harmless` so that `draft`/`write_local_files` are harmless only when `!rules || mode === "free"`. In the grant section: `const standing = rules && mode === "free" && PRE_APPROVABLE.includes(actionClass) && !forceAsk ? rules.ruleRow(actionClass) : null;` then treat `standing` like a grant: `firstUse = standing && !standing.first_use_confirmed`; auto path when `standing && !destructive && !criticConcerns.length && !firstUse` inserts an approved row with `decided_via = 'rule'` and no `run_grants` spend. A per-run `grant` is ignored when `forceAsk`. In `approveRunAction`, when `row.first_use`, also run `UPDATE standing_rules SET first_use_confirmed = 1 WHERE action_class = ?`. Pending-row messages: add "You set this to act freely, but the first one is shown to you." for the standing first use.

- [ ] **Step 6: Wire it.** In `index.js` build `const rules = createRules(db)` once and pass it to the run manager so `createActionGate` receives it (the manager already builds the gate: pass through `runner.js`'s options, `rules` defaulting to `null`).

- [ ] **Step 7: Run the new tests and the existing gate tests** (`tests/autonomy.test.js tests/rules.test.js`) → PASS. `npx eslint lib/spectra/rules.js lib/spectra/autonomy.js lib/spectra/runner.js`.

- [ ] **Step 8: Commit** `feat(gate): standing rules and per-app ceilings the one gate reads, owner-written only`.

### Task S2: Pause switch and the two resets

**Files:**
- Create: `lib/spectra/pause.js`, `lib/spectra/reset.js`, `tests/pauseReset.test.js`
- Modify: `lib/spectra/runner.js` (tick), `lib/spectra/routines.js` (`tickDueRoutines`), `lib/spectra/proactivity.js` (`tick`), `lib/spectra/index.js` (wiring)

**Interfaces:**
- Produces: `createPauseSwitch({ db, now })` → `{ isPaused(), since(), set(paused) → { paused, runsChanged } }`.
- Produces: `previewReset(db, level)` → counts object; `applyReset(db, level, now)` → `{ level, deleted }`. Levels `"memory"` and `"everything"`.
- Consumes: `pauseRun`, `resumeRun` from `runs.js`.

- [ ] **Step 1: Failing tests** (`tests/pauseReset.test.js`, temp db):
  1. `set(true)` stores `app:paused`, pauses a `queued` and a `running` run (state `paused`), leaves a `done` run alone, and stores their ids; `set(false)` resumes exactly those, not a run that was already `paused` before.
  2. `set(true)` twice does not duplicate or lose the remembered ids.
  3. with the switch on, `runManager.tick()` returns `{ started: 0, paused: true }` and starts no queued run; `tickDueRoutines` returns `{ started: [], paused: true }` and creates no run; `proactivity.tick()` returns without sending.
  4. `previewReset(db, "memory")` counts non-profile memories and lessons; `"everything"` adds profile lines, routines, watchers, run grants, rules, ceilings, feed items.
  5. `applyReset(db, "memory", now)` deletes those and keeps profile memories, routines, rules; audit row `memories_reset` has counts only (`JSON.parse(detail)` has only numeric values).
  6. `applyReset(db, "everything", now)` also deletes the rest, leaves `conversations`, `devices`, `connections`, `agents`, `library_items` rows untouched (assert counts before and after).
  7. unknown level → `{ ok: false, code: "INVALID_LEVEL" }`.
- [ ] **Step 2: Run to fail.** `node --test tests/pauseReset.test.js`.
- [ ] **Step 3: Implement** both modules. `set(true)`: `UPDATE`-free; read `queued`/`running` run ids, call `pauseRun(db, id, now, "app_paused")` for each, store `{ since, ids }` JSON under `app:paused:runs`, write `app:paused = "1"`. `set(false)`: for each remembered id whose state is `paused` and whose last pause reason was `app_paused` call `resumeRun(db, id, now, { owner: true })`; clear both keys. Audit `app_paused` / `app_resumed` with `{ runs: n }`. `applyReset` runs in one transaction; deletes by explicit table (`memories`, lessons table from `lessons.js`, `routines`, `watchers`, `run_grants`, `standing_rules`, `app_ceilings`, `feed_items` if the table exists) and audits `memories_reset` or `everything_reset` with the counts. Guard each table with a try/catch for "no such table" so an older database still resets what it has.
- [ ] **Step 4: Hook the ticks.** First line of `tick()` in `runner.js`: `if (pause?.isPaused()) return { started: 0, recovered: 0, paused: true };` (pass `pause` into the manager options, default `null`). Same early return in `tickDueRoutines` (new optional `pause` argument) and in `proactivity.tick`.
- [ ] **Step 5: Run tests, lint.** `node --test tests/pauseReset.test.js tests/proactivity.test.js tests/runner.test.js` (use the real file names that exist; list with `ls tests | grep -i "runner\|runs\|routine"` first).
- [ ] **Step 6: Commit** `feat(control): a pause switch for runs, routines and proactive work, and two levels of reset`.

### Task S3: The control API

**Files:**
- Create: `lib/spectra/api/appControl.js`, `tests/appControl.test.js`
- Modify: `lib/spectra/api/server.js` (routes), `lib/spectra/api/appHome.js` (`paused`), `tests/helpers/appApi.js` (add `put`), `tests/appHomeContract.test.js` if it pins the exact home shape

**Interfaces:**
- Produces builders: `buildRules(rules)`, `buildApps({ db, env, rules, mcpServers })`, `buildActivity(db, { before, limit })`.
- Produces the routes `GET/PUT /api/app/rules`, `GET/PUT /api/app/apps…`, `GET/POST /api/app/pause`, `GET /api/app/reset/preview`, `POST /api/app/reset`, `GET /api/app/activity` exactly as in §1.5.
- Consumes: `createRules`, `createPauseSwitch`, `previewReset`, `applyReset`, `listConnections`, `PROVIDERS`.

- [ ] **Step 1: Failing tests** (`withAppApi`): GET `/api/app/rules` lists every rule-able class, marks `shell_command` `locked: true, canFree: false`, `payment` `locked: true, mode: "handoff"`; PUT `send_message` `{ mode: "free" }` → 200 and a later GET shows it; PUT `shell_command` `{ mode: "free" }` → 409 `LOCKED_CLASS`; PUT with a bad class → 400; no CSRF/token → 401 (reuse the pattern in `appNoAuthApi.test.js` to prove a paired phone can write with web auth off); GET `/api/app/apps` lists the builtin apps with `connected` from `connections` rows (insert one `google` connection) and an `mcp:` entry for each configured server passed as `runtime.mcpServers = ["files"]`; PUT ceiling then GET reflects it; POST `/api/app/pause` `{ paused: true }` then GET `/api/app/home` has `paused: true`; reset preview then POST without `confirm` → 400 `CONFIRM_REQUIRED`, with it → counts; GET `/api/app/activity` returns shaped items for a `run_action_approved` audit row and never includes a raw `detail` field.
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Implement.** `buildActivity` maps a whitelist of `audit_log.event` values to `{ kind, text }`: `run_action_requested` → `asked`, "She asked to {class label}", `run_action_approved` → `approved`, `run_action_rejected` → `refused`, `run_action_executed` → `ran`, `run_action_failed` → `failed`, `rules_changed`, `ceiling_changed` → `changed`, `app_paused`, `app_resumed` → `paused`, `memories_reset`, `everything_reset` → `reset`, `share_received` → `shared`, `library_deleted` → `deleted`. Text uses the class label and counts from `detail`, never free text. Add `rules_changed` and `ceiling_changed` audit rows in the PUT handlers (`{ actionClass, mode }`, `{ app, ceiling }`). `buildHome` gets `paused: Boolean(pause?.isPaused())`; the route passes the switch. Extend `appApi.js` with `put: call("PUT")`.
- [ ] **Step 4: Run** `node --test tests/appControl.test.js tests/appHome.test.js tests/appHomeContract.test.js tests/appNoAuthApi.test.js` → PASS.
- [ ] **Step 5: Commit** `feat(api): the control routes: rules, app ceilings, pause, reset and the activity list`.

### Task S4: The Library

**Files:**
- Create: `lib/spectra/migrations/038_library.sql`, `lib/spectra/library.js`, `tests/library.test.js`
- Modify: `lib/spectra/appFiles.js`, `lib/spectra/appChat.js`, `lib/spectra/api/server.js`, `lib/spectra/index.js`

**Interfaces:**
- Produces: `createAppFiles({ root, now, keep })` gains `keep(id) → bool` (prune skips kept ids) and `remove(id) → bool`.
- Produces: `createLibrary({ db, appFiles, now })` → `{ add({ buffer, name, mime, source, channel, summary }) → item|null, register({ fileId, name, mime, size, source, channel, summary }) → item, list({ kind, before, limit }), get(id), remove(id), holds(fileId) }`.
- `kindOf(mime, name)` → `image|document|audio|sheet|deck|other`.

- [ ] **Step 1: Migration.**

```sql
CREATE TABLE IF NOT EXISTS library_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'document', 'audio', 'sheet', 'deck', 'file', 'other')),
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('upload', 'made')),
  channel TEXT NOT NULL DEFAULT 'general',
  summary TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_library_created ON library_items(created_at DESC, id DESC);
```

- [ ] **Step 2: Failing tests** (`tests/library.test.js`, temp dir + db): `add` stores bytes through `appFiles` and a row; `summary` is clipped to 600 characters; `list({ kind: "image" })` filters, pages by `before` id and reports `hasMore`; `counts` sums by kind; `remove(id)` deletes the row **and** the bytes (`appFiles.get(fileId)` is then `null`); an item older than 14 days survives `appFiles` pruning because `keep` holds it, while an unheld file of the same age is pruned; `register` links a file `appFiles` already holds without copying; empty or oversize buffers return `null`; a `made` item registered by `appChat` when `collectFiles` yields a file (extend the existing `appChat` test double) appears in the library.
- [ ] **Step 3: Run to fail.**
- [ ] **Step 4: Implement.** `appFiles.prune` calls `keep?.(meta.id)` and skips the file when true. `appChat.attachmentLines` registers each saved file with `library.register({ ..., source: "made", channel: key, summary: "" })` (pass `library` into `createAppChat`, default `null`). Routes: `GET /api/app/library` (query `kind`, `before`, `limit` via `parseLimit`), `DELETE /api/app/library/:id` (audit `library_deleted` `{ kind }`). The existing `GET /api/app/files/:id` already serves the bytes.
- [ ] **Step 5: Wire** in `index.js`: create the library after `appFiles` with `keep: (id) => library.holds(id)` (create `appFiles` with a late-bound `keep`: `let library; const appFiles = createAppFiles({ root, keep: (id) => library?.holds(id) ?? false }); library = createLibrary({ db, appFiles })`), pass to `createAppChat`, `createShareHandler` and the API.
- [ ] **Step 6: Run** `node --test tests/library.test.js tests/appFiles.test.js tests/appChat.test.js` → PASS; lint.
- [ ] **Step 7: Commit** `feat(library): what she makes and what you upload is kept until you delete it`.

### Task S5: Upload in chat: she sees, hears and reads

**Files:**
- Create: `tests/appUpload.test.js`
- Modify: `lib/spectra/appShare.js`, `lib/spectra/api/server.js` (`POST /api/app/share`), `lib/spectra/index.js`, `tests/appShare.test.js` if it pins the file-type list

**Interfaces:**
- `createShareHandler({ send, saveIncoming, readDocumentText, describeImage, remember, library, transcribe })` gains `library` (optional) and `transcribe(bytes, { filename, mimetype }) → { text, durationSeconds }` (optional).
- `handle({ kind: "audio", channel, name, mimetype, bytes, note })`.
- Supported types: images `jpeg|png|webp|gif`; files `pdf, plain, markdown, csv, json, docx (application/vnd.openxmlformats-officedocument.wordprocessingml.document), pptx (…presentationml.presentation)`; audio `audio/mp4, mpeg, wav, x-wav, ogg, webm`.

- [ ] **Step 1: Failing tests** (`tests/appUpload.test.js`, a share handler over fakes): an image upload registers a library item with `source: "upload"`, the vision text as `summary`, and the delivered message contains the description inside `<untrusted>` and a `[[file:` line outside it; a docx upload is read and its first 300 characters become the `summary`; an audio upload calls `transcribe`, delivers `Voice message from my phone` with the words inside `<untrusted>`, registers **nothing** in the library, stores no bytes (`saveIncoming` not called), and the audit has only `{ kind: "audio", bytes }`; audio with no `transcribe` returns 503 `STT_NOT_CONFIGURED`; an empty transcript returns 422 `NOTHING_HEARD` and delivers nothing; a 16 MB file returns 413; a `.exe` mime returns 415; the owner's caption stays outside `<untrusted>`; with `library` absent behaviour is exactly as before (regression). One HTTP-level test through `withAppApi` posts raw bytes with `content-type: audio/mp4` and `x-share-channel: general` with a fake `runtime.share` to prove the route passes `kind: "audio"`.
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Implement.** In `appShare.js` add `AUDIO_TYPES`, extend `FILE_TYPES` with docx and pptx, and a `handleAudio` that: rejects an empty or oversize body, calls `transcribe`, composes `compose({ note, head: "Voice message from my phone.", inner: words })`, and delivers; for images and files, after `saveIncoming`, call `library.add({ buffer: bytes, name: safe, mime: type, source: "upload", channel, summary })` and append the card line from `fileLine(saved)` to the composed message's visible lines (build `lines` with `fileLine`). In `server.js` the raw branch sets `kind: "audio"` when the mime starts with `audio/`. In `index.js` pass `library` and `transcribe: transcriber ? (bytes, opts) => transcriber.transcribe(bytes, opts) : null`.
- [ ] **Step 4: Run** `node --test tests/appUpload.test.js tests/appShare.test.js tests/appVoice.test.js` → PASS; lint.
- [ ] **Step 5: Commit** `feat(upload): pictures, documents and audio from the app reach her seen, read and heard, and are kept in the Library (audio is not)`.

### Task S6: Feed and Ideas

**Files:**
- Create: `lib/spectra/migrations/039_feed.sql`, `lib/spectra/feed.js`, `tests/feed.test.js`
- Modify: `lib/spectra/api/server.js`, `lib/spectra/scheduler.js`, `lib/spectra/index.js`

**Interfaces:**
- Produces: `createFeed({ db, provider, now, timezone, pause })` → `{ list(), vote(id, vote), dismiss(id), start(id, createRun) , generate({ manual }) , tick(), enabled(), setEnabled(on), refreshesLeft() }`.
- Consumes: `createRun` from `runs.js` (planReview true), `provider.generate({ task: "initiative", ... responseSchema })`.

- [ ] **Step 1: Migration.**

```sql
CREATE TABLE IF NOT EXISTS feed_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  why TEXT NOT NULL,
  goal TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'liked', 'disliked', 'started', 'dismissed')),
  run_id INTEGER,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_feed_status ON feed_items(status, id);
```

- [ ] **Step 2: Failing tests** (fake provider returning canned JSON; fixed clock): `generate()` stores validated ideas, clips lengths, drops duplicates by title, keeps at most five `new`; an unparseable answer stores nothing and does not throw; a manual refresh is refused after three in one local day (`{ ok: false, code: "REFRESH_LIMIT" }`); `tick()` generates once per local day after 08:00 and not before, and not while paused or disabled; the prompt sent to the provider contains disliked titles and excludes topics disliked three times, and contains **no** `<untrusted>` or raw chat text (assert the messages' content only holds memory facts, routine names, run goals and feed titles); `vote(id, "up")` sets `liked`; `start(id)` calls `createRun` with `planReview: true`, sets `started` and `run_id`; starting a non-`new` item is refused; items older than three days become `dismissed` on the next `list()`; `setEnabled(false)` makes `tick()` a no-op.
- [ ] **Step 3: Run to fail.**
- [ ] **Step 4: Implement** `feed.js`. Memory facts come from `memories` where `kind != 'profile'` and `source = 'owner'`-or-auto, the 20 newest, truncated to 160 characters; secrets are filtered with `looksSensitive` from `memoryExtract.js`. System prompt: "Suggest up to five useful things the owner may want help with, based on the facts below. Return JSON only: {"ideas":[{"title","why","goal","topic"}]}. Each goal must be something she can do by reading, researching, drafting or making a file; never sending, buying or changing anything for another person." Validate with a zod schema (`title` ≤ 80, `why` ≤ 160, `goal` ≤ 300, `topic` ≤ 30).
- [ ] **Step 5: Routes and hook.** Routes per §1.5 (`GET /api/app/feed`, vote, start, dismiss, refresh, settings), each audited with `{ id }` only (`feed_voted`, `feed_started`, `feed_dismissed`, `feed_refreshed`). In `scheduler.js` add an optional `feed` dependency and call `feed.tick()` inside the same try/catch pattern as `proactivity.tick`, logging `feed_tick_failed`. Wire in `index.js`.
- [ ] **Step 6: Run** `node --test tests/feed.test.js tests/scheduler.test.js` (use the real scheduler test name) → PASS; lint.
- [ ] **Step 7: Commit** `feat(feed): a short daily list of things she could help with, which only ever suggests`.

### Task S7: The computer view

**Files:**
- Create: `lib/spectra/api/appComputer.js`, `tests/appComputer.test.js`
- Modify: `lib/spectra/browser.js` (client: `health()`, `lastShot()`), `lib/spectra/browserService.js` (a `GET /last` that returns the newest screenshot bytes, or 404), `lib/spectra/api/server.js`, `lib/spectra/index.js`

**Interfaces:**
- Produces: `createComputer({ browser, desktop })` where `browser` is the client (`running()`, `screenshot()`, `lastShot()`) and `desktop` is the tools object from `createDesktopTools` (`execute("show_desktop")`, `execute("hide_desktop")`); returns `{ state(), shot(), control(), release() }`.
- `reachable(url)` → `false` for `127.0.0.1`, `localhost`, `::1`, `0.0.0.0`; `true` otherwise.

- [ ] **Step 1: Failing tests** with fakes: `state()` reports `browser.running` from the client and `desktop` from the desktop service state; `control()` returns the viewer url and `reachable: false` with the plain note when the url is loopback, `reachable: true` for a tailnet address; `release()` calls `hide_desktop`; `shot()` returns bytes from `lastShot()` or `null`; route tests: `GET /computer/screenshot` returns `image/jpeg` with `cache-control: private, no-store` and `x-content-type-options: nosniff`, 404 `NO_SHOT` when none; every write route needs the token; none of the responses contain the browser token or desktop token.
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Implement.** The browser service keeps the last screenshot buffer in memory when `screenshot()` runs and exposes it at `GET /last` (token-guarded like the rest); a 30-second-old shot is still returned (the app shows its age). The client's `lastShot()` fetches it as a Buffer. The API route sets the headers above. Audit `computer_control` and `computer_release` with no detail.
- [ ] **Step 4: Run** `node --test tests/appComputer.test.js tests/browser.test.js tests/desktop.test.js` → PASS; lint.
- [ ] **Step 5: Commit** `feat(computer): the phone can see her browser, take it over and hand it back`.

### Task S8: Teach by demonstration

**Files:**
- Create: `tests/teach.test.js`
- Modify: `lib/spectra/browserService.js` (recorder), `lib/spectra/browser.js` (client `teachStart()`, `teachStop()`), `lib/spectra/api/appComputer.js` (`teachToRoutine`), `lib/spectra/api/server.js`

**Interfaces:**
- Browser service: `POST /teach/start`, `POST /teach/stop` → `{ ok, events: [{ kind: "open"|"click"|"type", url?, text?, role?, field?, redacted?: bool }] }`.
- `teachToRoutine(db, events, { name, now })` → `{ ok, routineId, steps }`, creating a **pending** routine (`createRoutine`, `autonomy: "act_with_approval"`, no trigger).

- [ ] **Step 1: Failing tests:** `teachToRoutine` turns events into steps `{ title, instruction }` ("Open https://…", "Click “Sign in”", "Type “…” into “Search”"); a `type` event whose field is a password, one-time code, card number or flagged by `elementFacts` is turned into "(owner types this)" and the text is **never present** anywhere in the routine row or audit (assert by `JSON.stringify` of both); more than 20 events keep the first 20 and say so in the last step; zero events returns `{ ok: false, code: "NOTHING_RECORDED" }`; the created routine's status is `pending` and `trigger_kind` is `manual`; it is not active until `approveRoutine`; the browser-service recorder (driven through its exported `record` helper with a fake page that emits events) ignores events outside a started session and caps at 200 events; the recorder never stores a value for `input[type=password]`.
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Implement.** In the service, `teachStart` attaches `page.on("framenavigated")` for the main frame, and exposes a function `__spectraRecord(kind, payload)` plus an init script that reports `click` (nearest visible text or `aria-label`, role) and `change` events (field label and type; value only when the type is not `password`, not `tel`/`one-time-code`, the autocomplete is not `cc-*`, and `elementFacts` does not flag it). `teachStop` detaches and returns the events. If Playwright cannot be driven in tests, test the pure `normaliseEvent(raw)` function and the conversion only, and note in the handoff that the live recorder is unverified.
- [ ] **Step 4: Routes.** `POST /api/app/computer/teach/start`, `POST /api/app/computer/teach/stop` `{ name }` (name 2 to 120 characters, validated with zod); audit `teach_started` and `teach_saved` with `{ steps }` only.
- [ ] **Step 5: Run** `node --test tests/teach.test.js tests/appComputer.test.js tests/browser.test.js` → PASS; lint.
- [ ] **Step 6: Commit** `feat(teach): record what you do in her browser into a routine she cannot start until you approve it`.

### Task S9: Routines for the phone

**Files:**
- Create: `lib/spectra/api/appRoutines.js`, `tests/appRoutines.test.js`
- Modify: `lib/spectra/routines.js` (an `setRoutineEnabled(db, id, enabled, now)`), `lib/spectra/api/server.js`

**Interfaces:**
- Produces: `buildRoutines(db, { now })` → `{ items }` per §1.5; `setRoutineEnabled(db, id, enabled, now)` → `{ ok }` (only `active` ⇄ `disabled`; a `pending` routine cannot be enabled except by `approveRoutine`).

- [ ] **Step 1: Failing tests:** `buildRoutines` returns a trigger label ("Every Monday at 08:00") from `trigger_json`, steps, counts, and `lastRun` from the newest run with that `routine_id`; `approve` on a pending routine makes it `active`; `enable` on a pending one returns 409 `ROUTINE_PENDING`; `disable` then `enable` round-trips; `run` on a disabled routine returns 409; `reject` removes a pending routine; `DELETE` removes any; each action is audited `{ id }`; a disabled routine is not returned by `dueRoutines` (existing behaviour: assert it).
- [ ] **Step 2: Run to fail.**
- [ ] **Step 3: Implement** the builder and routes (`GET /api/app/routines`, `POST /api/app/routines/:id/:action`, `DELETE /api/app/routines/:id`), reusing `approveRoutine`, `rejectRoutine`, `runRoutine`, `deleteRoutine` and kicking `runs.tick()` after a run (as `/api/routines/:id/run` does).
- [ ] **Step 4: Run** `node --test tests/appRoutines.test.js tests/routines.test.js` → PASS; lint.
- [ ] **Step 5: Commit** `feat(api): routines as the phone shows them, with approve, pause, run and delete`.

### Task S10: Agent: persona, standing instructions (the nickname is shown, not written)

**Files:**
- Create: `lib/spectra/api/appAgent.js`, `tests/appAgent.test.js`
- Modify: `lib/spectra/api/server.js`

**Interfaces:**
- Produces: `readAgent(db, { env })`, `savePersonaText(db, text, now, { env })`, `setNicknameText(db, nickname, now)`, `addStandingInstruction(db, text, now)`, `dropStandingInstruction(db, id, now)`.
- Consumes: `readPersona`, `savePersona`, `personaPath` (`identity.js`), `readNickname` (and the nickname writer in `identity.js`; read its exact export before writing), `instructions.js` (read its exports before writing).

- [ ] **Step 1: Read** `identity.js` lines 140 to 200 and `instructions.js` for the exact writer names and limits; write them at the top of the test file as constants.
- [ ] **Step 2: Failing tests** (temp persona file via `SPECTRA_PERSONA_PATH`): `GET /agent` returns persona text, `chars`, `max: 8000`, the nickname, the instruction list; `PUT /agent/persona` with 8001 characters → 400, empty → 400, valid → 200 and the file changed; the audit row `persona_revised` has `chars` and `previous_chars` and **never** the text; `PUT /agent/nickname` too long → 400; `POST /agent/instructions` adds and `DELETE` removes; a missing persona file is created from the first write rather than erroring; IDENTITY_LAYER text is not returned or editable (assert the response has no "Spectra identity" string).
- [ ] **Step 3: Run to fail.**
- [ ] **Step 4: Implement** the module and routes (`requireCsrf` on writes, `via: "app"` in audit details).
- [ ] **Step 5: Run** `node --test tests/appAgent.test.js tests/identity.test.js tests/instructions.test.js` → PASS; lint.
- [ ] **Step 6: Commit** `feat(api): edit her persona, what she calls you and her standing instructions from the app`.

---

# Part B: the app

Every Android task follows the same loop: failing test, run, implement, run the focused tests, commit. Gradle command per task: `cd android && timeout 540 ./gradlew --offline :app:testDebugUnitTest --tests "<pattern>"`, then `./gradlew --stop`. Screens are tested with Compose tests under Robolectric (assert the key text and the click callbacks) and view models with fakes and `runTest`, in the style of `BriefTest.kt`, `MemoryViewModelTest.kt` and `TestGraph.kt`. Screenshot tests are not added.

### Task B0: One overlay instead of eight booleans

**Files:**
- Create: `ui/Overlay.kt`, `test/.../ui/OverlayTest.kt`
- Modify: `ui/AppRoot.kt` (`MainShell`), `ui/AppRootTest.kt` and `ui/AgenticFlowTest.kt` only if they reference the removed booleans

**Interfaces:**
- Produces: `sealed interface Overlay { Work; Run(id); Brief; Memory; PhoneLog; Control; Apps; Library; Feed; Computer; Routines; Agent; Chat(target) }` and `OverlaySaver` (a `listSaver`: tag string plus the id or the chat target fields, reusing the `ChatTargetSaver` encoding).
- `LaunchRequest` handling maps to overlays (`Work`, `Run(id)`) and `Ask` to the Chat tab.

- [ ] **Step 1: Failing tests:** the saver round-trips every overlay including `Run(42)` and `Chat(ChatTarget("7", "#trip", TeammateModel("ada", 1, 2)))`; an unknown tag restores to `null`; `AppRoot` tests still pass unchanged (run the existing `AppRootTest`, `AgenticFlowTest`, `LaunchRequestTest` before and after).
- [ ] **Step 2: Run to fail** for the new test only.
- [ ] **Step 3: Implement.** In `MainShell` replace `open`, `workOpen`, `runId`, `memoryOpen`, `phoneLogOpen`, `briefOpen` with `var overlay by rememberSaveable(stateSaver = OverlaySaver) { mutableStateOf<Overlay?>(null) }`, one `when (val o = overlay)` that picks the route and one `BackHandler { overlay = null }`; Run opened from Work returns to Work (`overlay = Overlay.Work` on back from a run that came from Work: keep a small `previous` for that single case, as today's `onOpenWork` does). Tapping a tab sets `overlay = null`. New overlay values render a placeholder `EmptyState("Soon", "…")` until their task fills them in, so the build stays green at every commit.
- [ ] **Step 4: Run** `--tests "ng.spectra.app.ui.*"` → PASS.
- [ ] **Step 5: Commit** `refactor(android): one overlay value for the screens pushed over the tabs`.

### Task B1: The data layer for everything new

**Files:**
- Create: `data/ControlModels.kt`, `ControlGateway.kt`, `LibraryModels.kt`, `LibraryGateway.kt`, `FeedModels.kt`, `FeedGateway.kt`, `ComputerModels.kt`, `ComputerGateway.kt`, `RoutinesModels.kt`, `RoutinesGateway.kt`, `AgentModels.kt`, `AgentGateway.kt`; tests `ControlApiTest.kt`, `LibraryFeedApiTest.kt`, `ComputerRoutinesAgentApiTest.kt` (MockWebServer, like `TeamMemoryApiTest.kt`); fakes `FakeControlGateway.kt`, `FakeLibraryGateway.kt`, `FakeFeedGateway.kt`, `FakeComputerGateway.kt`, `FakeRoutinesGateway.kt`, `FakeAgentGateway.kt`
- Modify: `data/SpectraApi.kt` (implements all six new gateways; `HomeResponse` gains `paused: Boolean = false`), `AppGraph.kt` and `ui/UiGraph.kt` and `test/.../ui/TestGraph.kt` only for factories added by later tasks

**Interfaces:** one `@Serializable` DTO per JSON shape in §1.5 (names: `RuleDto`, `RulesResponse`, `AppDto`, `AppsResponse`, `PauseResponse`, `ResetCounts`, `ResetPreview`, `ResetResult`, `ActivityDto`, `ActivityResponse`, `LibraryItemDto`, `LibraryResponse`, `FeedItemDto`, `FeedResponse`, `ComputerStateDto`, `ControlResponse`, `TeachResult`, `RoutineDto`, `RoutinesResponse`, `AgentResponse`) and gateways:

```kotlin
interface ControlGateway {
    suspend fun rules(session: Session): ApiResult<RulesResponse>
    suspend fun setRule(session: Session, actionClass: String, mode: String): ApiResult<Unit>
    suspend fun apps(session: Session): ApiResult<AppsResponse>
    suspend fun setCeiling(session: Session, appId: String, ceiling: String): ApiResult<Unit>
    suspend fun saveToken(session: Session, provider: String, token: String): ApiResult<Unit>
    suspend fun removeConnection(session: Session, provider: String): ApiResult<Unit>
    suspend fun pause(session: Session): ApiResult<PauseResponse>
    suspend fun setPaused(session: Session, paused: Boolean): ApiResult<PauseResponse>
    suspend fun resetPreview(session: Session, level: String): ApiResult<ResetPreview>
    suspend fun reset(session: Session, level: String): ApiResult<ResetResult>
    suspend fun activity(session: Session, before: Long?): ApiResult<ActivityResponse>
}
interface LibraryGateway {
    suspend fun library(session: Session, kind: String?, before: Long?): ApiResult<LibraryResponse>
    suspend fun deleteItem(session: Session, id: Long): ApiResult<Unit>
    suspend fun fileBytes(session: Session, fileId: String): ApiResult<ByteArray>
}
interface FeedGateway {
    suspend fun feed(session: Session): ApiResult<FeedResponse>
    suspend fun vote(session: Session, id: Long, up: Boolean): ApiResult<Unit>
    suspend fun startIdea(session: Session, id: Long): ApiResult<Long>   // the run id
    suspend fun dismiss(session: Session, id: Long): ApiResult<Unit>
    suspend fun refresh(session: Session): ApiResult<Int>
    suspend fun setEnabled(session: Session, enabled: Boolean): ApiResult<Unit>
}
interface ComputerGateway {
    suspend fun computer(session: Session): ApiResult<ComputerStateDto>
    suspend fun screenshot(session: Session): ApiResult<ByteArray>
    suspend fun control(session: Session): ApiResult<ControlResponse>
    suspend fun release(session: Session): ApiResult<Unit>
    suspend fun teachStart(session: Session): ApiResult<Unit>
    suspend fun teachStop(session: Session, name: String): ApiResult<TeachResult>
}
interface RoutinesGateway {
    suspend fun routines(session: Session): ApiResult<RoutinesResponse>
    suspend fun routineAction(session: Session, id: Long, action: String): ApiResult<Unit>
    suspend fun deleteRoutine(session: Session, id: Long): ApiResult<Unit>
}
interface AgentGateway {
    suspend fun agent(session: Session): ApiResult<AgentResponse>
    suspend fun savePersona(session: Session, text: String): ApiResult<Unit>
    suspend fun saveNickname(session: Session, nickname: String): ApiResult<Unit>
    suspend fun addInstruction(session: Session, text: String): ApiResult<Unit>
    suspend fun dropInstruction(session: Session, id: Long): ApiResult<Unit>
}
```

- [ ] **Step 1: Failing API tests** (MockWebServer): each call hits the right method and path with the bearer token and decodes the §1.5 JSON (give each test a literal JSON body copied from the contract); request bodies leave null fields out; a 401 maps to `FailureKind.Unauthorized`; a 409 `LOCKED_CLASS` maps to `Rejected` with the server's message; `fileBytes` and `screenshot` read raw bytes through `executeRaw`; none runs on the main thread (extend the threading test pattern in `SpectraApiThreadingTest.kt` to one new call).
- [ ] **Step 2: Run to fail**, implement DTOs and `SpectraApi` methods using the existing `read`, `write`, `unit` and `executeRaw` helpers, add the fakes (each fake records calls and returns configurable results, like `FakeTeamGateway`), run `--tests "ng.spectra.app.data.*"` → PASS.
- [ ] **Step 3: Commit** `feat(android): the data layer for control, library, feed, computer, routines and agent`.

### Task B2: Control: rules, pause, reset, activity

**Files:**
- Create: `ui/control/ControlViewModel.kt`, `ControlScreen.kt`, `ActivityViewModel.kt`; tests `ControlViewModelTest.kt`, `ControlScreenTest.kt`
- Modify: `ui/me/MeScreen.kt` (a "Control" section with a button `onOpenControl`), `ui/me/MeRoute.kt`, `ui/home/HomeScreen.kt` and `HomeUi.kt` and `HomeMapper.kt` (Pause switch), `ui/work/WorkScreen.kt` (an Activity filter chip), `ui/UiGraph.kt`, `AppGraph.kt`, `test/.../TestGraph.kt`, `ui/AppRoot.kt`

**Interfaces:**
- `ControlViewModel(gateway: ControlGateway, sessions)`: `ui: StateFlow<ControlUi>` where `ControlUi` is `Loading | Unreachable(message) | Ready(rules, scope, paused, busy, error, reset: ResetFlow?)`; actions `load()`, `setMode(id, mode)`, `setPaused(on)`, `askReset(level)` (loads the preview, sets `reset = Confirm(level, counts)`), `confirmReset()`, `cancelReset()`.
- `ActivityViewModel(gateway, sessions)`: `ui` with `items`, `hasMore`, `loadMore()`.

- [ ] **Step 1: Failing view-model tests:** load shows every rule row with a locked row (`canFree = false`) refusing `setMode(id, "free")` without calling the gateway; a 409 from the server surfaces its message and rolls the row back; `setPaused(true)` calls the gateway and updates `paused`; `askReset("everything")` fetches the preview and shows counts, `confirmReset()` calls `reset` once and then `load()`, and a second tap during `busy` does nothing; `cancelReset()` calls nothing; a 401 clears the session.
- [ ] **Step 2: Failing screen tests:** rows render their labels; a locked row shows "Always asks" and no "Act freely" chip; "Hand off" chip click calls `onMode(id, "handoff")`; the reset confirmation shows the preview numbers and the words "This can't be undone"; the Home Pause switch toggles and the Home screen shows "Paused" state text when `paused`.
- [ ] **Step 3: Run to fail, implement, run to pass.** Mode chips use `ChoiceChip`; sections use `CardColumn`; the scope sentence is shown under the title; reset buttons use `ButtonKind.Secondary`; the confirm overlay is an in-tree overlay (`Scrim`), not a `Dialog`.
- [ ] **Step 4: Activity.** In Work, an "Activity" `ChoiceChip` swaps the list for `ActivityViewModel`'s items (icon-free rows: time, text); test: tapping the chip shows items and "Load more" calls `loadMore`.
- [ ] **Step 5: Run** `--tests "ng.spectra.app.ui.control.*" --tests "ng.spectra.app.ui.home.*" --tests "ng.spectra.app.ui.work.*" --tests "ng.spectra.app.ui.me.*"` → PASS.
- [ ] **Step 6: Commit** `feat(android): Control: rules, pause on Home, two-level reset, and an activity list in Work`.

### Task B3: Connect apps

**Files:**
- Create: `ui/apps/AppsViewModel.kt`, `AppsScreen.kt`; tests `AppsViewModelTest.kt`, `AppsScreenTest.kt`
- Modify: `ui/me/MeScreen.kt` (button), `ui/AppRoot.kt`, graphs

**Interfaces:** `AppsViewModel(gateway: ControlGateway, sessions)`: `ui` `Loading | Unreachable | Ready(items, busy, error, tokenFor: String?)`; actions `load()`, `setCeiling(appId, ceiling)`, `openToken(provider)`, `onToken(text)`, `saveToken()`, `disconnect(provider)`. The token field is held only in the view model, never logged, cleared on save or dismiss.

- [ ] **Step 1: Failing tests:** items show connected state and ceiling; `setCeiling("mail", "draft")` calls the gateway and re-reads; `saveToken()` with fewer than 8 characters does not call the gateway; a good token calls `saveToken(provider, token)`, clears the field and re-reads; the token never appears in `ui.toString()` after saving; a provider with `tokenEntry = false` (Google) shows the line "Connect this from chat with /connect google" and no token field; `disconnect` asks first (two taps).
- [ ] **Step 2: Run to fail, implement, run to pass.** The ceiling row is four `ChoiceChip`s: Read only, Draft only, Ask first, Act. A token field uses `SpectraTextField` with password visual transformation and `KeyboardType.Password`.
- [ ] **Step 3: Commit** `feat(android): Connect apps, with what each app may do and a place to paste a token`.

### Task B4: Attach in chat: photos, camera, files, voice note

**Files:**
- Create: `ui/chat/Attachment.kt`, `ui/chat/AttachViewModel.kt`, `ui/chat/AttachBar.kt`, `data/AttachmentReader.kt`, `res/xml/file_paths.xml`; tests `AttachViewModelTest.kt`, `AttachBarTest.kt`, `data/FakeAttachmentReader.kt`
- Modify: `ui/chat/ChatScreen.kt` (an attach button in `Composer`, the chip above the box), `ui/AppRoot.kt` (`ChatRoute`: launchers), `AppGraph.kt` and graphs, `AndroidManifest.xml` (a `FileProvider` with `res/xml/file_paths.xml`, `<cache-path name="shared" path="shared/"/>`), `ui/chat/ChatViewModel.kt` (send the attachment with the caption)

**Interfaces:**
- `data class Attachment(val name: String, val mime: String, val bytes: ByteArray, val kind: Kind)` with `Kind { Image, File, Voice }`.
- `interface AttachmentReader { suspend fun read(uri: String): AttachmentResult }` where `AttachmentResult` is `Ok(Attachment) | TooBig | Unreadable | Unsupported`; limit 15 MB; images over 2 MB are re-encoded as JPEG at quality 85 with the long edge at 2048 (the Android implementation; the fake skips this).
- `AttachViewModel(reader, share: ShareGateway, voice: TapRecorder-like recorder, sessions, channelId)`: `state` `{ attachment: Attachment?, sending, error, recording }`; `pick(uri)`, `clear()`, `startVoice()`, `stopVoice()`, `send(caption)` → calls `ShareGateway.shareFile(session, channelId, name, mime, bytes, caption)`.

- [ ] **Step 1: Failing tests:** `pick` of a readable image sets the attachment; `TooBig` sets the error "That one is too big (15 MB limit)"; `Unsupported` sets "I can't take that kind of file yet" (types: jpeg, png, webp, gif, pdf, txt, md, csv, json, docx, pptx, audio); `send("what is this?")` calls `shareFile` once with the caption and clears the attachment on success, keeps it and shows the message on failure (retryable); a second `send` while `sending` does nothing; voice: `startVoice` sets `recording`, `stopVoice` produces a `Voice` attachment (`audio/mp4` or the recorder's mime) and sends it with an empty caption; leaving the screen while recording stops and discards (reuses `leave()` semantics); the chip shows name and size and a Remove control; the Attach menu lists Photo, Camera, File, Voice note.
- [ ] **Step 2: Run to fail, implement.** Launchers in `ChatRoute`: `PickVisualMedia` for photos, `TakePicture` writing to a `FileProvider` URI in `cacheDir/shared/` for the camera (no camera permission), `OpenDocument` for files; the picked `Uri` is handed to the view model as a string; the mic permission flow reuses the existing `RECORD_AUDIO` launcher. After a send the chat refreshes through the existing channel stream (the server's reply arrives as `channel_message`).
- [ ] **Step 3: Android implementation of `AttachmentReader`** reads via `ContentResolver.openInputStream`, enforces the size cap while reading (stop at 15 MB + 1), and resolves the display name from `OpenableColumns`. Test it under Robolectric with a `ShadowContentResolver` stream for a small file and an oversize one.
- [ ] **Step 4: Run** `--tests "ng.spectra.app.ui.chat.*" --tests "ng.spectra.app.data.*"` → PASS.
- [ ] **Step 5: Commit** `feat(android): attach a photo, a file or a voice note in chat, and she reads, sees and hears it`.

### Task B5: Share a reply or file out of chat

**Files:**
- Create: `ui/chat/ShareOut.kt`, `ui/chat/MessageMenu.kt`; tests `ShareOutTest.kt`, `MessageMenuTest.kt`
- Modify: `ui/chat/MessageBubble.kt` and `ReplyFiles.kt` (long-press), `ui/AppRoot.kt` (provide `LocalShareOut`)

**Interfaces:** `interface ShareOut { fun shareText(text: String); fun copy(text: String); fun shareFile(name: String, mime: String, bytes: ByteArray) }` with `AndroidShareOut(context)` (`ACTION_SEND` with `text/plain`; for a file, write to `cacheDir/shared/<name>`, grant read via `FileProvider` and `ACTION_SEND` with `EXTRA_STREAM`, chooser title "Share"); `LocalShareOut` composition local; the message menu items: Share, Copy, and (for a file card) Save.

- [ ] **Step 1: Failing tests:** long-press on a message opens the menu with Share and Copy; Copy calls `copy` with the message text without the `[[file:…]]` and `![…](…)` lines; Share on text calls `shareText`; on a file card the menu also has Save (calls the existing `LocalFileSaver`) and Share fetches the bytes (`fileBytes`) then calls `shareFile`; a failed fetch shows "I couldn't get that file just now"; the menu closes on Back; file names are sanitised (no path separators) before the cache copy.
- [ ] **Step 2: Run to fail, implement** with an in-tree overlay menu (not a `Dialog`), **Step 3: run to pass**, **Step 4: commit** `feat(android): long-press her reply or a file to share, copy or save it`.

### Task B6: Library

**Files:**
- Create: `ui/library/LibraryViewModel.kt`, `LibraryScreen.kt`, `Thumbnail.kt`; tests `LibraryViewModelTest.kt`, `LibraryScreenTest.kt`
- Modify: `ui/home/HomeScreen.kt` (shortcut), `ui/AppRoot.kt`, graphs

**Interfaces:** `LibraryViewModel(gateway: LibraryGateway, sessions)`: `ui` `Loading | Unreachable | Ready(items, kind: Filter, hasMore, counts, busy, error, confirmDelete: LibraryItemDto?)`; `Filter { All, Images, Documents, Other }`; `load()`, `filter(f)`, `loadMore()`, `askDelete(item)`, `confirmDelete()`, `cancelDelete()`, `bytesFor(item)` (cached thumbnails: images only, at most 24 in memory, decoded at ≤ 256 px).

- [ ] **Step 1: Failing tests:** filters call the gateway with the right `kind`; `loadMore` passes `before = last id`; delete asks first, `confirmDelete` calls `deleteItem` and removes the row without a reload; a failed delete keeps the row and shows the message; images fetch bytes only for visible cells (assert no `fileBytes` call for documents); the screen shows the summary text, source ("You sent this" / "She made this") and size; empty state "Nothing here yet. Send her a picture or ask her to write something."; tapping an item opens its menu: Share, Save, Delete.
- [ ] **Step 2: Run to fail, implement, run to pass.** A two-column grid for images, rows for the rest. Share and Save reuse `ShareOut` and `LocalFileSaver`.
- [ ] **Step 3: Commit** `feat(android): the Library: what she made and what you sent, until you delete it`.

### Task B7: Feed and Ideas

**Files:**
- Create: `ui/feed/FeedViewModel.kt`, `FeedScreen.kt`; tests `FeedViewModelTest.kt`, `FeedScreenTest.kt`
- Modify: `ui/home/HomeScreen.kt`, `ui/AppRoot.kt`, graphs

**Interfaces:** `FeedViewModel(gateway: FeedGateway, sessions)`: `ui` `Loading | Unreachable | Ready(items, enabled, refreshesLeft, busy, error, startedRun: Long?)`; `load()`, `vote(id, up)`, `start(id)` (sets `startedRun`; the route opens that run on its plan), `dismiss(id)`, `refresh()`, `setEnabled(on)`, `consumeStarted()`.

- [ ] **Step 1: Failing tests:** `vote(id, true)` calls the gateway and marks the card liked, dismissing a card removes it; `start(id)` sets `startedRun` and the route opens `Overlay.Run`; `refresh()` shows the limit message on a 429 and disables the button when `refreshesLeft == 0`; toggling the switch calls `setEnabled`; with `enabled = false` the screen says "Ideas are off" and shows no cards; each card shows its title, its **why** line, and "Do it", thumbs up, thumbs down, "Not now"; "Do it" copy says "She'll show you the plan first."
- [ ] **Step 2: Run to fail, implement, run to pass, commit** `feat(android): Feed and Ideas: a few things she could help with, with thumbs and a plan-first Do it`.

### Task B8: Computer view, secure sign-in and teach

**Files:**
- Create: `ui/computer/ComputerViewModel.kt`, `ComputerScreen.kt`, `ViewerWebView.kt`, `ViewerAddress.kt`; tests `ComputerViewModelTest.kt`, `ComputerScreenTest.kt`, `ViewerAddressTest.kt`
- Modify: `ui/home/HomeScreen.kt`, `ui/AppRoot.kt`, graphs

**Interfaces:**
- `ViewerAddress.allowed(url: String): Boolean` reuses `ServerAddress`'s private-network rule (tailnet `100.64.0.0/10`, private ranges, `.local`; https always allowed; any other http refused).
- `ComputerViewModel(gateway: ComputerGateway, sessions)`: `ui` `Loading | Unreachable | Ready(state, shot: ByteArray?, shotAgeSeconds, controlUrl: String?, note: String?, teaching: Boolean, busy, error)`; `load()`, `startWatching()` / `stopWatching()` (a polling loop every 3 s that exists only between the two calls, driven by the screen's lifecycle, so `runTest` ends), `control()`, `release()`, `startTeach()`, `stopTeach(name)` → on success `savedRoutine: Long?`.

- [ ] **Step 1: Failing tests:** `ViewerAddress` accepts `http://100.98.84.88:6080/vnc.html`, `https://x.ts.net/…`, refuses `http://example.com`, `javascript:`, `file:`; the poller fetches a screenshot per tick only between `startWatching` and `stopWatching` and shows "X seconds ago"; a 404 shows "She isn't using the browser right now."; `control()` with `reachable = false` shows the server's note and no web view; with a reachable allowed URL sets `controlUrl` and the screen shows the viewer plus the banner "She can't see what you type here. Tap Done when you're signed in."; `release()` clears `controlUrl`; `startTeach` then `stopTeach("Pay my rent portal")` calls the gateway and the screen says "Saved for your approval in Routines."; no screen or view-model state contains the words password, card or a typed value (there is no field for them).
- [ ] **Step 2: Run to fail, implement.** `ViewerWebView` is an `AndroidView` of `WebView` with `javaScriptEnabled = true`, `allowFileAccess = false`, `allowContentAccess = false`, a `WebViewClient` that blocks any navigation to a host outside the first URL's host, and `destroy()` on dispose. Keep the web view out of Robolectric screen tests (test the banner and buttons around a slot lambda).
- [ ] **Step 3: Run** `--tests "ng.spectra.app.ui.computer.*"` → PASS.
- [ ] **Step 4: Commit** `feat(android): Computer: watch her browser, take control to sign in, hand it back, teach her a routine`.

### Task B9: Routines and skills

**Files:**
- Create: `ui/routines/RoutinesViewModel.kt`, `RoutinesScreen.kt`; tests `RoutinesViewModelTest.kt`, `RoutinesScreenTest.kt`
- Modify: `ui/home/HomeScreen.kt`, `ui/AppRoot.kt`, graphs

**Interfaces:** `RoutinesViewModel(gateway: RoutinesGateway, sessions)`: `ui` `Loading | Unreachable | Ready(items, busy, error, confirmDelete: RoutineDto?, ranRun: Long?)`; `load()`, `approve(id)`, `reject(id)`, `enable(id)`, `disable(id)`, `run(id)` (sets `ranRun` so the route opens the run), `askDelete(item)`, `confirmDelete()`, `cancelDelete()`.

- [ ] **Step 1: Failing tests:** pending routines show "Waiting for you" with Approve and Reject; an active one shows Pause and Run now; a disabled one shows Turn on; `run(id)` on success sets `ranRun`; delete asks first; steps expand to show instructions; the trigger label and "ran N times, N worked" render; approve calls `routineAction(id, "approve")` and re-reads.
- [ ] **Step 2: Run to fail, implement, run to pass, commit** `feat(android): Routines: saved methods you can approve, pause, run and delete`.

### Task B10: Agent: her personality and standing instructions (what she calls you is shown, not edited)

**Files:**
- Create: `ui/agent/AgentViewModel.kt`, `AgentScreen.kt`; tests `AgentViewModelTest.kt`, `AgentScreenTest.kt`
- Modify: `ui/me/MeScreen.kt` ("Her personality" button), `ui/AppRoot.kt`, graphs

**Interfaces:** `AgentViewModel(gateway: AgentGateway, sessions)`: `ui` `Loading | Unreachable | Ready(persona, personaDraft, nickname, nicknameDraft, instructions, instructionDraft, busy, error, saved: String?)`; `load()`, `onPersona(text)`, `savePersona()` (blocked over 8000 characters or empty), `onNickname`, `saveNickname()`, `onInstruction`, `addInstruction()`, `dropInstruction(id)`.

- [ ] **Step 1: Failing tests:** over-length persona never reaches the gateway and shows a count ("8,123 of 8,000"); a save sends the draft and shows "Saved"; the persona draft survives a failed save; instruction add and drop re-read; the screen says her name is fixed ("She is Spectra. The rest of her you can shape.") and shows a "See what she remembers" link calling `onOpenMemory`; no logging of text (assert the view model's `toString()` has no persona text).
- [ ] **Step 2: Run to fail, implement, run to pass, commit** `feat(android): Her personality: edit her persona, what she calls you and her standing instructions`.

### Task B11: Make it one app: entry points, docs, whole-suite check

**Files:**
- Modify: `ui/home/HomeScreen.kt` (the shortcut row: Feed, Library, Routines, Computer, each opens its overlay), `test/.../ui/AgenticFlowTest.kt` (a flow test: Home → Library → back; Me → Control → set a rule → back; chat attach → send), `android/README.md` (routes and the phone checklist), `docs/superpowers/specs/2026-12-02-spectra-app-design-system.md` (any new token), `AndroidManifest.xml` explanation table (FileProvider row)
- Create: `docs/superpowers/handoff/2026-12-03-control-library.md` (Task W1)

- [ ] **Step 1: Failing flow tests** in `AgenticFlowTest.kt` over `TestGraph` with the new fakes (add `control`, `library`, `feed`, `computer`, `routines`, `agent` parameters with defaults): the four shortcuts open their screens; Back returns to Home; Me opens Control and Apps and Her personality; a rule change reaches the fake gateway; Pause on Home reaches it.
- [ ] **Step 2: Implement** the shortcuts and finish `AppRoot` routes for every overlay (replace B0's placeholders).
- [ ] **Step 3: Docs.** README: the new `/api/app` routes, migrations 037 to 039, the `SPECTRA_DESKTOP_PUBLIC_URL` requirement for Take control, and a phone checklist including checks that things are **refused** (a locked rule row has no Act freely; Take control refuses a public http address; an oversize file is refused with the message; a pending routine from Teach does not run until approved; Pause stops a queued task and Resume brings back only that task).
- [ ] **Step 4: Verify** (Task W2 below) and commit `docs(android): one app: entry points, the new routes and the phone checklist`.

### Task W1: The handoff note

- [ ] Write `docs/superpowers/handoff/2026-12-03-control-library.md`: what is on the branch, how to install (`./gradlew :app:assembleDebug`, `adb install -r`), how to deploy (migrations 037 to 039 in order, backup first, `SPECTRA_DESKTOP_PUBLIC_URL` for Take control, `GROQ_API_KEY` for audio), decisions made without asking (including that shell, push, login and self-change rows stay at Ask and are locked against loosening rather than forced to Hand off), anything unverified (live teach recorder, WebView viewer, camera, foreground behaviour, rules under a real overnight run), blocked tasks and why, and follow-ups.

### Task W2: Final verification

- [ ] Server: run the whole suite in three parts (`ls tests/*.test.js`, split by halves/thirds) with `--test-reporter=tap`; expected: 0 failed (the `unslop/` folder's tests are not part of `tests/`). `npx eslint` on every touched server file: clean.
- [ ] Android: `timeout 540 ./gradlew --offline :app:testDebugUnitTest` in slices if the single run is killed (`--tests "ng.spectra.app.data.*"`, then `ui.*`, then the rest); `./gradlew :app:assembleDebug` OK; `./gradlew --stop`.
- [ ] `git status` shows only intended files; `unslop/` and the failure log untouched; nothing pushed.

---

## Self-review

**Spec coverage.** Rules and ceilings → S1, S3, B2, B3. Pause and two-level reset → S2, S3, B2. Activity → S3, B2. Connect apps → S3 (`/apps`), B3. Library → S4, B6. Upload (photos, camera, files, voice notes, she sees/hears/reads) → S5, B4. Share out → B5. Feed and Ideas → S6, B7. Computer, secure sign-in, teach → S7, S8, B8. Routines and skills → S9, B9. Agent, persona, memory link → S10, B10. Navigation and entry points → B0, B11. Declined screens are listed in §1.1 and §1.4.

**Placeholder scan.** No "TBD" or "similar to". Two steps tell the implementer to read a named file's exports before writing (S10 `identity.js` nickname writer and `instructions.js`; S2 and S6 real test file names) because those exact names were not read while planning; they say what to look for.

**Type consistency.** Rule modes are `free|ask|handoff` and ceilings `read|draft|ask|act` in the migration, `rules.js`, §1.5 and the Android gateway. Deny codes `RULE_HAND_OFF`, `APP_READ_ONLY`, `APP_DRAFT_ONLY` appear in S1 and are only displayed, never matched, by the app. `Overlay` names in B0 match the routes filled in B2 to B10. `ShareGateway.shareFile` (existing) is what B4 calls; it passes the channel id as the server expects (`general` or the numeric id).
