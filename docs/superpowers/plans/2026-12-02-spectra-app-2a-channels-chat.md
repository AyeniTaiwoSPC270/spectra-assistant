# Spectra App 2A: Channels and Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stored channels and a Chat screen: talk to Spectra in #general (the one continuous conversation) and in topic channels (threads with their own history and an optional teammate), with replies arriving live.

**Architecture:** The server gets two tables (migration 031), a channel store, a `thread` option on the brain (history and prompt only; the caller saves), and an app-chat pipeline that accepts a message at once, intercepts stop words before the model, runs turns one at a time, saves teammate reports and her reply, and emits `channel_message` events. Six new routes under `/api/app` expose it, and `/api/app/home` lists the stored channels with unread counts. The app adds models, gateway calls, a chat repository with pending-send handling, a view model, a Chat screen, a create-channel sheet and navigation from Home.

**Tech Stack:** As Plan 1: Node 22 ESM and `node --test`; Kotlin 2.0.21, Compose BOM 2024.10.01, OkHttp 4.12.0, kotlinx.serialization, Robolectric and Roborazzi.

**Spec:** `docs/superpowers/specs/2026-12-02-spectra-app-channels-chat-design.md`, with `2026-12-02-spectra-app-design-system.md` for every visual value. Roadmap: `2026-12-02-spectra-app-roadmap.md`.

## Global Constraints

- All Plan 1 constraints still apply: exact design tokens from the design spec, Material-free Compose with `SText`, 48 dp targets, reduced motion honoured, no emoji, plain copy where money or security is involved, the token never in a log, tests never touch the real server, `./gradlew` only, commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` as a separate paragraph.
- Do not weaken any safety rule: owner stop and continue are handled before the model, approvals and the taint hold are unchanged, teammates never act, the `<untrusted>` wrapping is unchanged, and the app gets no new slash commands.
- Migrations are self-contained: `CREATE TABLE IF NOT EXISTS`, no foreign keys, no `ALTER` of an older table.
- A channel name is 2 to 24 lowercase letters, digits, dashes or underscores, starting with a letter; `general` is reserved; at most 12 live channels; a message is at most 8000 characters.
- Never print message text from the live server while checking a deploy; counts and ids only.
- Leave `unslop/` and `docs/audit/spectra-failure-log-2026-11-23.md` alone. Work on a branch named `app/plan-2a-channels-chat`, never on `main`.
- On this machine's slow network run Gradle through the helper that adds the Maven mirror and long timeouts (`g.sh` in the session scratchpad: it is `./gradlew` plus `-I mirror.init.gradle` and the `-Dorg.gradle.internal.*` timeouts). The commands below say `./gradlew`; add those flags if a download stalls. `node --test` with a directory argument runs nothing useful: pass files or a glob.
- The repository's root `.gitignore` is already corrected for `android/app/src/test`; check `git status` after adding test files.

---

## File structure

Server (repository root):

| File | Responsibility |
| --- | --- |
| `lib/spectra/migrations/031_channels.sql` (create) | The two tables |
| `lib/spectra/channels.js` (create) | Channel store: create, list, archive, messages, unread, read marker, brain turns |
| `lib/spectra/brain.js` (modify) | The `thread` option: history, prompt note, no saving |
| `lib/spectra/appChat.js` (create) | The app-chat pipeline: send, stop interception, queue, reports, events, working set, general history |
| `lib/spectra/index.js` (modify) | `chatText` takes a thread; builds `appChat`; exposes it on the runtime |
| `lib/spectra/api/appHome.js` (modify) | Stored channels, unread, working state |
| `lib/spectra/api/server.js` (modify) | The five channel routes |
| `tests/channels.test.js`, `tests/channelBrain.test.js`, `tests/appChat.test.js`, `tests/appChannelsApi.test.js` (create) | Tests |
| `tests/appHome.test.js`, `tests/fixtures/appHomeSample.js`, `android/app/src/test/resources/home-sample.json` (modify) | Home now lists stored channels |

Android (`android/app/src/main/java/ng/spectra/app/`):

| File | Responsibility |
| --- | --- |
| `data/Models.kt`, `data/SpectraApi.kt` (modify) | Message, send, create-channel and teammate wire models; five gateway calls |
| `data/ChatRepository.kt` (create) | One channel's messages: load, live refresh, pending sends, retry |
| `ui/chat/ChatUi.kt`, `ChatViewModel.kt`, `ChatScreen.kt`, `MessageBubble.kt` (create) | State, view model, screen and bubbles |
| `ui/home/NewChannelSheet.kt`, `HomeViewModel.kt`, `HomeScreen.kt` (create/modify) | The create-channel sheet and its wiring |
| `ui/AppRoot.kt`, `AppGraph.kt` (modify) | Navigation to a channel; Chat tab is #general; avatar opens #general |
| `app/src/test/**` (create/modify) | JVM and screenshot tests |

---

## Task 1: Channels store and migration

**Files:**
- Create: `lib/spectra/migrations/031_channels.sql`, `lib/spectra/channels.js`
- Test: `tests/channels.test.js`

**Interfaces:**
- Consumes: `createAgentStore(db).get(name)` from `lib/spectra/agentTeam.js`.
- Produces: `MAX_CHANNELS = 12`, `MAX_MESSAGE_CHARS = 8000`, `clipText(text, max?)`, and `createChannelStore(db)` returning
  `create({ name, agent? }, now?) -> { ok: true, id, name, agent } | { ok: false, code, message }`,
  `list() -> Array<{ id, name, agent, readThrough, createdAt }>`, `get(id)`, `archive(id, now?) -> boolean`,
  `addMessage(channelId, { role: "user"|"assistant"|"agent", agent?, text }, now?) -> id | null`,
  `messages(channelId, { beforeId?, afterId?, limit? }) -> { items: Array<{ id, role, agent, text, ts }>, hasMore }` (oldest first),
  `lastMessage(channelId) -> { role, agent, text, ts } | null`, `unread(channelId) -> number`, `markRead(channelId, throughId)`,
  `turns(channelId, limit?) -> Array<{ role: "user"|"assistant", text, ts }>` (oldest first, a teammate's report shown as an assistant line).

- [ ] **Step 1: Create the branch and write the failing test**

```bash
git switch -c app/plan-2a-channels-chat
```

Create `tests/channels.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAgentStore } from "../lib/spectra/agentTeam.js";
import { MAX_CHANNELS, createChannelStore } from "../lib/spectra/channels.js";

const T = Date.UTC(2026, 11, 2, 9, 0);

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-channels-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

const addScout = (db) => createAgentStore(db).create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T);

test("a channel is made with a clean name and, if asked, an existing teammate", async () => {
  await withDb((db) => {
    addScout(db);
    const store = createChannelStore(db);
    const made = store.create({ name: "  #Jobs ", agent: "Scout" }, T);
    assert.equal(made.ok, true);
    assert.equal(made.name, "jobs");
    assert.equal(made.agent, "scout");
    assert.deepEqual(store.list(), [{ id: made.id, name: "jobs", agent: "scout", readThrough: 0, createdAt: T }]);
    assert.equal(store.get(made.id).name, "jobs");
    assert.equal(store.create({ name: "errands" }, T).ok, true, "a teammate is optional");
  });
});

test("a bad name, a taken name, a missing teammate and too many channels are refused with a code", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    for (const name of ["j", "9lives", "has space", "x".repeat(30), "", "Bad!"]) assert.equal(store.create({ name }, T).code, "BAD_NAME", name);
    assert.equal(store.create({ name: "general" }, T).code, "RESERVED");
    assert.equal(store.create({ name: "jobs", agent: "nobody" }, T).code, "NO_SUCH_AGENT");
    assert.equal(store.create({ name: "jobs" }, T).ok, true);
    assert.equal(store.create({ name: "jobs" }, T).code, "NAME_TAKEN");
    for (let i = 1; i < MAX_CHANNELS; i += 1) assert.equal(store.create({ name: `room${i}` }, T).ok, true);
    assert.equal(store.create({ name: "onemore" }, T).code, "TOO_MANY");
  });
});

test("an archived channel disappears and its name can be used again", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    assert.equal(store.archive(id, T + 1), true);
    assert.equal(store.archive(id, T + 2), false);
    assert.equal(store.get(id), null);
    assert.deepEqual(store.list(), []);
    assert.equal(store.create({ name: "jobs" }, T + 3).ok, true);
  });
});

test("messages page in order, and an empty or oversize one is handled", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    const ids = [];
    for (let i = 1; i <= 5; i += 1) ids.push(store.addMessage(id, { role: i % 2 ? "user" : "assistant", text: `m${i}` }, T + i));
    const texts = (page) => page.items.map((m) => m.text);

    assert.deepEqual(texts(store.messages(id, { limit: 3 })), ["m3", "m4", "m5"]);
    assert.equal(store.messages(id, { limit: 3 }).hasMore, true);
    assert.deepEqual(texts(store.messages(id, { limit: 2, beforeId: ids[3] })), ["m2", "m3"]);
    assert.deepEqual(texts(store.messages(id, { beforeId: ids[2], limit: 10 })), ["m1", "m2"]);
    assert.equal(store.messages(id, { beforeId: ids[2], limit: 10 }).hasMore, false);
    assert.deepEqual(texts(store.messages(id, { afterId: ids[2], limit: 10 })), ["m4", "m5"]);
    assert.deepEqual(texts(store.messages(id, { afterId: ids[4], limit: 10 })), []);

    assert.equal(store.addMessage(id, { role: "user", text: "   " }, T), null, "an empty message is not stored");
    assert.equal(typeof store.addMessage(id, { role: "user", text: "y".repeat(9000) }, T + 9), "number");
    assert.equal(store.lastMessage(id).text.length, 8000, "an oversize message is cut to 8000");
  });
});

test("a teammate's message keeps its author and a user message never has one", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    store.addMessage(id, { role: "agent", agent: "scout", text: "Found four." }, T);
    store.addMessage(id, { role: "user", agent: "scout", text: "hello" }, T + 1);
    const [report, mine] = store.messages(id, {}).items;
    assert.equal(report.agent, "scout");
    assert.equal(mine.agent, null);
  });
});

test("unread counts what she and the teammate said after the marker, and the marker only moves forward", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    const first = store.addMessage(id, { role: "user", text: "hi" }, T);
    store.addMessage(id, { role: "assistant", text: "hello" }, T + 1);
    const report = store.addMessage(id, { role: "agent", agent: "scout", text: "found" }, T + 2);
    assert.equal(store.unread(id), 2, "his own message is never unread");
    store.markRead(id, report);
    assert.equal(store.unread(id), 0);
    store.markRead(id, first);
    assert.equal(store.get(id).readThrough, report, "it never moves back");
    store.addMessage(id, { role: "assistant", text: "more" }, T + 3);
    assert.equal(store.unread(id), 1);
  });
});

test("the brain's turns are oldest first, capped, with a report shown as a line she can read", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    store.addMessage(id, { role: "user", text: "find roles" }, T);
    store.addMessage(id, { role: "agent", agent: "scout", text: "Found four." }, T + 1);
    store.addMessage(id, { role: "assistant", text: "Four roles." }, T + 2);
    assert.deepEqual(store.turns(id, 30), [
      { role: "user", text: "find roles", ts: T },
      { role: "assistant", text: "scout (teammate) reported: Found four.", ts: T + 1 },
      { role: "assistant", text: "Four roles.", ts: T + 2 },
    ]);
    assert.deepEqual(store.turns(id, 1).map((t) => t.text), ["Four roles."]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test tests/channels.test.js`
Expected: FAIL with `Cannot find module '.../lib/spectra/channels.js'`.

- [ ] **Step 3: Write the migration**

Create `lib/spectra/migrations/031_channels.sql`:

```sql
-- Topic channels for the phone app. A channel is a thread with its own message history and
-- an optional teammate. Self-contained: no foreign keys and nothing altered, so an older
-- database can always open. #general is not a row; it is the existing conversations table.
CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  agent TEXT,
  read_through INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_channels_name_live ON channels(name) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS channel_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'agent')),
  agent TEXT,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_channel_messages_channel ON channel_messages(channel_id, id);
```

- [ ] **Step 4: Write the store**

Create `lib/spectra/channels.js`:

```js
import { createAgentStore } from "./agentTeam.js";

/**
 * Topic channels for the phone app: a name, an optional teammate, and a thread of messages
 * of their own. #general is not stored here; it is the one conversation she already has.
 */

export const MAX_CHANNELS = 12;
export const MAX_MESSAGE_CHARS = 8000;
const NAME = /^[a-z][a-z0-9_-]{1,23}$/;

export const clipText = (text, max = MAX_MESSAGE_CHARS) => String(text ?? "").trim().slice(0, max);

export function createChannelStore(db) {
  if (!db) throw new TypeError("Channels need a database");
  const shape = (row) =>
    row ? { id: row.id, name: row.name, agent: row.agent || null, readThrough: row.read_through, createdAt: row.created_at } : null;

  return {
    create({ name, agent } = {}, now = Date.now()) {
      const clean = String(name ?? "").trim().toLowerCase().replace(/^#/, "");
      if (!NAME.test(clean))
        return { ok: false, code: "BAD_NAME", message: "A channel name is 2 to 24 lowercase letters, numbers, dashes or underscores, starting with a letter." };
      if (clean === "general") return { ok: false, code: "RESERVED", message: "#general already exists." };
      const teammate = agent ? String(agent).trim().toLowerCase() : null;
      if (teammate && !createAgentStore(db).get(teammate))
        return { ok: false, code: "NO_SUCH_AGENT", message: `There is no teammate called ${teammate}.` };
      if (db.prepare("SELECT COUNT(*) n FROM channels WHERE archived_at IS NULL").get().n >= MAX_CHANNELS)
        return { ok: false, code: "TOO_MANY", message: `There are already ${MAX_CHANNELS} channels. Archive one first.` };
      if (db.prepare("SELECT 1 FROM channels WHERE name = ? AND archived_at IS NULL").get(clean))
        return { ok: false, code: "NAME_TAKEN", message: `#${clean} already exists.` };
      const info = db.prepare("INSERT INTO channels(name, agent, read_through, created_at) VALUES (?, ?, 0, ?)").run(clean, teammate, Number(now));
      return { ok: true, id: Number(info.lastInsertRowid), name: clean, agent: teammate };
    },

    list: () => db.prepare("SELECT * FROM channels WHERE archived_at IS NULL ORDER BY id").all().map(shape),

    get: (id) => shape(db.prepare("SELECT * FROM channels WHERE id = ? AND archived_at IS NULL").get(Number(id))),

    archive: (id, now = Date.now()) =>
      db.prepare("UPDATE channels SET archived_at = ? WHERE id = ? AND archived_at IS NULL").run(Number(now), Number(id)).changes === 1,

    addMessage(channelId, { role, agent = null, text }, now = Date.now()) {
      const body = clipText(text);
      if (!body) return null;
      const info = db
        .prepare("INSERT INTO channel_messages(channel_id, role, agent, text, ts) VALUES (?, ?, ?, ?, ?)")
        .run(Number(channelId), role, role === "agent" ? agent : null, body, Number(now));
      return Number(info.lastInsertRowid);
    },

    /** Oldest first. `afterId` pages forward (what is new); otherwise the newest page, or the page before `beforeId`. */
    messages(channelId, { beforeId = null, afterId = null, limit = 50 } = {}) {
      const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
      const id = Number(channelId);
      const rows =
        afterId !== null && afterId !== undefined
          ? db
              .prepare("SELECT id, role, agent, text, ts FROM channel_messages WHERE channel_id = ? AND id > ? ORDER BY id ASC LIMIT ?")
              .all(id, Number(afterId), cap)
          : db
              .prepare("SELECT id, role, agent, text, ts FROM channel_messages WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?")
              .all(id, beforeId === null || beforeId === undefined ? Number.MAX_SAFE_INTEGER : Number(beforeId), cap)
              .reverse();
      return { items: rows, hasMore: rows.length === cap };
    },

    lastMessage: (channelId) =>
      db.prepare("SELECT role, agent, text, ts FROM channel_messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1").get(Number(channelId)) || null,

    unread: (channelId) =>
      db
        .prepare(
          "SELECT COUNT(*) n FROM channel_messages m JOIN channels c ON c.id = m.channel_id WHERE m.channel_id = ? AND m.role != 'user' AND m.id > c.read_through",
        )
        .get(Number(channelId)).n,

    markRead: (channelId, throughId) =>
      db.prepare("UPDATE channels SET read_through = MAX(read_through, ?) WHERE id = ?").run(Number(throughId) || 0, Number(channelId)),

    /** What the brain reads as history: oldest first, a teammate's report as a line from the assistant side. */
    turns(channelId, limit = 30) {
      return db
        .prepare("SELECT role, agent, text, ts FROM channel_messages WHERE channel_id = ? ORDER BY id DESC LIMIT ?")
        .all(Number(channelId), Number(limit))
        .reverse()
        .map((row) =>
          row.role === "agent"
            ? { role: "assistant", text: `${row.agent || "A teammate"} (teammate) reported: ${row.text}`, ts: row.ts }
            : { role: row.role, text: row.text, ts: row.ts },
        );
    },
  };
}
```

- [ ] **Step 5: Run the test and the linter**

Run: `node --test tests/channels.test.js && npx eslint lib/spectra/channels.js tests/channels.test.js`
Expected: 7 tests PASS, eslint silent.

- [ ] **Step 6: Commit**

```bash
git add lib/spectra/migrations/031_channels.sql lib/spectra/channels.js tests/channels.test.js
git commit -m "feat(channels): stored topic channels with their own messages" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 2: The brain reads a thread

**Files:**
- Modify: `lib/spectra/brain.js`
- Test: `tests/channelBrain.test.js`

**Interfaces:**
- Consumes: `createChannelStore(db).turns(id, 30)` from Task 1.
- Produces: `chat({ ..., thread })` where `thread = { id: number, name: string, agent: { name, role } | null }`. With a thread the brain reads that channel's last 30 messages as its history, adds one paragraph to her system prompt, and **saves nothing**: the caller saves the owner's message before the turn and her reply after it. Without a thread nothing changes.

- [ ] **Step 1: Write the failing test**

Create `tests/channelBrain.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { createAgentStore } from "../lib/spectra/agentTeam.js";

const T = Date.UTC(2026, 11, 2, 9, 0);
const SCOUT = { name: "scout", role: "Finds things on the web and reports back." };

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-channel-brain-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function textProvider(reply = "Noted.") {
  const requests = [];
  return {
    requests,
    async generate(request) {
      requests.push(request);
      return { text: reply, toolCalls: [], model: "mock/model", usage: null };
    },
  };
}

function seedThread(db) {
  createAgentStore(db).create({ ...SCOUT, tools: ["web"] }, T);
  const store = createChannelStore(db);
  const { id } = store.create({ name: "jobs", agent: "scout" }, T);
  store.addMessage(id, { role: "user", text: "Earlier in jobs: look for roles in Lagos." }, T + 1);
  store.addMessage(id, { role: "assistant", text: "Earlier reply in jobs: I will look." }, T + 2);
  store.addMessage(id, { role: "agent", agent: "scout", text: "Found four roles." }, T + 3);
  // The pipeline saves the owner's message before the turn, so it is already the last line.
  store.addMessage(id, { role: "user", text: "Which one pays best?" }, T + 4);
  db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', 'Earlier in general: remind me about rent.', 'telegram', ?)").run(T);
  return id;
}

const threadOf = (id) => ({ id, name: "jobs", agent: SCOUT });
const counts = (db) => ({
  conversations: db.prepare("SELECT COUNT(*) n FROM conversations").get().n,
  channelMessages: db.prepare("SELECT COUNT(*) n FROM channel_messages").get().n,
});

test("a thread turn reads the channel's own history and not the shared conversation", async () => {
  await withDb(async (db) => {
    const id = seedThread(db);
    const provider = textProvider("The second one.");
    const result = await chat({ text: "Which one pays best?", transport: "web", db, provider, thread: threadOf(id) });
    assert.equal(result.text, "The second one.");
    const history = provider.requests[0].messages.slice(1).map((m) => m.content).join("\n");
    assert.match(history, /Earlier in jobs: look for roles in Lagos/);
    assert.match(history, /scout \(teammate\) reported: Found four roles/);
    assert.match(history, /Which one pays best/);
    assert.doesNotMatch(history, /remind me about rent/);
  });
});

test("the brain saves nothing for a thread, because the caller does", async () => {
  await withDb(async (db) => {
    const id = seedThread(db);
    const before = counts(db);
    await chat({ text: "Which one pays best?", transport: "web", db, provider: textProvider(), thread: threadOf(id) });
    assert.deepEqual(counts(db), before);
  });
});

test("her prompt names the channel and its teammate and tells her how to hand work over", async () => {
  await withDb(async (db) => {
    const id = seedThread(db);
    const provider = textProvider();
    await chat({ text: "Which one pays best?", transport: "web", db, provider, thread: threadOf(id) });
    const system = provider.requests[0].messages[0].content;
    assert.match(system, /channel #jobs/);
    assert.match(system, /teammate in this channel is scout/);
    assert.match(system, /delegate_tasks/);
    assert.match(system, /agent "scout"/);
  });
});

test("a channel with no teammate gets the channel line and no teammate line", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    createChannelStore(db).addMessage(id, { role: "user", text: "Plan Saturday." }, T);
    const provider = textProvider();
    await chat({ text: "Plan Saturday.", transport: "web", db, provider, thread: { id, name: "errands", agent: null } });
    const system = provider.requests[0].messages[0].content;
    assert.match(system, /channel #errands/);
    assert.doesNotMatch(system, /teammate in this channel/);
  });
});

test("without a thread nothing changes: she saves both lines to the shared conversation", async () => {
  await withDb(async (db) => {
    const provider = textProvider("Hello.");
    await chat({ text: "hi", transport: "web", db, provider });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM conversations").get().n, 2);
    assert.doesNotMatch(provider.requests[0].messages[0].content, /You are in the channel/);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test tests/channelBrain.test.js`
Expected: FAIL. The thread tests fail because `chat` ignores `thread` (the history still comes from `conversations`, and it saves to it).

- [ ] **Step 3: Edit `lib/spectra/brain.js`**

Create `edit-brain-thread.cjs` (a scratch script; do not commit it) and run it with `node edit-brain-thread.cjs` from the repository root. It matches line endings, so it works on the CRLF working copy:

```js
const fs = require("fs");
const file = "lib/spectra/brain.js";
let s = fs.readFileSync(file, "utf8");
const n = s.includes("\r\n") ? "\r\n" : "\n";
const swap = (a, b) => {
  const A = a.replace(/\n/g, n);
  const B = b.replace(/\n/g, n);
  if (s.split(A).length !== 2) throw new Error("anchor missing or not unique: " + a.slice(0, 70));
  s = s.replace(A, () => B);
};

swap(
  'import { openSpectraDb } from "./db.js";',
  'import { openSpectraDb } from "./db.js";\nimport { createChannelStore } from "./channels.js";',
);

// contextFor: a thread's own turns replace the shared conversation.
swap(
  `    freshnessSensitive = false,
    env = process.env,
  } = {},
) {`,
  `    freshnessSensitive = false,
    env = process.env,
    threadId = null,
  } = {},
) {`,
);
swap(
  `  const turns = db
    .prepare(
      "SELECT role, text, ts FROM conversations WHERE role IN ('user', 'assistant') ORDER BY ts DESC, id DESC LIMIT 30",
    )
    .all()
    .reverse()
    // A line without a time`,
  `  const turns = (threadId
    ? createChannelStore(db).turns(threadId, 30)
    : db
        .prepare(
          "SELECT role, text, ts FROM conversations WHERE role IN ('user', 'assistant') ORDER BY ts DESC, id DESC LIMIT 30",
        )
        .all()
        .reverse()
  )
    // A line without a time`,
);

// The note that tells her where she is.
swap(
  "function fixedSystemPrompt(persona, context, timezone, {",
  `/** One paragraph for a topic channel: where she is, and who else is there. Empty outside a thread. */
function threadNote(thread) {
  if (!thread) return "";
  const lines = [
    \`You are in the channel #\${thread.name}, a thread of its own. The conversation above is only what was said in this channel. Your memories, goals, tools and rules are the same as everywhere else.\`,
  ];
  if (thread.agent)
    lines.push(
      \`The teammate in this channel is \${thread.agent.name}: \${thread.agent.role} When a job suits them, hand it over with delegate_tasks and agent "\${thread.agent.name}". Their report is posted in this channel under their name, so say what it means for him instead of repeating it.\`,
    );
  return lines.join("\\n");
}

function fixedSystemPrompt(persona, context, timezone, {`,
);

// chat(): the option, and no saving for a thread.
swap("  ownerGroup = null,\n", "  ownerGroup = null,\n  // A topic channel: its own history, and the caller saves the messages.\n  thread = null,\n");
swap('  saveConversation(db, "user", text, transport, timestamp);', '  if (!thread) saveConversation(db, "user", text, transport, timestamp);');
swap(
  "    freshnessSensitive: freshnessDecision.check || staleMemory,\n    env: process.env,\n  });",
  "    freshnessSensitive: freshnessDecision.check || staleMemory,\n    env: process.env,\n    threadId: thread?.id ?? null,\n  });",
);
swap(
  "    fixedSystemPrompt(loadPersona(), context, timezone, { web: Boolean(web), channels, transport }),\n    learned,",
  "    fixedSystemPrompt(loadPersona(), context, timezone, { web: Boolean(web), channels, transport }),\n    threadNote(thread),\n    learned,",
);
swap(
  '  saveConversation(db, "assistant", reply, transport, Number(now()));',
  '  if (!thread) saveConversation(db, "assistant", reply, transport, Number(now()));',
);

fs.writeFileSync(file, s);
console.log("brain.js edited");
```

- [ ] **Step 4: Run the new tests and the existing brain tests**

Run: `node --test tests/channelBrain.test.js tests/brain.test.js && npx eslint lib/spectra/brain.js tests/channelBrain.test.js`
Expected: the 5 new tests and every existing brain test PASS, eslint silent. If `swap` throws "anchor missing or not unique", the file has drifted from the lines this plan quotes; read the named line in `brain.js`, adjust the quoted text, and run again.

- [ ] **Step 5: Commit**

```bash
rm edit-brain-thread.cjs
git add lib/spectra/brain.js tests/channelBrain.test.js
git commit -m "feat(brain): a thread option, so a channel has its own history" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 3: The app-chat pipeline

**Files:**
- Create: `lib/spectra/appChat.js`
- Modify: `lib/spectra/index.js`
- Test: `tests/appChat.test.js`

**Interfaces:**
- Consumes: `createChannelStore`, `clipText`, `MAX_MESSAGE_CHARS` (Task 1); `createAgentStore(db).get(name)`; `ownerStopIntent(text)` from `lib/spectra/stopIntent.js`; the runtime's `chatText` and `handleOwnerStop`.
- Produces from `lib/spectra/appChat.js`:
  - `GENERAL = "general"`, `APOLOGY`, `normaliseChannelId(value) -> "general" | positive integer | null`.
  - `createAppReads(db)` with `exists(id)`, `messages(id, { beforeId?, afterId?, limit? }) -> { items, hasMore } | null`, `unread(id) -> number`, `markRead(id, through) -> boolean`. Items are `{ id, role, agent, text, ts }`, oldest first. For `general` they come from `conversations` (roles `user` and `assistant`, any transport).
  - `createAppChat({ db, runTurn, applyStop, emit?, now? })` returning `{ send, messages, unread, markRead, working, idle }`:
    `send(channelId, text) -> Promise<{ ok: true, status: 202, messageId: number | null } | { ok: false, status, code, message }>`;
    `working() -> Set<string>` of channel ids with a turn queued or running (`"general"` or `"7"`); `idle() -> Promise<void>` resolves when the queue is empty.
  - Events through `emit`: `{ type: "channel_message", ts, channelId: "general" | "7", id, role, agent? }`.
  - `runTurn(text, thread)` is `chatText` bound for the app; `applyStop(intent)` resolves to the sentence to say, or null.
- Runtime: `runtime.appChat` is this object.

- [ ] **Step 1: Write the failing test**

Create `tests/appChat.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAgentStore } from "../lib/spectra/agentTeam.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { APOLOGY, createAppChat, createAppReads, normaliseChannelId } from "../lib/spectra/appChat.js";

const T = Date.UTC(2026, 11, 2, 9, 0);
const tick = () => new Promise((resolve) => setImmediate(resolve));
const gate = () => {
  let open;
  const promise = new Promise((resolve) => {
    open = resolve;
  });
  return { promise, open };
};

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-appchat-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

/** A pipeline with a scripted model. The scripted turn also writes to `conversations` when there is no thread, as the real brain does. */
function setup(db, { runTurn, applyStop = async () => null } = {}) {
  const events = [];
  const turns = [];
  const scripted =
    runTurn ||
    (async (text, thread) => {
      turns.push({ text, thread });
      if (!thread) {
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', ?, 'web', ?)").run(text, T);
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', ?, 'web', ?)").run(`reply to ${text}`, T + 1);
      }
      return { text: `reply to ${text}`, actions: [] };
    });
  const chatApp = createAppChat({ db, runTurn: scripted, applyStop, emit: (event) => events.push(event), now: () => T });
  return { chatApp, events, turns };
}

const lines = (db, id) => db.prepare("SELECT role, agent, text FROM channel_messages WHERE channel_id = ? ORDER BY id").all(id);

test("a channel id is general or a positive number, and nothing else", () => {
  assert.equal(normaliseChannelId("general"), "general");
  assert.equal(normaliseChannelId(" General "), "general");
  assert.equal(normaliseChannelId("7"), 7);
  assert.equal(normaliseChannelId(7), 7);
  for (const bad of ["0", "-1", "7a", "", null, undefined, "1.5", "12345678901"]) assert.equal(normaliseChannelId(bad), null, String(bad));
});

test("a topic message is saved at once, and her reply when the turn ends", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp, events, turns } = setup(db);
    const sent = await chatApp.send(id, "Plan Saturday.");
    assert.deepEqual({ ok: sent.ok, status: sent.status, hasId: typeof sent.messageId }, { ok: true, status: 202, hasId: "number" });
    assert.deepEqual(lines(db, id), [{ role: "user", agent: null, text: "Plan Saturday." }]);
    assert.deepEqual([...chatApp.working()], [String(id)]);
    await chatApp.idle();
    assert.deepEqual(lines(db, id).map((m) => `${m.role}: ${m.text}`), ["user: Plan Saturday.", "assistant: reply to Plan Saturday."]);
    assert.equal(chatApp.working().size, 0);
    assert.deepEqual(turns[0].thread, { id, name: "errands", agent: null });
    assert.deepEqual(events.map((e) => [e.type, e.channelId, e.role]), [
      ["channel_message", String(id), "user"],
      ["channel_message", String(id), "assistant"],
    ]);
  });
});

test("a teammate's reports are saved first, under their name, then her own reply", async () => {
  await withDb(async (db) => {
    createAgentStore(db).create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T);
    const { id } = createChannelStore(db).create({ name: "jobs", agent: "scout" }, T);
    const { chatApp, turns } = setup(db, {
      runTurn: async (text, thread) => {
        turns.push({ text, thread });
        return {
          text: "Four roles, the second pays best.",
          actions: [
            { name: "delegate_tasks", result: { ok: true, reports: [{ title: "Roles", ok: true, text: "Found four." }, { title: "Empty", ok: false, text: "" }] } },
            { name: "set_emotion", result: { ok: true } },
          ],
        };
      },
    });
    await chatApp.send(id, "Find roles.");
    await chatApp.idle();
    assert.deepEqual(lines(db, id), [
      { role: "user", agent: null, text: "Find roles." },
      { role: "agent", agent: "scout", text: "Roles: Found four." },
      { role: "assistant", agent: null, text: "Four roles, the second pays best." },
    ]);
    assert.deepEqual(turns[0].thread.agent, { name: "scout", role: "Finds things on the web and reports back." });
  });
});

test("in a channel with no teammate a report is not posted as one", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp } = setup(db, {
      runTurn: async () => ({ text: "Done.", actions: [{ name: "delegate_tasks", result: { reports: [{ title: "x", ok: true, text: "something" }] } }] }),
    });
    await chatApp.send(id, "go");
    await chatApp.idle();
    assert.deepEqual(lines(db, id).map((m) => m.role), ["user", "assistant"]);
  });
});

test("a failed turn leaves a plain apology and never the error", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp } = setup(db, {
      runTurn: async () => {
        throw new Error("secret provider detail sk-123");
      },
    });
    await chatApp.send(id, "go");
    await chatApp.idle();
    const last = lines(db, id).at(-1);
    assert.deepEqual(last, { role: "assistant", agent: null, text: APOLOGY });
    assert.equal(chatApp.working().size, 0);
  });
});

test("stop is handled before the model and the model never sees it", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const seen = [];
    const { chatApp, turns } = setup(db, {
      applyStop: async (intent) => {
        seen.push(intent);
        return "Stopped 1 run. Nothing else will start.";
      },
    });
    const sent = await chatApp.send(id, "stop");
    assert.equal(sent.status, 202);
    await chatApp.idle();
    assert.deepEqual(seen, ["stop"]);
    assert.equal(turns.length, 0, "no model turn ran");
    assert.deepEqual(lines(db, id).map((m) => `${m.role}: ${m.text}`), ["user: stop", "assistant: Stopped 1 run. Nothing else will start."]);
  });
});

test("a question that only contains the word is an ordinary message", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp, turns } = setup(db, { applyStop: async () => "should not be used" });
    await chatApp.send(id, "should I stop at the shop?");
    await chatApp.idle();
    assert.equal(turns.length, 1);
  });
});

test("a continue with nothing stopped goes to the model like any other message", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp, turns } = setup(db, { applyStop: async () => null });
    await chatApp.send(id, "continue");
    await chatApp.idle();
    assert.equal(turns.length, 1);
  });
});

test("turns run one at a time, in order", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const log = [];
    const gates = [gate(), gate()];
    let n = 0;
    const { chatApp } = setup(db, {
      runTurn: async (text) => {
        const mine = n++;
        log.push(`start ${text}`);
        await gates[mine].promise;
        log.push(`end ${text}`);
        return { text: "ok", actions: [] };
      },
    });
    await chatApp.send(id, "one");
    await chatApp.send(id, "two");
    await tick();
    assert.deepEqual(log, ["start one"]);
    gates[0].open();
    await tick();
    assert.deepEqual(log, ["start one", "end one", "start two"]);
    gates[1].open();
    await chatApp.idle();
    assert.deepEqual(log, ["start one", "end one", "start two", "end two"]);
  });
});

test("stop also drops turns that were queued and had not started", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const log = [];
    const first = gate();
    const { chatApp } = setup(db, {
      applyStop: async () => "Stopped.",
      runTurn: async (text) => {
        log.push(`start ${text}`);
        await first.promise;
        return { text: "ok", actions: [] };
      },
    });
    await chatApp.send(id, "one");
    await chatApp.send(id, "two");
    await tick();
    await chatApp.send(id, "stop");
    first.open();
    await chatApp.idle();
    assert.deepEqual(log, ["start one"], "the queued turn never started");
    assert.equal(chatApp.working().size, 0);
  });
});

test("a message to #general runs the existing path with no thread and reports her reply", async () => {
  await withDb(async (db) => {
    const { chatApp, events, turns } = setup(db);
    const sent = await chatApp.send("general", "hello");
    assert.deepEqual({ status: sent.status, id: sent.messageId }, { status: 202, id: null });
    assert.deepEqual([...chatApp.working()], ["general"]);
    await chatApp.idle();
    assert.equal(turns[0].thread, null);
    const last = db.prepare("SELECT MAX(id) AS id FROM conversations").get().id;
    assert.deepEqual(events.at(-1), { type: "channel_message", ts: T, channelId: "general", id: last, role: "assistant" });
  });
});

test("stop in #general is saved to the shared conversation and answered without the model", async () => {
  await withDb(async (db) => {
    const { chatApp, turns } = setup(db, { applyStop: async () => "Nothing else is running." });
    await chatApp.send("general", "stop");
    await chatApp.idle();
    assert.equal(turns.length, 0);
    assert.deepEqual(
      db.prepare("SELECT role, text, transport FROM conversations ORDER BY id").all(),
      [
        { role: "user", text: "stop", transport: "web" },
        { role: "assistant", text: "Nothing else is running.", transport: "web" },
      ],
    );
  });
});

test("a failed #general turn leaves the apology in the shared conversation", async () => {
  await withDb(async (db) => {
    const { chatApp } = setup(db, {
      runTurn: async () => {
        throw new Error("boom");
      },
    });
    await chatApp.send("general", "hello");
    await chatApp.idle();
    assert.equal(db.prepare("SELECT text FROM conversations ORDER BY id DESC LIMIT 1").get().text, APOLOGY);
  });
});

test("bad sends are refused with a status and a code", async () => {
  await withDb(async (db) => {
    const { chatApp } = setup(db);
    assert.deepEqual(await chatApp.send("general", "   "), { ok: false, status: 400, code: "EMPTY", message: "There is nothing to send." });
    assert.equal((await chatApp.send("general", "x".repeat(9000))).code, "TOO_LONG");
    assert.equal((await chatApp.send("99", "hi")).status, 404);
    assert.equal((await chatApp.send("nonsense", "hi")).code, "NO_CHANNEL");
  });
});

test("#general's messages come from the shared conversation, whatever carried them", async () => {
  await withDb(async (db) => {
    const insert = db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, ?, ?)");
    insert.run("user", "from telegram", "telegram", T);
    insert.run("assistant", "reply on telegram", "telegram", T + 1);
    insert.run("system", "a system note", "web", T + 2);
    insert.run("user", "from whatsapp", "whatsapp", T + 3);
    insert.run("assistant", "reply on whatsapp", "whatsapp", T + 4);
    const reads = createAppReads(db);
    const all = reads.messages("general", { limit: 10 });
    assert.deepEqual(all.items.map((m) => m.text), ["from telegram", "reply on telegram", "from whatsapp", "reply on whatsapp"]);
    assert.deepEqual(Object.keys(all.items[0]).sort(), ["agent", "id", "role", "text", "ts"]);
    assert.equal(all.items[0].agent, null);
    const newest = reads.messages("general", { limit: 2 });
    assert.deepEqual(newest.items.map((m) => m.text), ["from whatsapp", "reply on whatsapp"]);
    assert.equal(newest.hasMore, true);
    assert.deepEqual(reads.messages("general", { afterId: newest.items[0].id }).items.map((m) => m.text), ["reply on whatsapp"]);
    assert.equal(reads.messages(99, {}), null, "an unknown channel has no messages");
  });
});

test("unread: the first look sets the marker so a fresh phone is not buried, then replies count until read", async () => {
  await withDb(async (db) => {
    const insert = db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, 'web', ?)");
    insert.run("assistant", "old one", T);
    const reads = createAppReads(db);
    assert.equal(reads.unread("general"), 0, "old history is not unread");
    insert.run("user", "mine", T + 1);
    insert.run("assistant", "new one", T + 2);
    insert.run("assistant", "newer one", T + 3);
    assert.equal(reads.unread("general"), 2);
    const top = db.prepare("SELECT MAX(id) AS id FROM conversations").get().id;
    assert.equal(reads.markRead("general", top), true);
    assert.equal(reads.unread("general"), 0);
    assert.equal(reads.markRead("general", 1), true);
    assert.equal(reads.unread("general"), 0, "the marker never moves back");
  });
});

test("unread and read for a topic channel use its own marker, and an unknown one is refused", async () => {
  await withDb(async (db) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    const reads = createAppReads(db);
    const last = store.addMessage(id, { role: "assistant", text: "hello" }, T);
    assert.equal(reads.unread(id), 1);
    assert.equal(reads.markRead(id, last), true);
    assert.equal(reads.unread(id), 0);
    assert.equal(reads.markRead(99, 1), false);
    assert.equal(reads.unread(99), 0);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test tests/appChat.test.js`
Expected: FAIL with `Cannot find module '.../lib/spectra/appChat.js'`.

- [ ] **Step 3: Write the pipeline**

Create `lib/spectra/appChat.js`:

```js
import { MAX_MESSAGE_CHARS, clipText, createChannelStore } from "./channels.js";
import { createAgentStore } from "./agentTeam.js";
import { ownerStopIntent } from "./stopIntent.js";

/**
 * The phone app's chat. Sending is acknowledged at once and the reply arrives as an event and a
 * saved row, so a sleeping phone loses nothing. A stop or continue word is handled before the
 * model, exactly as on Telegram and WhatsApp, and a stop also drops turns that were queued and
 * had not started. Turns run one at a time.
 */

export const GENERAL = "general";
export const APOLOGY = "I could not finish that one. Please try again in a moment.";
const GENERAL_READ_KEY = "app:general:read";

export function normaliseChannelId(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === GENERAL) return GENERAL;
  return /^[1-9]\d{0,9}$/.test(text) ? Number(text) : null;
}

const cap = (limit) => Math.min(Math.max(Number(limit) || 50, 1), 200);

/** The reading side needs no model and no runtime, so the API and Home use it directly. */
export function createAppReads(db) {
  const channels = createChannelStore(db);
  const readMark = () => {
    try {
      const row = db.prepare("SELECT value FROM state WHERE key = ?").get(GENERAL_READ_KEY);
      return row ? Number(JSON.parse(row.value)) : null;
    } catch {
      return null;
    }
  };
  const setReadMark = (id) => db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(GENERAL_READ_KEY, JSON.stringify(id));
  const newestConversation = () => db.prepare("SELECT MAX(id) AS id FROM conversations WHERE role IN ('user', 'assistant')").get().id || 0;

  return {
    exists: (id) => id === GENERAL || Boolean(channels.get(id)),

    messages(id, { beforeId = null, afterId = null, limit = 50 } = {}) {
      if (id !== GENERAL) return channels.get(id) ? channels.messages(id, { beforeId, afterId, limit }) : null;
      const size = cap(limit);
      const rows =
        afterId !== null && afterId !== undefined
          ? db
              .prepare("SELECT id, role, text, ts FROM conversations WHERE role IN ('user', 'assistant') AND id > ? ORDER BY id ASC LIMIT ?")
              .all(Number(afterId), size)
          : db
              .prepare("SELECT id, role, text, ts FROM conversations WHERE role IN ('user', 'assistant') AND id < ? ORDER BY id DESC LIMIT ?")
              .all(beforeId === null || beforeId === undefined ? Number.MAX_SAFE_INTEGER : Number(beforeId), size)
              .reverse();
      return { items: rows.map((row) => ({ id: row.id, role: row.role, agent: null, text: row.text, ts: row.ts })), hasMore: rows.length === size };
    },

    unread(id) {
      if (id !== GENERAL) return channels.get(id) ? channels.unread(id) : 0;
      const mark = readMark();
      if (mark === null) {
        // The first look: everything said so far counts as seen, so a new phone is not buried.
        setReadMark(newestConversation());
        return 0;
      }
      return db.prepare("SELECT COUNT(*) n FROM conversations WHERE role = 'assistant' AND id > ?").get(mark).n;
    },

    markRead(id, through) {
      if (id === GENERAL) {
        setReadMark(Math.max(readMark() ?? 0, Number(through) || 0));
        return true;
      }
      if (!channels.get(id)) return false;
      channels.markRead(id, through);
      return true;
    },
  };
}

export function createAppChat({ db, runTurn, applyStop, emit = () => {}, now = Date.now }) {
  const reads = createAppReads(db);
  const channels = createChannelStore(db);
  const agents = createAgentStore(db);
  const busy = new Map();
  let queue = Promise.resolve();
  let epoch = 0;

  const begin = (key) => busy.set(key, (busy.get(key) || 0) + 1);
  const end = (key) => (busy.get(key) > 1 ? busy.set(key, busy.get(key) - 1) : busy.delete(key));
  const say = (key, event) => emit({ type: "channel_message", ts: Number(now()), channelId: String(key), ...event });
  const saveGeneral = (role, text) =>
    Number(db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, 'web', ?)").run(role, text, Number(now())).lastInsertRowid);
  const newestConversation = () => db.prepare("SELECT MAX(id) AS id FROM conversations").get().id;

  async function runGeneral(text) {
    try {
      await runTurn(text, null);
      say(GENERAL, { id: newestConversation(), role: "assistant" });
    } catch {
      say(GENERAL, { id: saveGeneral("assistant", APOLOGY), role: "assistant" });
    } finally {
      end(GENERAL);
    }
  }

  async function runTopic(channel, text) {
    const key = String(channel.id);
    try {
      const teammate = channel.agent ? agents.get(channel.agent) : null;
      const thread = { id: channel.id, name: channel.name, agent: teammate ? { name: teammate.name, role: teammate.role } : null };
      const reply = await runTurn(text, thread);
      if (teammate) {
        for (const action of reply?.actions || []) {
          if (action.name !== "delegate_tasks") continue;
          for (const report of action.result?.reports || []) {
            const body = String(report?.text || "").trim();
            if (!body) continue;
            const id = channels.addMessage(channel.id, { role: "agent", agent: teammate.name, text: report.title ? `${report.title}: ${body}` : body }, now());
            if (id) say(key, { id, role: "agent", agent: teammate.name });
          }
        }
      }
      const id = channels.addMessage(channel.id, { role: "assistant", text: reply?.text || APOLOGY }, now());
      say(key, { id, role: "assistant" });
    } catch {
      say(key, { id: channels.addMessage(channel.id, { role: "assistant", text: APOLOGY }, now()), role: "assistant" });
    } finally {
      end(key);
    }
  }

  return {
    working: () => new Set(busy.keys()),
    idle: () => queue,
    messages: reads.messages,
    unread: reads.unread,
    markRead: reads.markRead,

    async send(rawChannelId, rawText) {
      const text = clipText(rawText);
      if (!text) return { ok: false, status: 400, code: "EMPTY", message: "There is nothing to send." };
      if (String(rawText).trim().length > MAX_MESSAGE_CHARS)
        return { ok: false, status: 400, code: "TOO_LONG", message: `Keep a message under ${MAX_MESSAGE_CHARS} characters.` };
      const id = normaliseChannelId(rawChannelId);
      if (id === null || !reads.exists(id)) return { ok: false, status: 404, code: "NO_CHANNEL", message: "That channel does not exist." };
      const general = id === GENERAL;
      const key = String(id);

      // Stop and continue come before the model: a model turn would be a request she could
      // refuse, and would not run at all if every provider were down.
      const intent = ownerStopIntent(text);
      if (intent) {
        const answer = await applyStop(intent);
        if (answer) {
          if (intent === "stop") epoch += 1;
          const mine = general ? saveGeneral("user", text) : channels.addMessage(id, { role: "user", text }, now());
          const reply = general ? saveGeneral("assistant", answer) : channels.addMessage(id, { role: "assistant", text: answer }, now());
          say(key, { id: mine, role: "user" });
          say(key, { id: reply, role: "assistant" });
          return { ok: true, status: 202, messageId: mine };
        }
      }

      const generation = epoch;
      if (general) {
        begin(key);
        queue = queue.then(() => (generation === epoch ? runGeneral(text) : end(key))).catch(() => {});
        return { ok: true, status: 202, messageId: null };
      }
      const channel = channels.get(id);
      const messageId = channels.addMessage(id, { role: "user", text }, now());
      say(key, { id: messageId, role: "user" });
      begin(key);
      queue = queue.then(() => (generation === epoch ? runTopic(channel, text) : end(key))).catch(() => {});
      return { ok: true, status: 202, messageId };
    },
  };
}
```

- [ ] **Step 4: Run the test and the linter**

Run: `node --test tests/appChat.test.js && npx eslint lib/spectra/appChat.js tests/appChat.test.js`
Expected: 17 tests PASS, eslint silent.

- [ ] **Step 5: Wire it into the runtime**

Create `edit-index-appchat.cjs` (a scratch script; do not commit it) and run it with `node edit-index-appchat.cjs` from the repository root:

```js
const fs = require("fs");
const file = "lib/spectra/index.js";
let s = fs.readFileSync(file, "utf8");
const n = s.includes("\r\n") ? "\r\n" : "\n";
const swap = (a, b) => {
  const A = a.replace(/\n/g, n);
  const B = b.replace(/\n/g, n);
  if (s.split(A).length !== 2) throw new Error("anchor missing or not unique: " + a.slice(0, 70));
  s = s.replace(A, () => B);
};

swap('import { applyOwnerStop } from "./ownerStop.js";', 'import { applyOwnerStop } from "./ownerStop.js";\nimport { createAppChat } from "./appChat.js";');

// chatText takes an optional thread (a topic channel) and stays quiet about it on the shared feeds.
swap(
  '  async function chatText(text, transport = "web", group = null, quoting = false, taggedMine = false, groupJid = null) {',
  '  async function chatText(text, transport = "web", group = null, quoting = false, taggedMine = false, groupJid = null, thread = null) {',
);
swap(
  '    runtimeEvents.emit("event", { type: "message", ts: timestamp, transport, role: "user", text });',
  '    if (!thread) runtimeEvents.emit("event", { type: "message", ts: timestamp, transport, role: "user", text });',
);
swap(
  "      ownerGroup: groupJid ? { chatJid: groupJid, groupName: group } : null,",
  "      ownerGroup: groupJid ? { chatJid: groupJid, groupName: group } : null,\n      thread,",
);
swap("    if (tts && wantsVoice) {", "    if (tts && wantsVoice && !thread) {");
swap(
  '    runtimeEvents.emit("event", { type: "message", ts: Date.now(), transport, role: "assistant", text: response.text });',
  '    if (!thread) runtimeEvents.emit("event", { type: "message", ts: Date.now(), transport, role: "assistant", text: response.text });',
);

// The pipeline, built where both chatText and handleOwnerStop are in reach.
swap(
  "  let scheduler;\n  let taskRunner;\n  const runtime = {",
  `  const appChat = createAppChat({
    db,
    runTurn: (text, thread) => chatText(text, "web", null, false, false, null, thread),
    applyStop: (intent) => handleOwnerStop(intent, { origin: "web", destination: "app", groupName: null }),
    emit: (event) => runtimeEvents.emit("event", event),
  });

  let scheduler;
  let taskRunner;
  const runtime = {`,
);
swap("    chatText,\n    runCommand:", "    chatText,\n    appChat,\n    runCommand:");

fs.writeFileSync(file, s);
console.log("index.js edited");
```

- [ ] **Step 6: Run everything that loads the runtime, and lint**

Run: `node --test $(grep -l "spectra/index.js" tests/*.js) tests/appChat.test.js tests/channelBrain.test.js tests/brain.test.js && npx eslint lib/spectra/index.js lib/spectra/appChat.js`
Expected: PASS, eslint silent. If `swap` throws "anchor missing or not unique", read the named line in `index.js`, correct the quoted text, and run again.

- [ ] **Step 7: Commit**

```bash
rm edit-index-appchat.cjs
git add lib/spectra/appChat.js lib/spectra/index.js tests/appChat.test.js
git commit -m "feat(app-chat): accept a message at once, answer stop before the model, run turns in order" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 4: The routes, and Home lists the stored channels

**Files:**
- Modify: `lib/spectra/api/server.js`, `lib/spectra/api/appHome.js`, `tests/appHome.test.js`, `tests/fixtures/appHomeSample.js`
- Modify: `android/app/src/test/resources/home-sample.json` (regenerated), `android/app/src/test/java/ng/spectra/app/data/SpectraApiTest.kt` (the two assertions that name channels)
- Test: `tests/appChannelsApi.test.js`

**Interfaces:**
- Consumes: Tasks 1 and 3.
- Produces: routes `POST /api/app/channels`, `DELETE /api/app/channels/:id`, `GET /api/app/channels/:id/messages`, `POST /api/app/channels/:id/messages`, `POST /api/app/channels/:id/read` as in the spec. `buildHome(db, { now, timezone, env, working })` gains `working: Set<string>` and now returns `channels` of `{ id: "general" | "<number>", name, agent: null | { name, look }, preview, badge: null | { kind: "needs" | "count", text }, state }`. A teammate without a channel no longer has one.

- [ ] **Step 1: Write the failing API test**

Create `tests/appChannelsApi.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAgentStore } from "../lib/spectra/agentTeam.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { createPairingCode } from "../lib/spectra/devices.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { hashPassphrase } from "../lib/spectra/api/auth.js";

const T = Date.UTC(2026, 11, 2, 9, 0);

async function withApi(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-channels-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const appChat = {
    send: async (id, text) => {
      sent.push({ id, text });
      if (text === "nope") return { ok: false, status: 404, code: "NO_CHANNEL", message: "That channel does not exist." };
      return { ok: true, status: 202, messageId: 7 };
    },
    working: () => new Set(),
  };
  const api = createSpectraApi({
    db,
    runtime: { events: new EventEmitter(), appChat },
    env: { SPECTRA_WEB_PASSPHRASE_HASH: await hashPassphrase("correct horse battery staple"), SPECTRA_WEB_ORIGIN: "http://localhost:5173" },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  const paired = await (
    await fetch(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: createPairingCode(db).code, name: "Pixel" }) })
  ).json();
  const auth = { authorization: `Bearer ${paired.token}`, "content-type": "application/json" };
  const call = (method, url, body) => fetch(`${base}${url}`, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    await run({ base, db, call, sent });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("every channel route needs a paired phone", async () => {
  await withApi(async ({ base }) => {
    for (const [method, url] of [["POST", "/api/app/channels"], ["GET", "/api/app/channels/general/messages"], ["POST", "/api/app/channels/general/messages"], ["POST", "/api/app/channels/general/read"], ["DELETE", "/api/app/channels/1"]]) {
      assert.equal((await fetch(`${base}${url}`, { method })).status, 401, `${method} ${url}`);
    }
  });
});

test("a channel is created, shows on Home, and can be archived", async () => {
  await withApi(async ({ call, db }) => {
    createAgentStore(db).create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T);
    const made = await call("POST", "/api/app/channels", { name: "Jobs", agent: "scout" });
    assert.equal(made.status, 201);
    const channel = await made.json();
    assert.deepEqual({ name: channel.name, agent: channel.agent }, { name: "jobs", agent: "scout" });

    const home = await (await call("GET", "/api/app/home")).json();
    assert.deepEqual(home.channels.map((c) => c.id), ["general", String(channel.id)]);
    assert.equal(home.channels[1].name, "#jobs");
    assert.equal(home.channels[1].agent.name, "scout");

    assert.equal((await (await call("DELETE", `/api/app/channels/${channel.id}`)).json()).removed, true);
    assert.deepEqual((await (await call("GET", "/api/app/home")).json()).channels.map((c) => c.id), ["general"]);
  });
});

test("a bad create says why, with a code", async () => {
  await withApi(async ({ call }) => {
    const bad = await call("POST", "/api/app/channels", { name: "9 lives" });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, "BAD_NAME");
    assert.equal((await (await call("POST", "/api/app/channels", { name: "general" })).json()).error.code, "RESERVED");
    assert.equal((await (await call("POST", "/api/app/channels", { name: "jobs", agent: "nobody" })).json()).error.code, "NO_SUCH_AGENT");
    assert.equal((await call("POST", "/api/app/channels", { name: "jobs", surprise: 1 })).status, 400, "unknown fields are refused");
  });
});

test("messages are read for #general and for a topic channel, with paging", async () => {
  await withApi(async ({ call, db }) => {
    const insert = db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, ?, ?)");
    insert.run("user", "g1", "telegram", T);
    insert.run("assistant", "g2", "telegram", T + 1);
    insert.run("user", "g3", "web", T + 2);
    const general = await (await call("GET", "/api/app/channels/general/messages?limit=2")).json();
    assert.deepEqual(general.items.map((m) => m.text), ["g2", "g3"]);
    assert.equal(general.hasMore, true);

    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    const ids = [1, 2, 3].map((i) => store.addMessage(id, { role: i === 2 ? "assistant" : "user", text: `t${i}` }, T + i));
    assert.deepEqual((await (await call("GET", `/api/app/channels/${id}/messages`)).json()).items.map((m) => m.text), ["t1", "t2", "t3"]);
    assert.deepEqual((await (await call("GET", `/api/app/channels/${id}/messages?afterId=${ids[0]}`)).json()).items.map((m) => m.text), ["t2", "t3"]);
    assert.deepEqual((await (await call("GET", `/api/app/channels/${id}/messages?beforeId=${ids[2]}&limit=1`)).json()).items.map((m) => m.text), ["t2"]);
  });
});

test("an unknown channel, a bad id and a bad query are refused", async () => {
  await withApi(async ({ call }) => {
    assert.equal((await call("GET", "/api/app/channels/99/messages")).status, 404);
    assert.equal((await call("GET", "/api/app/channels/abc/messages")).status, 404);
    assert.equal((await call("GET", "/api/app/channels/general/messages?limit=0")).status, 400);
    assert.equal((await call("GET", "/api/app/channels/general/messages?beforeId=x")).status, 400);
    assert.equal((await call("POST", "/api/app/channels/99/read", { through: 1 })).status, 404);
    assert.equal((await call("DELETE", "/api/app/channels/abc")).status, 400);
  });
});

test("sending hands the text to the pipeline and answers 202 at once", async () => {
  await withApi(async ({ call, sent }) => {
    const response = await call("POST", "/api/app/channels/general/messages", { text: "hello" });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { accepted: true, messageId: 7 });
    assert.deepEqual(sent, [{ id: "general", text: "hello" }]);
  });
});

test("a pipeline refusal comes back with its status and code", async () => {
  await withApi(async ({ call }) => {
    const refused = await call("POST", "/api/app/channels/general/messages", { text: "nope" });
    assert.equal(refused.status, 404);
    assert.equal((await refused.json()).error.code, "NO_CHANNEL");
    assert.equal((await call("POST", "/api/app/channels/abc/messages", { text: "hi" })).status, 404);
    assert.equal((await call("POST", "/api/app/channels/general/messages", {})).status, 400);
  });
});

test("reading a channel clears its unread badge on Home", async () => {
  await withApi(async ({ call, db }) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    const last = store.addMessage(id, { role: "assistant", text: "Found four." }, T);
    const before = await (await call("GET", "/api/app/home")).json();
    assert.deepEqual(before.channels[1].badge, { kind: "count", text: "1" });
    assert.equal((await call("POST", `/api/app/channels/${id}/read`, { through: last })).status, 200);
    assert.equal((await (await call("GET", "/api/app/home")).json()).channels[1].badge, null);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test tests/appChannelsApi.test.js`
Expected: FAIL (the routes are not there, so the calls return 404).

- [ ] **Step 3: Home lists stored channels**

In `lib/spectra/api/appHome.js`, replace the two imports and the section that builds the teammate channels. Create `edit-apphome.cjs` (scratch; do not commit) and run `node edit-apphome.cjs`:

```js
const fs = require("fs");
const file = "lib/spectra/api/appHome.js";
let s = fs.readFileSync(file, "utf8");
const n = s.includes("\r\n") ? "\r\n" : "\n";
const swap = (a, b) => {
  const A = a.replace(/\n/g, n);
  const B = b.replace(/\n/g, n);
  if (s.split(A).length !== 2) throw new Error("anchor missing or not unique: " + a.slice(0, 70));
  s = s.replace(A, () => B);
};

swap(
  'import { createAgentStore } from "../agentTeam.js";',
  'import { createAppReads } from "../appChat.js";\nimport { createChannelStore } from "../channels.js";',
);
swap(
  "export function buildHome(db, { now = Date.now(), timezone = \"Africa/Lagos\", env = process.env } = {}) {",
  "export function buildHome(db, { now = Date.now(), timezone = \"Africa/Lagos\", env = process.env, working = new Set() } = {}) {",
);

// The general channel: unread replies show as a count when nothing needs him; a turn in flight shows as working.
swap(
  `      badge: needsYou > 0 ? { kind: "needs", text: "Needs you" } : null,
      state: needsYou > 0 ? "needs" : running > 0 ? "working" : "idle",
    },
  ];`,
  `      badge: needsYou > 0 ? { kind: "needs", text: "Needs you" } : generalUnread > 0 ? { kind: "count", text: String(generalUnread) } : null,
      state: needsYou > 0 ? "needs" : running > 0 || working.has("general") ? "working" : "idle",
    },
  ];`,
);
swap(
  "  const channels = [\n    {\n      id: \"general\",",
  "  const reads = createAppReads(db);\n  const generalUnread = reads.unread(\"general\");\n  const channels = [\n    {\n      id: \"general\",",
);

// The stored channels replace the derived per-teammate ones.
const start = s.indexOf("  let latestNote = null;");
const end = s.indexOf("  return { generatedAt: ts,");
if (start < 0 || end < 0) throw new Error("the teammate loop was not found");
s =
  s.slice(0, start) +
  [
    "  const store = createChannelStore(db);",
    "  for (const channel of store.list()) {",
    "    const last = store.lastMessage(channel.id);",
    "    const unread = reads.unread(channel.id);",
    "    const key = String(channel.id);",
    "    channels.push({",
    "      id: key,",
    "      name: `#${channel.name}`,",
    "      agent: channel.agent ? { name: channel.agent, look: defaultLook(channel.agent) } : null,",
    "      preview: clip(last?.text || (channel.agent ? `${channel.agent} is on this one.` : \"Nothing here yet.\")),",
    "      badge: unread > 0 ? { kind: \"count\", text: String(unread) } : null,",
    "      state: working.has(key) ? \"working\" : last?.role === \"agent\" && ts - last.ts < DAY_MS ? \"done\" : \"idle\",",
    "    });",
    "  }",
    "",
    "",
  ].join(n) +
  s.slice(end);

fs.writeFileSync(file, s);
console.log("appHome.js edited");
```

- [ ] **Step 4: Update the Home tests for stored channels**

In `tests/appHome.test.js`, replace the test named `each teammate gets a channel with a stable look, a preview and a state` with the version below, and add the imports it needs (`createChannelStore` from `../lib/spectra/channels.js`; keep the existing `createAgentStore` import):

```js
test("stored channels are listed with their teammate's look, a preview, unread and a working state", async () => {
  await withDb((db) => {
    const agents = createAgentStore(db);
    agents.create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T - 48 * HOUR);
    agents.create({ name: "tick", role: "Keeps the calendar tidy and warns about clashes.", tools: ["calendar"] }, T - 48 * HOUR);
    const store = createChannelStore(db);
    const jobs = store.create({ name: "jobs", agent: "scout" }, T - 24 * HOUR).id;
    const errands = store.create({ name: "errands" }, T - 24 * HOUR).id;
    store.addMessage(jobs, { role: "user", text: "Find roles." }, T - 2 * HOUR);
    store.addMessage(jobs, { role: "agent", agent: "scout", text: `Found four new listings near Yaba that match the brief. ${"y".repeat(80)}` }, T - HOUR);
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF, working: new Set([String(errands)]) });
    assert.deepEqual(home.channels.map((c) => c.id), ["general", String(jobs), String(errands)], "a teammate with no channel gets none");
    const [, jobsRow, errandsRow] = home.channels;
    assert.equal(jobsRow.name, "#jobs");
    assert.deepEqual(jobsRow.agent, { name: "scout", look: defaultLook("scout") });
    assert.ok(jobsRow.preview.length <= 80 && jobsRow.preview.endsWith("…"));
    assert.deepEqual(jobsRow.badge, { kind: "count", text: "1" }, "the teammate's report is unread");
    assert.equal(jobsRow.state, "done", "a report from the last day reads as done");
    assert.equal(errandsRow.agent, null);
    assert.equal(errandsRow.preview, "Nothing here yet.");
    assert.equal(errandsRow.state, "working", "a turn in flight shows as working");
    assert.equal(errandsRow.badge, null);
  });
});

test("unread replies in #general show as a count when nothing needs him", async () => {
  await withDb((db) => {
    buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF }); // the first look sets the marker
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'one', 'telegram', ?)").run(T);
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'two', 'telegram', ?)").run(T + 1);
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.deepEqual(home.channels[0].badge, { kind: "count", text: "2" });
  });
});
```

Add `import { createChannelStore } from "../lib/spectra/channels.js";` beside the other imports.

- [ ] **Step 5: Add the routes**

Create `edit-server-channels.cjs` (a scratch script; do not commit it) and run `node edit-server-channels.cjs` from the repository root:

```js
const fs = require("fs");
const file = "lib/spectra/api/server.js";
let s = fs.readFileSync(file, "utf8");
const n = s.includes("\r\n") ? "\r\n" : "\n";
const swap = (a, b) => {
  const A = a.replace(/\n/g, n);
  const B = b.replace(/\n/g, n);
  if (s.split(A).length !== 2) throw new Error("anchor missing or not unique: " + a.slice(0, 70));
  s = s.replace(A, () => B);
};

swap(
  'import { buildHome } from "./appHome.js";',
  'import { buildHome } from "./appHome.js";\nimport { createAppReads, normaliseChannelId } from "../appChat.js";\nimport { createChannelStore } from "../channels.js";',
);

swap(
  `  // The phone's Home screen: counts, her mood, and a channel per conversation.
  app.get("/api/app/home", (req, res) =>
    res.json(buildHome(db, { now: Number(now()), timezone: env.TIMEZONE || "Africa/Lagos", env })),
  );`,
  `  // The phone's Home screen: counts, her mood, and her channels.
  app.get("/api/app/home", (req, res) =>
    res.json(
      buildHome(db, {
        now: Number(now()),
        timezone: env.TIMEZONE || "Africa/Lagos",
        env,
        working: activeRuntime?.appChat?.working?.() ?? new Set(),
      }),
    ),
  );

  // ----- Channels and chat for the phone app -----
  const appReads = createAppReads(db);
  const channelStore = createChannelStore(db);
  const createChannelSchema = z.object({ name: z.string().max(60), agent: z.string().max(40).nullish() }).strict();
  const sendSchema = z.object({ text: z.string() }).strict();
  const readSchema = z.object({ through: z.number().int().min(0) }).strict();
  const noChannel = (res) => sendError(res, 404, "NO_CHANNEL", "That channel does not exist.");

  app.post("/api/app/channels", requireCsrf, (req, res) => {
    const body = validateBody(createChannelSchema, req, res);
    if (!body) return;
    const made = channelStore.create({ name: body.name, agent: body.agent || null }, Number(now()));
    if (!made.ok) return sendError(res, 400, made.code, made.message);
    emit("channel", { action: "created", id: made.id });
    return res.status(201).json({ id: made.id, name: made.name, agent: made.agent });
  });

  app.delete("/api/app/channels/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not a channel number.");
    const removed = channelStore.archive(id, Number(now()));
    if (removed) emit("channel", { action: "archived", id });
    return res.json({ ok: true, removed });
  });

  app.get("/api/app/channels/:id/messages", (req, res) => {
    const id = normaliseChannelId(req.params.id);
    if (id === null) return noChannel(res);
    const limit = parseLimit(req.query.limit, 50, 200);
    if (!limit) return sendError(res, 400, "INVALID_QUERY", "limit must be a positive integer.");
    const beforeId = req.query.beforeId === undefined ? null : parseId(req.query.beforeId);
    const afterId = req.query.afterId === undefined ? null : parseId(req.query.afterId);
    if ((req.query.beforeId !== undefined && !beforeId) || (req.query.afterId !== undefined && !afterId))
      return sendError(res, 400, "INVALID_QUERY", "beforeId and afterId must be positive integers.");
    const page = appReads.messages(id, { beforeId, afterId, limit });
    return page ? res.json(page) : noChannel(res);
  });

  app.post("/api/app/channels/:id/messages", requireCsrf, async (req, res) => {
    const body = validateBody(sendSchema, req, res);
    if (!body) return;
    const id = normaliseChannelId(req.params.id);
    if (id === null) return noChannel(res);
    const pipeline = activeRuntime?.appChat;
    if (typeof pipeline?.send !== "function") return sendError(res, 503, "CHAT_UNAVAILABLE", "Chat is not available right now.");
    const result = await pipeline.send(id, body.text);
    if (!result.ok) return sendError(res, result.status || 400, result.code, result.message);
    return res.status(202).json({ accepted: true, messageId: result.messageId ?? null });
  });

  app.post("/api/app/channels/:id/read", requireCsrf, (req, res) => {
    const body = validateBody(readSchema, req, res);
    if (!body) return;
    const id = normaliseChannelId(req.params.id);
    if (id === null || !appReads.markRead(id, body.through)) return noChannel(res);
    return res.json({ ok: true });
  });`,
);

fs.writeFileSync(file, s);
console.log("server.js edited");
```

`z`, `validateBody`, `parseId`, `parseLimit`, `sendError`, `emit` and `requireCsrf` are already in scope in `server.js`.

- [ ] **Step 6: Regenerate the Android fixture and update the contract**

The Home response changed, so the phone app's fixture and the generator that produces it change with it. In `tests/fixtures/appHomeSample.js`, replace the `store.create`/`store.remember` lines (the `createAgentStore` block) with a stored channel, and import `createChannelStore` from `../../lib/spectra/channels.js`:

```js
    const agents = createAgentStore(db);
    agents.create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T - 48 * HOUR);
    const channels = createChannelStore(db);
    const jobs = channels.create({ name: "jobs", agent: "scout" }, T - 24 * HOUR).id;
    channels.addMessage(jobs, { role: "user", text: "Find roles near Yaba." }, T - 2 * HOUR);
    channels.addMessage(jobs, { role: "agent", agent: "scout", text: "Found four new listings near Yaba." }, T - HOUR);
```

Then regenerate the fixture and update the two Kotlin assertions that name the second channel:

```bash
node scripts/print-app-home-sample.mjs > android/app/src/test/resources/home-sample.json
```

In `android/app/src/test/java/ng/spectra/app/data/SpectraApiTest.kt`, in `homeIsReadWithTheBearerTokenAndParsed`, replace `assertEquals(listOf("general", "agent:scout"), home.channels.map { it.id })` with `assertEquals(listOf("general", "1"), home.channels.map { it.id })`, and add `assertEquals("count", home.channels[1].badge?.kind)` after the line that asserts `"done"` for `home.channels[1].state`.

- [ ] **Step 7: Run the tests and lint**

Run: `node --test tests/appChannelsApi.test.js tests/appHome.test.js tests/appHomeContract.test.js tests/devices.test.js tests/appChat.test.js tests/channels.test.js && npx eslint lib/spectra/api lib/spectra/appChat.js tests/appChannelsApi.test.js tests/appHome.test.js tests/fixtures/appHomeSample.js`
Expected: all PASS, eslint silent. Then run the Android data tests to confirm the regenerated fixture still parses: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.SpectraApiTest"`. Expected: PASS.

- [ ] **Step 8: Commit**

```bash
rm edit-apphome.cjs edit-server-channels.cjs
git add lib/spectra/api tests android/app/src/test
git commit -m "feat(app-api): channel routes, and Home lists the stored channels with unread counts" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 5: The app learns the channel routes

Paths are under `android/app/src/main/java/ng/spectra/app/` (main) or `android/app/src/test/java/ng/spectra/app/` (test).

**Files:**
- Modify: `data/Models.kt`, `data/SpectraApi.kt`, `data/FakeGateway.kt` (test)
- Test: `data/ChannelApiTest.kt`

**Interfaces:**
- Consumes: the Task 4 routes and the existing `GET /api/agents` (items with `name`, `role`, extra fields ignored).
- Produces:
  - Models: `MessageDto(id: Long, role: String, agent: String? = null, text: String, ts: Long)`, `MessagesResponse(items, hasMore = false)`, `SendRequest(text)`, `SendResponse(accepted = true, messageId: Long? = null)`, `CreateChannelRequest(name, agent: String? = null)`, `ChannelCreated(id: Long, name: String, agent: String? = null)`, `ReadRequest(through: Long)`, `AgentsResponse(items)`, `AgentDto(name, role = "")`.
  - On `SpectraGateway`: `suspend fun messages(session, channelId: String, beforeId: Long? = null, afterId: Long? = null, limit: Int = 50): ApiResult<MessagesResponse>`, `suspend fun send(session, channelId: String, text: String): ApiResult<SendResponse>`, `suspend fun createChannel(session, name: String, agent: String?): ApiResult<ChannelCreated>`, `suspend fun markRead(session, channelId: String, through: Long): ApiResult<Unit>`, `suspend fun teammates(session): ApiResult<List<AgentDto>>`. A server refusal arrives as `ApiResult.Failed(FailureKind.Rejected, message, code)`.
  - `FakeGateway` (tests) gains `pages`, `messagesCalls`, `messagesFailure`, `sent`, `sendResult`, `onSend`, `reads`, `createResult`, `created`, `teammatesResult`.

- [ ] **Step 1: Write the failing test**

Create `data/ChannelApiTest.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ChannelApiTest {
    private lateinit var server: MockWebServer
    private lateinit var base: String
    private val api = SpectraApi(OkHttpClient())
    private val token = "spd_" + "a".repeat(64)

    @Before
    fun start() {
        server = MockWebServer().also { it.start() }
        base = server.url("/").toString().trimEnd('/')
    }

    @After
    fun stop() {
        runCatching { server.shutdown() }
    }

    private fun session() = Session(base, token, "Test phone")
    private fun json(body: String, code: Int = 200) =
        MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json").setBody(body)

    @Test
    fun messagesAskForTheNewestPageAndParseAuthors() = runBlocking {
        server.enqueue(json("""{"items":[{"id":11,"role":"user","agent":null,"text":"hi","ts":1},{"id":12,"role":"agent","agent":"scout","text":"Found four.","ts":2}],"hasMore":false}"""))
        val page = (api.messages(session(), "7", limit = 20) as ApiResult.Ok).value
        val request = server.takeRequest()
        assertEquals("/api/app/channels/7/messages?limit=20", request.path)
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertEquals(listOf(11L, 12L), page.items.map { it.id })
        assertNull(page.items[0].agent)
        assertEquals("scout", page.items[1].agent)
    }

    @Test
    fun messagesCanAskForWhatIsNewOrWhatIsOlder() = runBlocking {
        repeat(2) { server.enqueue(json("""{"items":[],"hasMore":false}""")) }
        api.messages(session(), "general", afterId = 5, limit = 50)
        api.messages(session(), "general", beforeId = 9, limit = 10)
        assertEquals("/api/app/channels/general/messages?limit=50&afterId=5", server.takeRequest().path)
        assertEquals("/api/app/channels/general/messages?limit=10&beforeId=9", server.takeRequest().path)
    }

    @Test
    fun sendPostsTheTextAndReadsTheAcknowledgement() = runBlocking {
        server.enqueue(json("""{"accepted":true,"messageId":7}""", 202))
        val ack = (api.send(session(), "general", "hello there") as ApiResult.Ok).value
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/app/channels/general/messages", request.path)
        assertEquals("""{"text":"hello there"}""", request.body.readUtf8())
        assertEquals(7L, ack.messageId)
    }

    @Test
    fun aRefusedSendCarriesTheServersCode() = runBlocking {
        server.enqueue(json("""{"error":{"code":"NO_CHANNEL","message":"That channel does not exist."}}""", 404))
        val failed = api.send(session(), "99", "hi") as ApiResult.Failed
        assertEquals(FailureKind.Rejected, failed.kind)
        assertEquals("NO_CHANNEL", failed.code)
    }

    @Test
    fun createChannelSendsTheNameAndTheTeammate() = runBlocking {
        server.enqueue(json("""{"id":1,"name":"jobs","agent":"scout"}""", 201))
        val made = (api.createChannel(session(), "jobs", "scout") as ApiResult.Ok).value
        val request = server.takeRequest()
        assertEquals("/api/app/channels", request.path)
        assertEquals("""{"name":"jobs","agent":"scout"}""", request.body.readUtf8())
        assertEquals(ChannelCreated(1, "jobs", "scout"), made)
    }

    @Test
    fun createChannelWithoutATeammateLeavesItOut() = runBlocking {
        server.enqueue(json("""{"id":2,"name":"errands","agent":null}""", 201))
        api.createChannel(session(), "errands", null)
        assertEquals("""{"name":"errands"}""", server.takeRequest().body.readUtf8())
    }

    @Test
    fun aTakenNameComesBackAsARejectionWithItsCode() = runBlocking {
        server.enqueue(json("""{"error":{"code":"NAME_TAKEN","message":"#jobs already exists."}}""", 400))
        val failed = api.createChannel(session(), "jobs", null) as ApiResult.Failed
        assertEquals("NAME_TAKEN", failed.code)
        assertEquals("#jobs already exists.", failed.message)
    }

    @Test
    fun markReadPostsTheMarker() = runBlocking {
        server.enqueue(json("""{"ok":true}"""))
        assertTrue(api.markRead(session(), "7", 12) is ApiResult.Ok)
        val request = server.takeRequest()
        assertEquals("/api/app/channels/7/read", request.path)
        assertEquals("""{"through":12}""", request.body.readUtf8())
    }

    @Test
    fun teammatesAreReadFromTheAgentsListIgnoringExtraFields() = runBlocking {
        server.enqueue(json("""{"items":[{"name":"scout","role":"Finds things on the web.","tools":["web"],"createdAt":5}]}"""))
        val list = (api.teammates(session()) as ApiResult.Ok).value
        assertEquals("/api/agents", server.takeRequest().path)
        assertEquals(listOf(AgentDto("scout", "Finds things on the web.")), list)
    }

    @Test
    fun aRevokedTokenIsUnauthorizedOnEveryCall() = runBlocking {
        repeat(5) { server.enqueue(json("""{"error":{"code":"UNAUTHORIZED","message":"no"}}""", 401)) }
        val results = listOf(
            api.messages(session(), "general"), api.send(session(), "general", "x"), api.createChannel(session(), "jobs", null),
            api.markRead(session(), "general", 1), api.teammates(session()),
        )
        for (result in results) assertEquals(FailureKind.Unauthorized, (result as ApiResult.Failed).kind)
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.ChannelApiTest"`
Expected: FAIL to compile, `Unresolved reference: messages`.

- [ ] **Step 3: Add the models**

Append to `data/Models.kt`:

```kotlin

@Serializable
data class MessageDto(val id: Long, val role: String, val agent: String? = null, val text: String, val ts: Long)

@Serializable
data class MessagesResponse(val items: List<MessageDto>, val hasMore: Boolean = false)

@Serializable
data class SendRequest(val text: String)

@Serializable
data class SendResponse(val accepted: Boolean = true, val messageId: Long? = null)

@Serializable
data class CreateChannelRequest(val name: String, val agent: String? = null)

@Serializable
data class ChannelCreated(val id: Long, val name: String, val agent: String? = null)

@Serializable
data class ReadRequest(val through: Long)

@Serializable
data class AgentDto(val name: String, val role: String = "")

@Serializable
data class AgentsResponse(val items: List<AgentDto> = emptyList())
```

- [ ] **Step 4: Extend the gateway and the client**

Create `edit-api.cjs` (scratch; do not commit) and run `node edit-api.cjs` from the repository root:

```js
const fs = require("fs");
const file = "android/app/src/main/java/ng/spectra/app/data/SpectraApi.kt";
let s = fs.readFileSync(file, "utf8");
const n = s.includes("\r\n") ? "\r\n" : "\n";
const swap = (a, b, all = false) => {
  const A = a.replace(/\n/g, n);
  const B = b.replace(/\n/g, n);
  if (!all && s.split(A).length !== 2) throw new Error("anchor missing or not unique: " + a.slice(0, 70));
  if (all && !s.includes(A)) throw new Error("anchor missing: " + a.slice(0, 70));
  s = all ? s.split(A).join(B) : s.replace(A, () => B);
};

swap("import okhttp3.MediaType.Companion.toMediaType\n", "import okhttp3.HttpUrl.Companion.toHttpUrl\nimport okhttp3.MediaType.Companion.toMediaType\n");

// The interface.
swap(
  "    fun events(session: Session): Flow<ServerEvent>\n}",
  `    fun events(session: Session): Flow<ServerEvent>
    suspend fun messages(session: Session, channelId: String, beforeId: Long? = null, afterId: Long? = null, limit: Int = 50): ApiResult<MessagesResponse>
    suspend fun send(session: Session, channelId: String, text: String): ApiResult<SendResponse>
    suspend fun createChannel(session: Session, name: String, agent: String?): ApiResult<ChannelCreated>
    suspend fun markRead(session: Session, channelId: String, through: Long): ApiResult<Unit>
    suspend fun teammates(session: Session): ApiResult<List<AgentDto>>
}`,
);

// The private helper is renamed so it does not read like the public send().
swap("return send(request) {", "return execute(request) {", true);
swap("private suspend fun <T> send(request: Request, parse: (String) -> T): ApiResult<T> {", "private suspend fun <T> execute(request: Request, parse: (String) -> T): ApiResult<T> {");

// The implementations, after home().
swap(
  "    override fun events(session: Session): Flow<ServerEvent> = callbackFlow {",
  `    private fun authed(session: Session, path: String, build: (okhttp3.HttpUrl.Builder) -> Unit = {}): Request.Builder {
        val url = "\${session.baseUrl}$path".toHttpUrl().newBuilder().also(build).build()
        return Request.Builder().url(url).header("Authorization", "Bearer \${session.token}")
    }

    override suspend fun messages(session: Session, channelId: String, beforeId: Long?, afterId: Long?, limit: Int): ApiResult<MessagesResponse> {
        val request = authed(session, "/api/app/channels/$channelId/messages") { url ->
            url.addQueryParameter("limit", limit.toString())
            beforeId?.let { url.addQueryParameter("beforeId", it.toString()) }
            afterId?.let { url.addQueryParameter("afterId", it.toString()) }
        }.build()
        return execute(request) { json.decodeFromString(MessagesResponse.serializer(), it) }
    }

    override suspend fun send(session: Session, channelId: String, text: String): ApiResult<SendResponse> {
        val body = json.encodeToString(SendRequest.serializer(), SendRequest(text)).toRequestBody(JSON)
        val request = authed(session, "/api/app/channels/$channelId/messages").post(body).build()
        return execute(request) { json.decodeFromString(SendResponse.serializer(), it) }
    }

    override suspend fun createChannel(session: Session, name: String, agent: String?): ApiResult<ChannelCreated> {
        val body = json.encodeToString(CreateChannelRequest.serializer(), CreateChannelRequest(name, agent)).toRequestBody(JSON)
        val request = authed(session, "/api/app/channels").post(body).build()
        return execute(request) { json.decodeFromString(ChannelCreated.serializer(), it) }
    }

    override suspend fun markRead(session: Session, channelId: String, through: Long): ApiResult<Unit> {
        val body = json.encodeToString(ReadRequest.serializer(), ReadRequest(through)).toRequestBody(JSON)
        val request = authed(session, "/api/app/channels/$channelId/read").post(body).build()
        return execute(request) { }
    }

    override suspend fun teammates(session: Session): ApiResult<List<AgentDto>> {
        val request = authed(session, "/api/agents").build()
        return execute(request) { json.decodeFromString(AgentsResponse.serializer(), it).items }
    }

    override fun events(session: Session): Flow<ServerEvent> = callbackFlow {`,
);

fs.writeFileSync(file, s);
console.log("SpectraApi.kt edited");
```

- [ ] **Step 5: Replace the test fake**

Replace `data/FakeGateway.kt` (test sources) with:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow

/** A gateway whose answers are scripted. The last scripted home answer repeats. Messages live in [pages], keyed by channel id. */
class FakeGateway(
    var pairResult: ApiResult<PairResponse> = ApiResult.Failed(FailureKind.Rejected, "not scripted"),
    private val homeScript: List<ApiResult<HomeResponse>> = emptyList(),
) : SpectraGateway {
    val pairCalls = mutableListOf<Triple<String, String, String>>()
    var homeCalls = 0
        private set
    val bus = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 16)

    /** When set, the event stream fails with this as soon as it is collected. */
    var eventsFailure: Throwable? = null

    val pages = mutableMapOf<String, MutableList<MessageDto>>()
    var messagesCalls = 0
        private set
    var messagesFailure: ApiResult.Failed? = null
    val sent = mutableListOf<Pair<String, String>>()
    var sendResult: ApiResult<SendResponse> = ApiResult.Ok(SendResponse(true, null))
    var onSend: ((String, String) -> Unit)? = null
    val reads = mutableListOf<Pair<String, Long>>()
    var createResult: ApiResult<ChannelCreated> = ApiResult.Ok(ChannelCreated(1, "jobs", null))
    val created = mutableListOf<Pair<String, String?>>()
    var teammatesResult: ApiResult<List<AgentDto>> = ApiResult.Ok(emptyList())

    override suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse> {
        pairCalls += Triple(baseUrl, code, deviceName)
        return pairResult
    }

    override suspend fun home(session: Session): ApiResult<HomeResponse> {
        val answer = homeScript[minOf(homeCalls, homeScript.lastIndex)]
        homeCalls += 1
        return answer
    }

    override fun events(session: Session): Flow<ServerEvent> = flow {
        eventsFailure?.let { throw it }
        emitAll(bus)
    }

    override suspend fun messages(session: Session, channelId: String, beforeId: Long?, afterId: Long?, limit: Int): ApiResult<MessagesResponse> {
        messagesCalls += 1
        messagesFailure?.let { return it }
        val all = pages[channelId].orEmpty().sortedBy { it.id }
        val items = if (afterId != null) all.filter { it.id > afterId }.take(limit) else all.filter { it.id < (beforeId ?: Long.MAX_VALUE) }.takeLast(limit)
        return ApiResult.Ok(MessagesResponse(items, items.size == limit))
    }

    override suspend fun send(session: Session, channelId: String, text: String): ApiResult<SendResponse> {
        sent += channelId to text
        onSend?.invoke(channelId, text)
        return sendResult
    }

    override suspend fun createChannel(session: Session, name: String, agent: String?): ApiResult<ChannelCreated> {
        created += name to agent
        return createResult
    }

    override suspend fun markRead(session: Session, channelId: String, through: Long): ApiResult<Unit> {
        reads += channelId to through
        return ApiResult.Ok(Unit)
    }

    override suspend fun teammates(session: Session): ApiResult<List<AgentDto>> = teammatesResult
}
```

- [ ] **Step 6: Run the data tests**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.*"`
Expected: PASS: the 10 new tests, and every earlier data test (address, session, API, home repository).

- [ ] **Step 7: Commit**

```bash
rm edit-api.cjs
git add android/app/src
git commit -m "feat(android): the app can read, send, create and mark channels" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 6: One channel's chat state

**Files:**
- Create: `data/ChatRepository.kt`, `ui/chat/ChatUi.kt`, `ui/chat/ChatViewModel.kt`
- Test: `data/ChatChannelTest.kt`, `ui/chat/ChatViewModelTest.kt`

**Interfaces:**
- Consumes: `SpectraGateway` (Task 5), `SessionManager`, `UnauthorizedException`, `ServerEvent` (Plan 1), `TeammateModel`, `CharState` (Plan 1).
- Produces:
  - `enum class Role { Me, Spectra, Teammate }`, `enum class SendState { Sent, Sending, Failed }`, `data class ChatMessage(key: String, id: Long?, role: Role, author: String?, text: String, ts: Long, state: SendState = Sent)`, `data class ChatState(messages, loading = true, loadFailed = false, waiting = false, signedOut = false)`.
  - `class ChatRepository(gateway, pollMs = 30_000, debounceMs = 300, clock)` with `open(session, channelId, scope): ChatChannel`; `ChatChannel` has `state: StateFlow<ChatState>`, `send(text)`, `retry(key)`.
  - `data class ChatUi(title, canGoBack, teammate: TeammateModel?, messages, composer, loading, loadFailed, waiting, avatar: CharState)`.
  - `class ChatViewModel(repository, sessions, channelId, title, teammate, canGoBack)` with `ui: StateFlow<ChatUi>`, `onText(String)`, `send()`, `stop()`, `retry(key)`. `stop()` sends the word "stop".

- [ ] **Step 1: Write the failing channel test**

Create `data/ChatChannelTest.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ChatChannelTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    private fun message(id: Long, role: String, text: String, agent: String? = null) = MessageDto(id, role, agent, text, id)
    private fun event(channelId: String, id: Long) = ServerEvent("channel_message", """{"type":"channel_message","channelId":"$channelId","id":$id,"role":"assistant"}""")
    private fun repo(gateway: FakeGateway) = ChatRepository(gateway, pollMs = 30_000, debounceMs = 300, clock = { 1_000L })
    private fun texts(state: ChatState) = state.messages.map { "${it.role}:${it.text}:${it.state}" }

    @Test
    fun loadsTheNewestPageAndMarksItRead() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "user", "hi"), message(2, "assistant", "hello"), message(3, "agent", "Found four.", "scout"))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        assertTrue(channel.state.value.loading)
        runCurrent()
        val state = channel.state.value
        assertFalse(state.loading)
        assertEquals(listOf("Me:hi:Sent", "Spectra:hello:Sent", "Teammate:Found four.:Sent"), texts(state))
        assertEquals("scout", state.messages[2].author)
        assertFalse(state.waiting)
        assertEquals(listOf("7" to 3L), gateway.reads)
    }

    @Test
    fun aSentMessageShowsAtOnceAndIsReplacedWhenTheServerHasIt() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "assistant", "hello"))
        gateway.onSend = { channelId, text ->
            gateway.pages.getValue(channelId) += message(11, "user", text)
            gateway.pages.getValue(channelId) += message(12, "assistant", "On it.")
            gateway.bus.tryEmit(event(channelId, 12))
        }
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        channel.send("Plan Saturday.")
        runCurrent()
        assertEquals(listOf("Spectra:hello:Sent", "Me:Plan Saturday.:Sending"), texts(channel.state.value))
        assertTrue(channel.state.value.waiting)
        advanceTimeBy(400)
        runCurrent()
        assertEquals(listOf("Spectra:hello:Sent", "Me:Plan Saturday.:Sent", "Spectra:On it.:Sent"), texts(channel.state.value))
        assertFalse(channel.state.value.waiting)
    }

    @Test
    fun twoIdenticalMessagesAreMatchedOneAtATime() = runTest {
        val gateway = FakeGateway()
        gateway.sendResult = ApiResult.Ok(SendResponse(true, null))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        channel.send("ok")
        channel.send("ok")
        runCurrent()
        gateway.pages["7"] = mutableListOf(message(1, "user", "ok"))
        gateway.bus.tryEmit(event("7", 1))
        advanceTimeBy(400)
        runCurrent()
        assertEquals(listOf("Me:ok:Sent", "Me:ok:Sending"), texts(channel.state.value))
    }

    @Test
    fun aFailedSendIsMarkedAndCanBeRetried() = runTest {
        val gateway = FakeGateway()
        gateway.sendResult = ApiResult.Failed(FailureKind.Unreachable, "no")
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        channel.send("hello")
        runCurrent()
        assertEquals(listOf("Me:hello:Failed"), texts(channel.state.value))
        assertFalse(channel.state.value.waiting)
        gateway.sendResult = ApiResult.Ok(SendResponse(true, 5))
        channel.retry(channel.state.value.messages.single().key)
        runCurrent()
        assertEquals(listOf("Me:hello:Sending"), texts(channel.state.value))
        assertEquals(2, gateway.sent.size)
    }

    @Test
    fun eventsForAnotherChannelAreIgnored() = runTest {
        val gateway = FakeGateway()
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        val calls = gateway.messagesCalls
        gateway.bus.tryEmit(event("8", 4))
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals(calls, gateway.messagesCalls)
        assertTrue(channel.state.value.messages.isEmpty())
    }

    @Test
    fun theTimerFindsMessagesThatNoEventAnnounced() = runTest {
        val gateway = FakeGateway()
        val channel = repo(gateway).open(session, "general", backgroundScope)
        runCurrent()
        gateway.pages["general"] = mutableListOf(message(5, "assistant", "from telegram"))
        advanceTimeBy(30_001)
        runCurrent()
        assertEquals(listOf("Spectra:from telegram:Sent"), texts(channel.state.value))
        assertEquals(listOf("general" to 5L), gateway.reads)
    }

    @Test
    fun aFailedFirstLoadIsRetriedOnTheTimer() = runTest {
        val gateway = FakeGateway()
        gateway.messagesFailure = ApiResult.Failed(FailureKind.Unreachable, "no")
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        assertTrue(channel.state.value.loadFailed)
        gateway.messagesFailure = null
        gateway.pages["7"] = mutableListOf(message(1, "assistant", "hello"))
        advanceTimeBy(30_001)
        runCurrent()
        assertFalse(channel.state.value.loadFailed)
        assertEquals(listOf("Spectra:hello:Sent"), texts(channel.state.value))
    }

    @Test
    fun aRevokedTokenSignsOut() = runTest {
        val gateway = FakeGateway()
        gateway.messagesFailure = ApiResult.Failed(FailureKind.Unauthorized, "no")
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        assertTrue(channel.state.value.signedOut)
    }

    @Test
    fun herReplyStillPendingAfterTheLastMessageIsMineKeepsHerWaiting() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "user", "are you there"))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        assertTrue(channel.state.value.waiting)
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.ChatChannelTest"`
Expected: FAIL to compile, `Unresolved reference: ChatRepository`.

- [ ] **Step 3: Write the repository**

Create `data/ChatRepository.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

enum class Role { Me, Spectra, Teammate }

enum class SendState { Sent, Sending, Failed }

data class ChatMessage(
    val key: String,
    val id: Long?,
    val role: Role,
    val author: String?,
    val text: String,
    val ts: Long,
    val state: SendState = SendState.Sent,
)

data class ChatState(
    val messages: List<ChatMessage> = emptyList(),
    val loading: Boolean = true,
    val loadFailed: Boolean = false,
    /** A message of his is still being sent, or her reply has not come yet. */
    val waiting: Boolean = false,
    val signedOut: Boolean = false,
)

class ChatRepository(
    private val gateway: SpectraGateway,
    private val pollMs: Long = 30_000,
    private val debounceMs: Long = 300,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    fun open(session: Session, channelId: String, scope: CoroutineScope): ChatChannel =
        ChatChannel(gateway, session, channelId, scope, pollMs, debounceMs, clock)
}

/**
 * One channel's messages. The server's messages are never altered; what this phone is still
 * sending is kept apart and shown after them, and dropped when the server reports the same
 * text. New messages arrive on a live event, with a timer as the backstop.
 */
class ChatChannel internal constructor(
    private val gateway: SpectraGateway,
    private val session: Session,
    private val channelId: String,
    private val scope: CoroutineScope,
    private val pollMs: Long,
    private val debounceMs: Long,
    private val clock: () -> Long,
) {
    private val mutable = MutableStateFlow(ChatState())
    val state: StateFlow<ChatState> = mutable.asStateFlow()

    private val lock = Mutex()
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private var server = emptyList<ChatMessage>()
    private var pending = emptyList<ChatMessage>()
    private var lastId = 0L
    private var counter = 0
    private var loaded = false
    private var loadFailed = false
    private var signedOut = false

    init {
        scope.launch { run() }
    }

    fun send(text: String) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        scope.launch {
            val message = lock.withLock {
                ChatMessage("p${counter++}", null, Role.Me, null, clean, clock(), SendState.Sending).also {
                    pending = pending + it
                    publish()
                }
            }
            deliver(message)
        }
    }

    fun retry(key: String) {
        scope.launch {
            val message = lock.withLock {
                val failed = pending.firstOrNull { it.key == key && it.state == SendState.Failed } ?: return@withLock null
                failed.copy(state = SendState.Sending).also { again ->
                    pending = pending.map { if (it.key == key) again else it }
                    publish()
                }
            } ?: return@launch
            deliver(message)
        }
    }

    private suspend fun deliver(message: ChatMessage) {
        when (val result = gateway.send(session, channelId, message.text)) {
            is ApiResult.Ok -> wake.trySend(Unit)
            is ApiResult.Failed -> {
                if (result.kind == FailureKind.Unauthorized) return signOut()
                lock.withLock {
                    pending = pending.map { if (it.key == message.key) it.copy(state = SendState.Failed) else it }
                    publish()
                }
            }
        }
    }

    private suspend fun run() = coroutineScope {
        launch { listen() }
        load()
        while (true) {
            if (withTimeoutOrNull(pollMs) { wake.receive() } != null) delay(debounceMs)
            if (loaded) refresh() else load()
        }
    }

    private suspend fun load() {
        when (val result = gateway.messages(session, channelId, limit = 50)) {
            is ApiResult.Ok -> {
                lock.withLock {
                    server = result.value.items.map(::toMessage)
                    lastId = result.value.items.lastOrNull()?.id ?: 0
                    loaded = true
                    loadFailed = false
                    publish()
                }
                announceRead()
            }
            is ApiResult.Failed -> {
                if (result.kind == FailureKind.Unauthorized) return signOut()
                lock.withLock {
                    loadFailed = true
                    publish()
                }
            }
        }
    }

    private suspend fun refresh() {
        while (true) {
            val result = gateway.messages(session, channelId, afterId = lastId, limit = 50)
            if (result is ApiResult.Failed) {
                if (result.kind == FailureKind.Unauthorized) signOut()
                return
            }
            val page = (result as ApiResult.Ok).value
            if (page.items.isEmpty()) return
            val fresh = page.items.map(::toMessage)
            lock.withLock {
                server = server + fresh
                lastId = page.items.last().id
                pending = dropMatched(pending, fresh)
                publish()
            }
            if (fresh.any { it.role != Role.Me }) announceRead()
            if (!page.hasMore) return
        }
    }

    private fun dropMatched(waiting: List<ChatMessage>, fresh: List<ChatMessage>): List<ChatMessage> {
        var left = waiting
        for (mine in fresh.filter { it.role == Role.Me }) {
            val match = left.firstOrNull { it.state == SendState.Sending && it.text == mine.text } ?: continue
            left = left - match
        }
        return left
    }

    private fun announceRead() {
        val through = lastId
        if (through > 0) scope.launch { gateway.markRead(session, channelId, through) }
    }

    private suspend fun listen() {
        var attempt = 0L
        while (currentCoroutineContext().isActive) {
            try {
                gateway.events(session).collect { event ->
                    attempt = 0
                    if (isForThisChannel(event)) wake.trySend(Unit)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: UnauthorizedException) {
                wake.trySend(Unit)
                return
            } catch (e: Exception) {
                // A dropped stream is normal on a phone; pause and reconnect.
            }
            attempt += 1
            delay(minOf(5_000L * attempt, 60_000L))
        }
    }

    private fun isForThisChannel(event: ServerEvent): Boolean {
        if (event.type != "channel_message") return false
        val id = runCatching { Json.parseToJsonElement(event.data).jsonObject["channelId"]?.jsonPrimitive?.content }.getOrNull()
        return id == channelId
    }

    private suspend fun signOut() {
        lock.withLock {
            signedOut = true
            publish()
        }
    }

    private fun toMessage(dto: MessageDto) = ChatMessage(
        key = "s${dto.id}",
        id = dto.id,
        role = when (dto.role) {
            "user" -> Role.Me
            "agent" -> Role.Teammate
            else -> Role.Spectra
        },
        author = dto.agent,
        text = dto.text,
        ts = dto.ts,
    )

    private fun publish() {
        mutable.value = ChatState(
            messages = server + pending,
            loading = !loaded && !loadFailed,
            loadFailed = loadFailed,
            waiting = pending.any { it.state == SendState.Sending } || server.lastOrNull()?.role == Role.Me,
            signedOut = signedOut,
        )
    }
}
```

- [ ] **Step 4: Run the channel tests**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.ChatChannelTest"`
Expected: PASS, 9 tests. The first emission of `loading = true` comes from the initial `ChatState()` before `runCurrent()`; if `loadsTheNewestPageAndMarksItRead` fails its first assertion, the repository published before the test looked, which means `open` was given a dispatcher that runs eagerly; use `backgroundScope` as written.

- [ ] **Step 5: Write the failing view model test**

Create `ui/chat/ChatViewModelTest.kt`:

```kotlin
package ng.spectra.app.ui.chat

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.MessageDto
import ng.spectra.app.data.SendResponse
import ng.spectra.app.data.SendState
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.TeammateModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ChatViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })

    private fun viewModel(gateway: FakeGateway, sessions: SessionManager = sessions(), teammate: TeammateModel? = null) =
        ChatViewModel(ChatRepository(gateway), sessions, "7", "#jobs", teammate, canGoBack = true)

    @Test
    fun showsTheTitleTheTeammateAndTheMessages() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(MessageDto(1, "user", null, "hi", 1), MessageDto(2, "assistant", null, "hello", 2))
        val vm = viewModel(gateway, teammate = TeammateModel("scout", 0, 3))
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        val ui = vm.ui.value
        assertEquals("#jobs", ui.title)
        assertTrue(ui.canGoBack)
        assertEquals("scout", ui.teammate?.name)
        assertEquals(listOf("hi", "hello"), ui.messages.map { it.text })
        assertEquals(CharState.Idle, ui.avatar)
    }

    @Test
    fun typingAndSendingClearsTheComposerAndSendsTheText() = runTest {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.onText("Plan Saturday.")
        runCurrent()
        assertEquals("Plan Saturday.", vm.ui.value.composer)
        vm.send()
        runCurrent()
        assertEquals("", vm.ui.value.composer)
        assertEquals(listOf("7" to "Plan Saturday."), gateway.sent)
    }

    @Test
    fun sendingNothingDoesNothing() = runTest {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.onText("   ")
        vm.send()
        runCurrent()
        assertTrue(gateway.sent.isEmpty())
    }

    @Test
    fun herFaceIsThinkingWhileSheIsAnsweringAndStopSendsTheWord() = runTest {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.onText("go")
        vm.send()
        runCurrent()
        assertTrue(vm.ui.value.waiting)
        assertEquals(CharState.Thinking, vm.ui.value.avatar)
        vm.stop()
        runCurrent()
        assertEquals(listOf("7" to "go", "7" to "stop"), gateway.sent)
    }

    @Test
    fun aFailedSendCanBeRetriedFromTheScreen() = runTest {
        val gateway = FakeGateway()
        gateway.sendResult = ApiResult.Failed(FailureKind.Unreachable, "no")
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.onText("hello")
        vm.send()
        runCurrent()
        val failed = vm.ui.value.messages.single()
        assertEquals(SendState.Failed, failed.state)
        gateway.sendResult = ApiResult.Ok(SendResponse(true, 1))
        vm.retry(failed.key)
        runCurrent()
        assertEquals(2, gateway.sent.size)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeGateway()
        gateway.messagesFailure = ApiResult.Failed(FailureKind.Unauthorized, "no")
        val vm = viewModel(gateway, sessions)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }

    @Test
    fun aFailedLoadShowsAsSuchAndNotAsEmpty() = runTest {
        val gateway = FakeGateway()
        gateway.messagesFailure = ApiResult.Failed(FailureKind.Unreachable, "no")
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertTrue(vm.ui.value.loadFailed)
        assertFalse(vm.ui.value.loading)
    }
}
```

- [ ] **Step 6: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.chat.ChatViewModelTest"`
Expected: FAIL to compile, `Unresolved reference: ChatViewModel`.

- [ ] **Step 7: Write the UI state and the view model**

The view model opens the channel only while its `ui` is being collected. A loop started in `viewModelScope` at construction would never end under `runTest`, which keeps advancing virtual time until every task has finished, and would also keep polling for a screen nobody is looking at.

Create `ui/chat/ChatUi.kt`:

```kotlin
package ng.spectra.app.ui.chat

import ng.spectra.app.data.ChatMessage
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.TeammateModel

data class ChatUi(
    val title: String,
    val canGoBack: Boolean,
    /** The blob shown beside this channel's teammate messages; null means Spectra's own face is used. */
    val teammate: TeammateModel?,
    val messages: List<ChatMessage>,
    val composer: String,
    val loading: Boolean,
    val loadFailed: Boolean,
    val waiting: Boolean,
    val avatar: CharState,
) {
    val canSend: Boolean get() = composer.isNotBlank()
}
```

Create `ui/chat/ChatViewModel.kt`:

```kotlin
package ng.spectra.app.ui.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import ng.spectra.app.data.ChatChannel
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.ChatState
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.TeammateModel

class ChatViewModel(
    private val repository: ChatRepository,
    private val sessions: SessionManager,
    val channelId: String,
    private val title: String,
    private val teammate: TeammateModel?,
    private val canGoBack: Boolean,
) : ViewModel() {
    private val composer = MutableStateFlow("")
    private var open: ChatChannel? = null

    /**
     * The channel is opened while something is watching and closed a few seconds after the
     * last watcher leaves, so a screen nobody is looking at does no polling and holds no
     * connection. Sending only works while the screen is watched, which is the only time a
     * button can be tapped.
     */
    val ui: StateFlow<ChatUi> = channelFlow {
        val session = sessions.session.value ?: return@channelFlow
        val opened = repository.open(session, channelId, this)
        open = opened
        try {
            combine(opened.state.onEach { if (it.signedOut) sessions.clear() }, composer) { state, text -> toUi(state, text) }
                .collect { send(it) }
        } finally {
            open = null
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(ChatState(), ""))

    fun onText(text: String) {
        composer.value = text
    }

    fun send() {
        val text = composer.value
        if (text.isBlank()) return
        composer.value = ""
        open?.send(text)
    }

    /** The word she stops on, sent through the same door as any message. */
    fun stop() {
        open?.send("stop")
    }

    fun retry(key: String) {
        open?.retry(key)
    }

    private fun toUi(state: ChatState, text: String) = ChatUi(
        title = title,
        canGoBack = canGoBack,
        teammate = teammate,
        messages = state.messages,
        composer = text,
        loading = state.loading,
        loadFailed = state.loadFailed,
        waiting = state.waiting,
        avatar = if (state.waiting) CharState.Thinking else CharState.Idle,
    )
}
```

- [ ] **Step 8: Run the Task 6 tests**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.chat.*" --tests "ng.spectra.app.data.*"`
Expected: PASS (9 channel tests, 7 view model tests, and all earlier data tests).

- [ ] **Step 9: Commit**

```bash
git add android/app/src
git commit -m "feat(android): a channel's chat state, with pending sends, live refresh and retry" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 7: The Chat screen

Paths are under `android/app/src/main/java/ng/spectra/app/` (main) or `android/app/src/test/java/ng/spectra/app/` (test).

**Files:**
- Create: `ui/chat/MessageBubble.kt`, `ui/chat/ChatScreen.kt`
- Test: `ui/chat/ChatScreenshotTest.kt`

**Interfaces:**
- Consumes: `ChatUi`, `ChatMessage`, `Role`, `SendState` (Task 6); `Spectre`, `Blob`, `CharState`; `SText`, `SpectraButton`, `ButtonKind`, `EmptyState`, `SpectrumBar`, `spectraCard`, `pressable`, `TeammateModel`; `Lines.unreachable`.
- Produces: `@Composable fun MessageBubble(message: ChatMessage, teammate: TeammateModel?, onRetry: () -> Unit, modifier)` and `@Composable fun ChatScreen(ui: ChatUi, onText: (String) -> Unit, onSend: () -> Unit, onStop: () -> Unit, onRetry: (String) -> Unit, onBack: () -> Unit, modifier)`. The back arrow shows only when `ui.canGoBack`; its content description is "Back". The composer's content description is "Message". The Stop button exists only while `ui.waiting`. A failed message reads "Not sent. Tap to retry" and calls `onRetry(message.key)`.

- [ ] **Step 1: Write the failing test**

Create `ui/chat/ChatScreenshotTest.kt`:

```kotlin
package ng.spectra.app.ui.chat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.Role
import ng.spectra.app.data.SendState
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.components.TeammateModel
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class ChatScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val conversation = listOf(
        ChatMessage("s1", 1, Role.Me, null, "Find me three data bundles under 5k.", 1),
        ChatMessage("s2", 2, Role.Teammate, "scout", "Compared nine bundles. Three are under 5k.", 2),
        ChatMessage("s3", 3, Role.Spectra, null, "Found three. The 3 GB for 3.5k is the best value. Want me to fill in the order?", 3),
        ChatMessage("s4", 4, Role.Me, null, "Yes please.", 4),
        ChatMessage("p0", null, Role.Me, null, "And remind me to renew it.", 5, SendState.Sending),
        ChatMessage("p1", null, Role.Me, null, "This one did not go.", 6, SendState.Failed),
    )

    private fun ui(
        messages: List<ChatMessage> = conversation,
        composer: String = "",
        waiting: Boolean = false,
        loading: Boolean = false,
        loadFailed: Boolean = false,
        back: Boolean = true,
    ) = ChatUi("#jobs", back, TeammateModel("scout", 0, 3), messages, composer, loading, loadFailed, waiting, if (waiting) CharState.Thinking else CharState.Idle)

    private fun show(
        dark: Boolean,
        ui: ChatUi,
        onText: (String) -> Unit = {},
        onSend: () -> Unit = {},
        onStop: () -> Unit = {},
        onRetry: (String) -> Unit = {},
        onBack: () -> Unit = {},
    ) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { ChatScreen(ui, onText, onSend, onStop, onRetry, onBack) }
            }
        }
    }

    @Test
    fun everyKindOfBubbleLight() {
        show(false, ui(composer = "Thanks, that works"))
        compose.onRoot().captureRoboImage("build/shots/chat-light.png")
    }

    @Test
    fun whileSheIsAnsweringDark() {
        show(true, ui(waiting = true))
        compose.onRoot().captureRoboImage("build/shots/chat-waiting-dark.png")
    }

    @Test
    fun anEmptyChannelLight() {
        show(false, ui(messages = emptyList()))
        compose.onRoot().captureRoboImage("build/shots/chat-empty-light.png")
    }

    @Test
    fun aChannelThatCouldNotLoadDark() {
        show(true, ui(messages = emptyList(), loadFailed = true))
        compose.onRoot().captureRoboImage("build/shots/chat-offline-dark.png")
    }

    @Test
    fun sendCallsBackOnlyWhenThereIsText() {
        var sends = 0
        show(false, ui(composer = ""), onSend = { sends += 1 })
        compose.onNodeWithText("Send").performClick()
        assertEquals(0, sends)
    }

    @Test
    fun sendCallsBackWithText() {
        var sends = 0
        show(false, ui(composer = "hello"), onSend = { sends += 1 })
        compose.onNodeWithText("Send").performClick()
        assertEquals(1, sends)
    }

    @Test
    fun stopIsHiddenWhenNothingIsHappening() {
        show(false, ui(waiting = false))
        compose.onNodeWithText("Stop").assertDoesNotExist()
    }

    @Test
    fun stopCallsBackWhileWaiting() {
        var stops = 0
        show(false, ui(waiting = true), onStop = { stops += 1 })
        compose.onNodeWithText("Stop").assertExists()
        compose.onNodeWithText("Stop").performClick()
        assertEquals(1, stops)
    }

    @Test
    fun aFailedMessageCanBeTappedToRetry() {
        val retried = mutableListOf<String>()
        show(false, ui(), onRetry = { retried += it })
        compose.onNodeWithText("Not sent. Tap to retry").performClick()
        assertEquals(listOf("p1"), retried)
    }

    @Test
    fun theBackArrowShowsOnlyForATopicChannel() {
        var backs = 0
        show(false, ui(back = true), onBack = { backs += 1 })
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, backs)
    }

    @Test
    fun noBackArrowInGeneral() {
        show(false, ui(back = false))
        compose.onNodeWithContentDescription("Back").assertDoesNotExist()
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.chat.ChatScreenshotTest"`
Expected: FAIL to compile, `Unresolved reference: ChatScreen`.

- [ ] **Step 3: Write the bubbles**

Create `ui/chat/MessageBubble.kt`:

```kotlin
package ng.spectra.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.Role
import ng.spectra.app.data.SendState
import ng.spectra.app.ui.characters.Blob
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.TeammateModel
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import androidx.compose.ui.semantics.Role as SemanticsRole

private val MineShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 6.dp, bottomStart = 20.dp)
private val TheirsShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 20.dp, bottomStart = 6.dp)

/** Spec section 7: his bubbles in the primary colour, hers on the surface beside a small Spectra, a teammate's beside their blob and name. */
@Composable
fun MessageBubble(message: ChatMessage, teammate: TeammateModel?, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    when (message.role) {
        Role.Me -> MyBubble(message, onRetry, modifier)
        Role.Spectra -> TheirBubble(message.text, null, modifier) { Spectre(CharState.Idle, 28.dp) }
        Role.Teammate -> TheirBubble(message.text, message.author, modifier) {
            if (teammate != null) Blob(teammate.shape, teammate.hue, teammate.name, CharState.Idle, 28.dp) else Spectre(CharState.Idle, 28.dp)
        }
    }
}

@Composable
private fun MyBubble(message: ChatMessage, onRetry: () -> Unit, modifier: Modifier) {
    val c = Spectra.colors
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SText(
            message.text,
            Modifier
                .widthIn(max = 300.dp)
                .alpha(if (message.state == SendState.Sending) 0.6f else 1f)
                .background(c.primary, MineShape)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            color = c.onPrimary,
        )
        when (message.state) {
            SendState.Sending -> SText("SENDING", style = Spectra.type.label, color = c.inkSoft)
            // The words and a stuck face say it did not go; colour is never the only signal.
            SendState.Failed -> Row(
                Modifier.pressable(onRetry, SemanticsRole.Button).heightIn(min = Space.touch),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Spectre(CharState.Oops, 22.dp)
                SText("Not sent. Tap to retry", style = Spectra.type.bodySmall, color = c.ink)
            }
            SendState.Sent -> Unit
        }
    }
}

@Composable
private fun TheirBubble(text: String, author: String?, modifier: Modifier, avatar: @Composable () -> Unit) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
        avatar()
        Column(Modifier.widthIn(max = 280.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            if (author != null) SText(author.uppercase(), style = Spectra.type.label, color = Spectra.colors.inkSoft)
            SText(text, Modifier.spectraCard(TheirsShape).padding(horizontal = 14.dp, vertical = 10.dp))
        }
    }
}
```

- [ ] **Step 4: Write the screen**

Create `ui/chat/ChatScreen.kt`:

```kotlin
package ng.spectra.app.ui.chat

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.FailureKind
import ng.spectra.app.ui.Lines
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Silhouettes
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import androidx.compose.ui.semantics.Role as SemanticsRole

@Composable
fun ChatScreen(
    ui: ChatUi,
    onText: (String) -> Unit,
    onSend: () -> Unit,
    onStop: () -> Unit,
    onRetry: (String) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(Spectra.colors.ground).statusBarsPadding().imePadding()) {
        SpectrumBar()
        ChatTopBar(ui, onBack)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                ui.loadFailed && ui.messages.isEmpty() ->
                    EmptyState("No signal", Lines.unreachable(FailureKind.Unreachable), Modifier.align(Alignment.Center), CharState.Oops)
                ui.loading -> Spectre(CharState.Thinking, 96.dp, Modifier.align(Alignment.Center))
                ui.messages.isEmpty() ->
                    EmptyState("Say something", "Ask me anything, or tell me what to do.", Modifier.align(Alignment.Center), CharState.Idle)
                else -> LazyColumn(
                    Modifier.fillMaxSize(),
                    reverseLayout = true,
                    contentPadding = PaddingValues(Space.gutter),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(ui.messages.asReversed(), key = { it.key }) { message ->
                        MessageBubble(message, ui.teammate, onRetry = { onRetry(message.key) })
                    }
                }
            }
        }
        Composer(ui, onText, onSend, onStop)
    }
}

@Composable
private fun ChatTopBar(ui: ChatUi, onBack: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Space.gutter).heightIn(min = 56.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (ui.canGoBack) {
            Box(
                Modifier.size(Space.touch).pressable(onBack, SemanticsRole.Button).semantics { contentDescription = "Back" },
                contentAlignment = Alignment.Center,
            ) { BackChevron() }
        }
        SText(ui.title, Modifier.weight(1f), style = Spectra.type.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spectre(ui.avatar, 40.dp)
    }
}

@Composable
private fun BackChevron() {
    val ink = Spectra.colors.ink
    Canvas(Modifier.size(24.dp)) {
        val s = size.width / 24f
        withTransform({ scale(s, s, pivot = Offset.Zero) }) {
            drawPath(CHEVRON, ink, style = Stroke(width = 2.4f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

private val CHEVRON = Silhouettes.parse("M15 5L8 12L15 19")

@Composable
private fun Composer(ui: ChatUi, onText: (String) -> Unit, onSend: () -> Unit, onStop: () -> Unit) {
    val c = Spectra.colors
    Row(
        // The bar is the ground colour so the surface-coloured field and Stop button stand out from it.
        Modifier.fillMaxWidth().background(c.ground).navigationBarsPadding().padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        BasicTextField(
            value = ui.composer,
            onValueChange = onText,
            maxLines = 4,
            textStyle = Spectra.type.body.copy(color = c.ink),
            cursorBrush = SolidColor(c.primary),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.weight(1f).semantics { contentDescription = "Message" },
            decorationBox = { inner ->
                Box(
                    Modifier.fillMaxWidth().heightIn(min = Space.touch).spectraCard(Spectra.shapes.medium).padding(horizontal = 16.dp, vertical = 12.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    if (ui.composer.isEmpty()) SText("Message", color = c.inkSoft)
                    inner()
                }
            },
        )
        if (ui.waiting) SpectraButton("Stop", onStop, kind = ButtonKind.Secondary)
        SpectraButton("Send", onSend, enabled = ui.canSend)
    }
}
```

- [ ] **Step 5: Run the tests**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.chat.ChatScreenshotTest"`
Expected: PASS, 11 tests.

- [ ] **Step 6: Record the screenshots and look at them**

Run: `./gradlew :app:recordRoborazziDebug --tests "ng.spectra.app.ui.chat.ChatScreenshotTest"`
Open `android/app/build/shots/chat-light.png`, `chat-waiting-dark.png`, `chat-empty-light.png`, `chat-offline-dark.png`. Check: his bubbles are solid violet and right-aligned; hers are white (dark: the lighter surface) beside a small Spectra; the teammate bubble carries the name "SCOUT" in monospace above it and a blob beside it; the sending bubble is faded with "SENDING" under it; the failed one shows the stuck face and "Not sent. Tap to retry"; in the waiting image the top-right avatar is the thinking spectre with its dots and a Stop button sits beside Send; the empty and offline states show the idle and stuck spectres. Fix anything off in the component and record again.

- [ ] **Step 7: Commit**

```bash
git add android/app/src
git commit -m "feat(android): the Chat screen, with bubbles for me, her and a teammate" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 8: Opening a channel, and making one

**Files:**
- Create: `ui/home/NewChannelViewModel.kt`, `ui/home/NewChannelDialog.kt`
- Modify: `ui/home/HomeScreen.kt`, `ui/AppRoot.kt`, `AppGraph.kt`, `MainActivity.kt`
- Test: `ui/home/NewChannelViewModelTest.kt`, `ui/home/NewChannelScreenshotTest.kt` (create); `ui/AppRootTest.kt` (modify)

**Interfaces:**
- Consumes: Tasks 5 to 7; `HomeViewModel`, `ChannelRowModel`, `TeammateModel`, `Tab`, `TopBar`.
- Produces:
  - `class NewChannelViewModel(gateway, sessions) : ViewModel` with `state: StateFlow<NewChannelViewModel.State>` (`State(open = false, name = "", teammates: List<String> = emptyList(), chosen: String? = null, busy = false, error: String? = null)`), `open()`, `dismiss()`, `onName(String)`, `choose(String?)`, `create()`.
  - `@Composable fun NewChannelDialog(state, onName, onChoose, onCreate, onDismiss)` wrapping `NewChannelCard(...)`.
  - `HomeScreen(ui, onRetry, modifier, onOpen: (ChannelRowModel) -> Unit = {}, onNewChannel: () -> Unit = {})`.
  - `data class ChatTarget(channelId: String, title: String, teammate: TeammateModel?)` and `AppRoot(sessions, pairFactory, homeFactory, newChannelFactory, chatFactory: (ChatTarget) -> ViewModelProvider.Factory)`.
  - Behaviour: the Chat tab is #general (no back arrow); a Home row opens its channel (a back arrow returns to Home; the system back does the same); the #general row opens the Chat tab; her corner avatar on the Team screen opens the Chat tab; after a channel is created the dialog closes and the new row appears on Home by itself.

- [ ] **Step 1: Write the failing view model test**

Create `ui/home/NewChannelViewModelTest.kt`:

```kotlin
package ng.spectra.app.ui.home

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.AgentDto
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class NewChannelViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })

    @Test
    fun openingLoadsTheTeammatesAndStartsEmpty() = runTest {
        val gateway = FakeGateway()
        gateway.teammatesResult = ApiResult.Ok(listOf(AgentDto("scout", "x"), AgentDto("tick", "y")))
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        assertTrue(vm.state.value.open)
        assertEquals(listOf("scout", "tick"), vm.state.value.teammates)
        assertEquals("", vm.state.value.name)
        assertNull(vm.state.value.chosen)
    }

    @Test
    fun theTeammatesFailingToLoadStillLetsHimMakeAChannelWithNone() = runTest {
        val gateway = FakeGateway()
        gateway.teammatesResult = ApiResult.Failed(FailureKind.Unreachable, "no")
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        assertTrue(vm.state.value.open)
        assertTrue(vm.state.value.teammates.isEmpty())
    }

    @Test
    fun aNameIsCleanedAndSentWithTheChosenTeammateThenTheDialogCloses() = runTest {
        val gateway = FakeGateway()
        gateway.teammatesResult = ApiResult.Ok(listOf(AgentDto("scout", "x")))
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        vm.onName("  #Jobs ")
        vm.choose("scout")
        vm.create()
        assertEquals(listOf("jobs" to "scout"), gateway.created)
        assertFalse(vm.state.value.open)
        assertFalse(vm.state.value.busy)
    }

    @Test
    fun noTeammateChosenSendsNone() = runTest {
        val gateway = FakeGateway()
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        vm.onName("errands")
        vm.create()
        assertEquals(listOf("errands" to null), gateway.created)
    }

    @Test
    fun aShortNameIsCaughtBeforeTheNetwork() = runTest {
        val gateway = FakeGateway()
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        vm.onName("a")
        vm.create()
        assertTrue(gateway.created.isEmpty())
        assertTrue(vm.state.value.error!!.contains("two letters"))
        assertTrue(vm.state.value.open)
    }

    @Test
    fun theServersReasonIsShownAndTheDialogStaysOpen() = runTest {
        val gateway = FakeGateway()
        gateway.createResult = ApiResult.Failed(FailureKind.Rejected, "#jobs already exists.", "NAME_TAKEN")
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        vm.onName("jobs")
        vm.create()
        assertEquals("#jobs already exists.", vm.state.value.error)
        assertTrue(vm.state.value.open)
        assertFalse(vm.state.value.busy)
        vm.onName("jobs2")
        assertNull("editing clears the message", vm.state.value.error)
    }

    @Test
    fun dismissingClosesIt() = runTest {
        val vm = NewChannelViewModel(FakeGateway(), sessions())
        vm.open()
        vm.dismiss()
        assertFalse(vm.state.value.open)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeGateway()
        gateway.createResult = ApiResult.Failed(FailureKind.Unauthorized, "no")
        val vm = NewChannelViewModel(gateway, sessions)
        vm.open()
        vm.onName("jobs")
        vm.create()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.home.NewChannelViewModelTest"`
Expected: FAIL to compile, `Unresolved reference: NewChannelViewModel`.

- [ ] **Step 3: Write the view model and the dialog**

Create `ui/home/NewChannelViewModel.kt`:

```kotlin
package ng.spectra.app.ui.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraGateway

class NewChannelViewModel(
    private val gateway: SpectraGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    data class State(
        val open: Boolean = false,
        val name: String = "",
        val teammates: List<String> = emptyList(),
        val chosen: String? = null,
        val busy: Boolean = false,
        val error: String? = null,
    )

    private val mutable = MutableStateFlow(State())
    val state: StateFlow<State> = mutable.asStateFlow()

    fun open() {
        mutable.value = State(open = true)
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            val result = gateway.teammates(session)
            // Without a list he can still make a channel with no teammate.
            if (result is ApiResult.Ok) mutable.update { it.copy(teammates = result.value.map { agent -> agent.name }) }
        }
    }

    fun dismiss() = mutable.update { it.copy(open = false) }

    fun onName(text: String) = mutable.update { it.copy(name = text, error = null) }

    fun choose(teammate: String?) = mutable.update { it.copy(chosen = teammate) }

    fun create() {
        val current = mutable.value
        if (current.busy) return
        val name = current.name.trim().removePrefix("#").lowercase()
        if (name.length < 2) return fail("Give the channel a name, at least two letters.")
        val session = sessions.session.value ?: return
        mutable.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            when (val result = gateway.createChannel(session, name, current.chosen)) {
                is ApiResult.Ok -> mutable.update { it.copy(open = false, busy = false) }
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    fail(result.message)
                }
            }
        }
    }

    private fun fail(message: String) = mutable.update { it.copy(busy = false, error = message) }
}
```

Create `ui/home/NewChannelDialog.kt`:

```kotlin
package ng.spectra.app.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.ui.input.pointer.pointerInput
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraShadow
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import androidx.compose.ui.semantics.Role as SemanticsRole

@Composable
fun NewChannelDialog(
    state: NewChannelViewModel.State,
    onName: (String) -> Unit,
    onChoose: (String?) -> Unit,
    onCreate: () -> Unit,
    onDismiss: () -> Unit,
) {
    // An overlay in the same tree rather than a platform dialog window: a window is its own
    // surface, which Compose's test idling never settles with, and an overlay needs no second one.
    BackHandler(onBack = onDismiss)
    Box(
        Modifier.fillMaxSize().background(Spectra.colors.ink.copy(alpha = 0.45f)).pointerInput(Unit) { detectTapGestures { onDismiss() } },
        contentAlignment = Alignment.Center,
    ) {
        // Taps on the card itself must not fall through to the scrim and close it.
        NewChannelCard(state, onName, onChoose, onCreate, onDismiss, Modifier.padding(24.dp).imePadding().pointerInput(Unit) { detectTapGestures { } })
    }
}

/** The dialog's content on its own, so it can be drawn and tested without a window. */
@Composable
fun NewChannelCard(
    state: NewChannelViewModel.State,
    onName: (String) -> Unit,
    onChoose: (String?) -> Unit,
    onCreate: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Spectra.colors
    Column(
        // The card is the ground colour so the surface-coloured field, chips and buttons stand out from it.
        modifier.fillMaxWidth().spectraShadow(Spectra.shapes.sheet).background(c.ground, Spectra.shapes.sheet).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        SText("New channel", style = Spectra.type.title)
        SpectraTextField(value = state.name, onValueChange = onName, label = "Name", placeholder = "jobs")
        SText("TEAMMATE", style = Spectra.type.label, color = c.inkSoft)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("None", state.chosen == null) { onChoose(null) }
            state.teammates.forEach { name -> Chip(name, state.chosen == name) { onChoose(name) } }
        }
        state.error?.let { message ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Spectre(CharState.Oops, 32.dp)
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SpectraButton("Cancel", onDismiss, Modifier.weight(1f), ButtonKind.Secondary)
            SpectraButton(if (state.busy) "Creating" else "Create", onCreate, Modifier.weight(1f), enabled = !state.busy)
        }
    }
}

@Composable
private fun Chip(text: String, selected: Boolean, onClick: () -> Unit) {
    val c = Spectra.colors
    Box(
        Modifier
            .heightIn(min = Space.touch)
            .pressable(onClick, SemanticsRole.Button)
            .spectraShadow(Spectra.shapes.pill)
            .background(if (selected) c.primary else c.surface, Spectra.shapes.pill)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) { SText(text, style = Spectra.type.button, color = if (selected) c.onPrimary else c.ink) }
}
```

- [ ] **Step 4: Run the view model tests**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.home.NewChannelViewModelTest"`
Expected: PASS, 8 tests.

- [ ] **Step 5: Wire Home, the shell and the app graph**

Create `edit-nav.cjs` (a scratch script; do not commit it) and run `node edit-nav.cjs` from the repository root. It changes `HomeScreen.kt` (rows open, and there is a "New channel" button) and `MainActivity.kt` (the new `AppRoot` arguments):

```js
const fs = require("fs");
const edit = (file, pairs) => {
  let s = fs.readFileSync(file, "utf8");
  const n = s.includes("\r\n") ? "\r\n" : "\n";
  for (const [a, b] of pairs) {
    const A = a.replace(/\n/g, n);
    const B = b.replace(/\n/g, n);
    if (s.split(A).length !== 2) throw new Error(file + ": anchor missing or not unique: " + a.slice(0, 70));
    s = s.replace(A, () => B);
  }
  fs.writeFileSync(file, s);
  console.log("edited", file);
};

const home = "android/app/src/main/java/ng/spectra/app/ui/home/HomeScreen.kt";
edit(home, [
  ["import ng.spectra.app.ui.components.ChannelRow\n", "import ng.spectra.app.ui.components.ButtonKind\nimport ng.spectra.app.ui.components.ChannelRow\nimport ng.spectra.app.ui.components.ChannelRowModel\n"],
  [
    "fun HomeScreen(ui: HomeUi, onRetry: () -> Unit, modifier: Modifier = Modifier) {",
    "fun HomeScreen(\n    ui: HomeUi,\n    onRetry: () -> Unit,\n    modifier: Modifier = Modifier,\n    onOpen: (ChannelRowModel) -> Unit = {},\n    onNewChannel: () -> Unit = {},\n) {",
  ],
  ["            is HomeUi.Ready -> ReadyContent(ui)", "            is HomeUi.Ready -> ReadyContent(ui, onOpen, onNewChannel)"],
  ["private fun ReadyContent(ui: HomeUi.Ready) {", "private fun ReadyContent(ui: HomeUi.Ready, onOpen: (ChannelRowModel) -> Unit, onNewChannel: () -> Unit) {"],
  [
    "        items(ui.channels, key = { it.id }) { ChannelRow(it) }\n",
    "        items(ui.channels, key = { it.id }) { row -> ChannelRow(row, onClick = { onOpen(row) }) }\n        item { SpectraButton(\"New channel\", onNewChannel, Modifier.fillMaxWidth(), ButtonKind.Secondary) }\n",
  ],
]);

edit("android/app/src/main/java/ng/spectra/app/MainActivity.kt", [
  [
    "AppRoot(graph.sessions, graph.pairFactory, graph.homeFactory)",
    "AppRoot(graph.sessions, graph.pairFactory, graph.homeFactory, graph.newChannelFactory, graph::chatFactory)",
  ],
]);
```

Replace `ui/AppRoot.kt` with:

```kotlin
package ng.spectra.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.chat.ChatScreen
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.components.BottomNav
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.Tab
import ng.spectra.app.ui.components.TeammateModel
import ng.spectra.app.ui.components.TopBar
import ng.spectra.app.ui.home.HomeScreen
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelDialog
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.pair.PairScreen
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.theme.Spectra

/** Which chat is open: #general (the Chat tab) or a topic channel pushed over Home. */
data class ChatTarget(val channelId: String, val title: String, val teammate: TeammateModel?)

val GeneralChat = ChatTarget("general", "#general", null)

private val ChatTargetSaver = listSaver<ChatTarget?, Any>(
    save = { target ->
        if (target == null) emptyList() else listOf(target.channelId, target.title, target.teammate?.name ?: "", target.teammate?.shape ?: 0, target.teammate?.hue ?: 0)
    },
    restore = { saved ->
        if (saved.isEmpty()) null
        else ChatTarget(
            saved[0] as String,
            saved[1] as String,
            (saved[2] as String).takeIf { it.isNotEmpty() }?.let { TeammateModel(it, saved[3] as Int, saved[4] as Int) },
        )
    },
)

/** Pair until there is a session, then the three tabs. Removing the session (a revoked token) lands back on Pair. */
@Composable
fun AppRoot(
    sessions: SessionManager,
    pairFactory: ViewModelProvider.Factory,
    homeFactory: ViewModelProvider.Factory,
    newChannelFactory: ViewModelProvider.Factory,
    chatFactory: (ChatTarget) -> ViewModelProvider.Factory,
) {
    val session by sessions.session.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Spectra.colors.ground)) {
        if (session == null) {
            val vm: PairViewModel = viewModel(factory = pairFactory)
            val state by vm.state.collectAsStateWithLifecycle()
            PairScreen(state, vm::onAddress, vm::onCode, vm::submit)
        } else {
            MainShell(homeFactory, newChannelFactory, chatFactory)
        }
    }
}

@Composable
private fun MainShell(
    homeFactory: ViewModelProvider.Factory,
    newChannelFactory: ViewModelProvider.Factory,
    chatFactory: (ChatTarget) -> ViewModelProvider.Factory,
) {
    var tab by rememberSaveable { mutableStateOf(Tab.Home) }
    var open by rememberSaveable(stateSaver = ChatTargetSaver) { mutableStateOf<ChatTarget?>(null) }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val target = open
            when {
                target != null -> {
                    BackHandler { open = null }
                    ChatRoute(target, chatFactory, onBack = { open = null })
                }
                tab == Tab.Home -> HomeRoute(
                    homeFactory,
                    newChannelFactory,
                    onOpen = { row -> if (row.id == "general") tab = Tab.Chat else open = ChatTarget(row.id, row.name, row.teammate) },
                )
                tab == Tab.Team -> ComingSoon("Team", "The team room is still being painted.", onAvatar = { tab = Tab.Chat })
                else -> ChatRoute(GeneralChat, chatFactory, onBack = {})
            }
        }
        BottomNav(tab, onSelect = {
            open = null
            tab = it
        })
    }
}

@Composable
private fun HomeRoute(
    homeFactory: ViewModelProvider.Factory,
    newChannelFactory: ViewModelProvider.Factory,
    onOpen: (ChannelRowModel) -> Unit,
) {
    val vm: HomeViewModel = viewModel(factory = homeFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    val newChannel: NewChannelViewModel = viewModel(factory = newChannelFactory)
    val dialog by newChannel.state.collectAsStateWithLifecycle()
    HomeScreen(ui, onRetry = vm::retry, onOpen = onOpen, onNewChannel = newChannel::open)
    if (dialog.open) NewChannelDialog(dialog, newChannel::onName, newChannel::choose, newChannel::create, newChannel::dismiss)
}

@Composable
private fun ChatRoute(target: ChatTarget, chatFactory: (ChatTarget) -> ViewModelProvider.Factory, onBack: () -> Unit) {
    val vm: ChatViewModel = viewModel(key = "chat:${target.channelId}", factory = chatFactory(target))
    val ui by vm.ui.collectAsStateWithLifecycle()
    ChatScreen(ui, onText = vm::onText, onSend = vm::send, onStop = vm::stop, onRetry = vm::retry, onBack = onBack)
}

@Composable
private fun ComingSoon(title: String, body: String, onAvatar: () -> Unit) {
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        TopBar(title, CharState.Asleep, onAvatar = onAvatar)
        EmptyState("Not yet", body)
    }
}
```

Replace `AppGraph.kt` with:

```kotlin
package ng.spectra.app

import android.content.Context
import android.os.Build
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.EncryptedTokenStore
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraApi
import ng.spectra.app.data.SpectraGateway
import ng.spectra.app.data.TokenStore
import ng.spectra.app.ui.ChatTarget
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.pair.PairViewModel
import okhttp3.OkHttpClient
import java.util.Calendar
import java.util.concurrent.TimeUnit

/** Hand-wired dependencies; the app is small enough not to need a framework. */
class AppGraph(context: Context) {
    private val store: TokenStore = EncryptedTokenStore(context)
    val sessions = SessionManager(store)

    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
    private val gateway: SpectraGateway = SpectraApi(http)
    private val homeRepository = HomeRepository(gateway)
    private val chatRepository = ChatRepository(gateway)

    val pairFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { PairViewModel(gateway, sessions, Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android phone") }
    }
    val homeFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { HomeViewModel(homeRepository, sessions) { Calendar.getInstance().get(Calendar.HOUR_OF_DAY) } }
    }
    val newChannelFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { NewChannelViewModel(gateway, sessions) }
    }

    fun chatFactory(target: ChatTarget): ViewModelProvider.Factory = viewModelFactory {
        initializer {
            ChatViewModel(chatRepository, sessions, target.channelId, target.title, target.teammate, canGoBack = target.channelId != "general")
        }
    }
}
```

- [ ] **Step 6: Update the navigation test for the new shell**

In `ui/AppRootTest.kt`:

1. Replace `start(...)` so it builds the two new factories from the same fake gateway, and keeps the test device on `Tab.Home`:

```kotlin
    private fun start(sessions: SessionManager, gateway: FakeGateway) {
        val pairFactory: ViewModelProvider.Factory = viewModelFactory { initializer { PairViewModel(gateway, sessions, "Test phone") } }
        val homeFactory: ViewModelProvider.Factory = viewModelFactory { initializer { HomeViewModel(HomeRepository(gateway), sessions) { 8 } } }
        val newChannelFactory: ViewModelProvider.Factory = viewModelFactory { initializer { NewChannelViewModel(gateway, sessions) } }
        val chatFactory: (ChatTarget) -> ViewModelProvider.Factory = { target ->
            viewModelFactory { initializer { ChatViewModel(ChatRepository(gateway), sessions, target.channelId, target.title, target.teammate, target.channelId != "general") } }
        }
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    AppRoot(sessions, pairFactory, homeFactory, newChannelFactory, chatFactory)
                }
            }
        }
    }
```

2. Add the imports `ng.spectra.app.data.ChatRepository`, `ng.spectra.app.ui.chat.ChatViewModel`, `ng.spectra.app.ui.home.NewChannelViewModel`.
3. In `theOtherTabsSayTheyAreComing`, keep the Team check, and replace the Chat check (the Chat tab is now #general) so the test reads:

```kotlin
    @Test
    fun theTeamTabSaysItIsComingAndTheChatTabIsGeneral() {
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))))
        compose.waitForIdle()
        compose.onNodeWithText("Team").performClick()
        compose.onNodeWithText("The team room is still being painted.").assertIsDisplayed()
        compose.onNodeWithText("Chat").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Message").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").assertDoesNotExist()
        compose.onNodeWithText("Home").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("#general").assertIsDisplayed()
    }
```

4. Add these tests (add `import androidx.compose.ui.test.onNodeWithContentDescription` if missing; `ChannelDto` and `TeammateDto`/`LookDto` come from `ng.spectra.app.data`):

```kotlin
    private val homeWithJobs = HomeResponse(
        1L, SpectraSummary("idle"), TodaySummary(0, 0, 0),
        listOf(
            ChannelDto("general", "#general", null, "Say hello whenever you like.", null, "idle"),
            ChannelDto("7", "#jobs", TeammateDto("scout", LookDto(0, 3)), "Found four roles.", BadgeDto("count", "1"), "done"),
        ),
    )

    @Test
    fun tappingAHomeRowOpensThatChannelAndBackReturnsToHome() {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(homeWithJobs)))
        gateway.pages["7"] = mutableListOf(MessageDto(1, "assistant", null, "Hello from jobs", 1))
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), gateway)
        compose.waitForIdle()
        compose.onNodeWithText("#jobs").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Hello from jobs").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("#jobs").assertIsDisplayed()
    }

    @Test
    fun theGeneralRowOpensTheChatTab() {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(homeWithJobs)))
        gateway.pages["general"] = mutableListOf(MessageDto(1, "assistant", null, "Hello from general", 1))
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), gateway)
        compose.waitForIdle()
        compose.onNodeWithText("#general").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Hello from general").assertIsDisplayed()
    }

    @Test
    fun theNewChannelButtonOpensTheDialogAndCreatingItClosesIt() {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(homeWithJobs)))
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), gateway)
        compose.waitForIdle()
        compose.onNodeWithText("New channel").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Create").assertIsDisplayed()
        compose.onNodeWithText("Cancel").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Create").assertDoesNotExist()
    }
```

Add the imports these use: `androidx.compose.ui.test.onNodeWithContentDescription`, `ng.spectra.app.data.BadgeDto`, `ng.spectra.app.data.ChannelDto`, `ng.spectra.app.data.LookDto`, `ng.spectra.app.data.MessageDto` and `ng.spectra.app.data.TeammateDto`.

- [ ] **Step 7: Write the dialog screenshot test**

Create `ui/home/NewChannelScreenshotTest.kt`:

```kotlin
package ng.spectra.app.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.Spectra
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class NewChannelScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(dark: Boolean, state: NewChannelViewModel.State, onChoose: (String?) -> Unit = {}, onCreate: () -> Unit = {}) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    Box(Modifier.background(Spectra.colors.ground).padding(24.dp)) { NewChannelCard(state, {}, onChoose, onCreate, {}) }
                }
            }
        }
    }

    private val state = NewChannelViewModel.State(open = true, name = "jobs", teammates = listOf("scout", "tick"), chosen = "scout")

    @Test
    fun withTeammatesLight() {
        show(false, state)
        compose.onRoot().captureRoboImage("build/shots/newchannel-light.png")
    }

    @Test
    fun withAnErrorDark() {
        show(true, state.copy(error = "#jobs already exists."))
        compose.onRoot().captureRoboImage("build/shots/newchannel-error-dark.png")
    }

    @Test
    fun choosingATeammateAndCreatingCallBack() {
        val chosen = mutableListOf<String?>()
        var created = 0
        show(false, state.copy(chosen = null), onChoose = { chosen += it }, onCreate = { created += 1 })
        compose.onNodeWithText("tick").performClick()
        compose.onNodeWithText("None").performClick()
        compose.onNodeWithText("Create").performClick()
        assertEquals(listOf<String?>("tick", null), chosen)
        assertEquals(1, created)
    }
}
```

- [ ] **Step 8: Run everything, record, and look**

Run: `./gradlew :app:testDebugUnitTest`
Expected: PASS, every test in the app. If `AppRootTest` hangs on an idle wait, the cause is a live chat or home coroutine; the tests already freeze the character clock, so check that `ChatChannel`'s loop only waits on `withTimeoutOrNull`, which Robolectric's main looper does not wait for.

Run: `./gradlew :app:recordRoborazziDebug --tests "ng.spectra.app.ui.home.NewChannelScreenshotTest" --tests "ng.spectra.app.ui.home.HomeScreenshotTest"`
Open `newchannel-light.png`, `newchannel-error-dark.png` and `home-ready-light.png`. Check: the dialog card has a title, a labelled name field, "None" plus the teammate chips with the chosen one in violet, Cancel and Create side by side; the error row shows the stuck face with the server's words; Home now ends with a "New channel" button under the last row.

- [ ] **Step 9: Commit**

```bash
rm edit-nav.cjs
git add android/app/src
git commit -m "feat(android): open a channel from Home, make a new one, and the Chat tab is #general" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 9: Hand-over: docs, full verification, and the deploy steps

**Files:**
- Modify: `android/README.md`, `docs/superpowers/specs/2026-12-02-spectra-app-channels-chat-design.md`, `docs/superpowers/plans/2026-12-02-spectra-app-roadmap.md`

- [ ] **Step 1: Bring the spec in line with what was built**

In `docs/superpowers/specs/2026-12-02-spectra-app-channels-chat-design.md`:

- In the **App** section, replace the bullet beginning "**Her face:**" with: "**Her face:** the avatar shows the thinking face while a turn is pending and the idle face otherwise."
- Replace the bullet beginning "**Create channel:**" with: "**Create channel:** a \"New channel\" button at the end of the Home list opens a dialog with a name field and the existing teammates as choices. When it is created the dialog closes and the new row appears on Home by itself."

- [ ] **Step 2: Update the README and the roadmap**

In `android/README.md`: under "What the server needs" add the routes `POST/DELETE /api/app/channels`, `GET/POST /api/app/channels/:id/messages` and `POST /api/app/channels/:id/read`, and the new live event `channel_message`; and append this to the first-run checklist:

```markdown
- [ ] Tap the Chat tab: it opens #general with your recent conversation, including what you said on Telegram or WhatsApp.
- [ ] Send a message: it appears at once (faded, "SENDING"), then her reply arrives by itself, and her avatar shows the thinking face while she works.
- [ ] While she is answering, the Stop button shows. Type or tap Stop: she answers that she stopped, and nothing else starts.
- [ ] Switch Tailscale off, send a message: it reads "Not sent. Tap to retry". Switch it back on and tap it: it goes.
- [ ] On Home, tap "New channel", name it and pick a teammate (if you have one), and Create: the dialog closes and the channel appears on Home.
- [ ] Open that channel and ask for something the teammate can do: the teammate's report appears under their name, then her summary.
- [ ] Back out of a channel with the arrow and with the phone's back gesture: both return to Home.
```

In `docs/superpowers/plans/2026-12-02-spectra-app-roadmap.md`: mark Plan 2 as split into 2A (this plan, channels and chat) and 2B (the Team screen and the create-a-teammate picker, with an `agent_looks` table so a teammate's shape and hue are stored), and add to Plan 2B's list the gap this plan leaves: memory extraction does not yet read topic-channel messages.

- [ ] **Step 3: Run everything**

Run (repository root):

```bash
node --test tests/channels.test.js tests/channelBrain.test.js tests/appChat.test.js tests/appChannelsApi.test.js tests/appHome.test.js tests/appHomeContract.test.js tests/devices.test.js tests/brain.test.js $(grep -l "spectra/index.js" tests/*.js)
npx eslint lib tests scripts
```
Expected: all PASS, eslint silent.

Run (from `android/`): `./gradlew :app:testDebugUnitTest :app:assembleDebug`
Expected: `BUILD SUCCESSFUL`, every test passing, and `app/build/outputs/apk/debug/app-debug.apk` rebuilt.

- [ ] **Step 4: Commit**

```bash
git add android/README.md docs/superpowers
git commit -m "docs(android): the chat checklist, and the spec and roadmap as built" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 5: Deploy, only with the owner's go-ahead**

This plan adds migration 031, so the deploy is not a plain restart. When he says go, follow the same steps as before: check the server is at the commit you expect and has no runs in flight; take a consistent database backup with `db.backup()`; pull; dry-run the migration on a copy of the backup (it must reach schema 31, pass `integrity_check`, and create and archive a channel); no dependency or dashboard change is expected, so restart only `spectra`; check `GET /api/app/home` returns the new channel list on the tailnet address; then record the live commit and schema in the memory notes. Print counts and ids only, never message text.
