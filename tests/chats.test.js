import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { MAX_CHATS, MAX_CHANNELS, autoTitle, cleanTitle, createChannelStore } from "../lib/spectra/channels.js";

const T = Date.UTC(2026, 11, 13, 9, 0);

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-chats-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

test("a new chat has no title until its first message, and then the title is cut from that message", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const made = store.createChat(T);
    assert.equal(made.ok, true);
    assert.equal(store.getChat(made.id).title, null);
    const title = store.titleFromFirstMessage(made.id, "Help me plan a trip to Lagos next month with my sister and her kids\nthanks");
    assert.equal(title, "Help me plan a trip to Lagos next month with my…");
    assert.ok(title.length <= 49, "48 characters of text and the ellipsis");
    assert.equal(store.getChat(made.id).title, title);
    assert.equal(store.titleFromFirstMessage(made.id, "something else"), null, "a chat is only named once");
    assert.equal(store.getChat(made.id).title, title);
  });
});

test("titles are cleaned: control characters and runs of spaces go, empty is refused, long ones are cut", () => {
  assert.equal(cleanTitle("  a\tb\n  c  "), "a b c");
  assert.equal(cleanTitle("x".repeat(200)).length, 80);
  assert.equal(autoTitle("   \n\n  "), "");
  assert.equal(autoTitle("short"), "short");
});

test("rename, pin and the list order: pinned first, then the most recently touched", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const a = store.createChat(T);
    const b = store.createChat(T + 1000);
    const c = store.createChat(T + 2000);
    store.addMessage(a.id, { role: "user", text: "first chat" }, T + 5000);
    assert.deepEqual(store.listChats().map((chat) => chat.id), [a.id, c.id, b.id], "a message moves a chat to the top");
    assert.equal(store.pinChat(b.id, true), true);
    assert.deepEqual(store.listChats().map((chat) => chat.id), [b.id, a.id, c.id]);
    assert.equal(store.renameChat(b.id, "  Money  plans ").title, "Money plans");
    assert.equal(store.renameChat(b.id, "   ").code, "BAD_TITLE");
    assert.equal(store.renameChat(9999, "x").code, "NO_CHANNEL");
    assert.equal(store.getChat(b.id).pinned, true);
  });
});

test("search matches a title or any message in the chat, treats % and _ as plain text, and ignores archived chats", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const trip = store.createChat(T);
    const money = store.createChat(T + 1);
    store.renameChat(trip.id, "Lagos trip");
    store.addMessage(money.id, { role: "user", text: "what is 100% of 40_000?" }, T + 2);
    assert.deepEqual(store.listChats({ q: "lagos" }).map((chat) => chat.id), [trip.id]);
    assert.deepEqual(store.listChats({ q: "100%" }).map((chat) => chat.id), [money.id]);
    assert.deepEqual(store.listChats({ q: "%" }).map((chat) => chat.id), [money.id], "a lone % is a letter, not a wildcard");
    assert.deepEqual(store.listChats({ q: "nothing here" }), []);
    store.archive(money.id, T + 3);
    assert.deepEqual(store.listChats({ q: "100%" }), []);
    assert.equal(store.getChat(money.id), null);
  });
});

test("chats do not use up the topic channel limit and never show up as topic channels", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    for (let i = 0; i < MAX_CHANNELS; i += 1) assert.equal(store.create({ name: `room${String.fromCharCode(97 + i)}` }, T).ok, true);
    assert.equal(store.createChat(T).ok, true, "a chat is still allowed with twelve channels");
    assert.equal(store.list().length, MAX_CHANNELS, "the channel list holds only channels");
    assert.equal(store.create({ name: "onemore" }, T).code, "TOO_MANY");
    assert.equal(store.listChats().length, 1);
  });
});

test("the chat limit is enforced with a code", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const insert = db.prepare("INSERT INTO channels(name, read_through, created_at, kind, updated_at) VALUES (?, 0, ?, 'chat', ?)");
    db.transaction(() => {
      for (let i = 0; i < MAX_CHATS; i += 1) insert.run(`bulk-${i}`, T, T);
    })();
    assert.equal(store.createChat(T).code, "TOO_MANY");
  });
});

test("a legacy channel is untouched by the migration", async () => {
  await withDb((db) => {
    const store = createChannelStore(db);
    const made = store.create({ name: "jobs" }, T);
    assert.deepEqual(store.list(), [{ id: made.id, name: "jobs", agent: null, readThrough: 0, createdAt: T }]);
    assert.equal(store.getChat(made.id), null, "a topic channel is not a chat");
  });
});
