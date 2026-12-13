import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { createAppChat, createAppReads, normaliseChannelId } from "../lib/spectra/appChat.js";
import { INCOGNITO_TTL_MS, MAX_INCOGNITO, createIncognitoStore } from "../lib/spectra/incognito.js";
import { INCOGNITO_BLOCKED_TOOLS } from "../lib/spectra/brain.js";

const T = Date.UTC(2026, 11, 13, 9, 0);

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-incognito-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

const rowCounts = (db) =>
  Object.fromEntries(
    ["channels", "channel_messages", "conversations", "memories", "message_runs", "library_items"]
      .filter((table) => db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table))
      .map((table) => [table, db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n]),
  );

function setup(db, { incognito = createIncognitoStore({ now: () => T }), runTurn } = {}) {
  const events = [];
  const turns = [];
  const scripted =
    runTurn ||
    (async (text, thread) => {
      turns.push({ text, thread: { ...thread, turns: thread.turns ? [...thread.turns] : thread.turns } });
      return { text: `reply to ${text}`, actions: [] };
    });
  const chatApp = createAppChat({ db, runTurn: scripted, applyStop: async () => null, emit: (event) => events.push(event), now: () => T, incognito });
  return { chatApp, events, turns, incognito };
}

test("an incognito id is accepted, other strings are not", () => {
  assert.equal(normaliseChannelId("i-abcdef12"), "i-abcdef12");
  for (const bad of ["i-", "i-abc", "I-ABCDEF12", "i-abc def", "x-abcdef12", "i-" + "a".repeat(21)]) assert.equal(normaliseChannelId(bad), bad === "I-ABCDEF12" ? "i-abcdef12" : null, bad);
});

test("a whole incognito turn writes nothing to the database", async () => {
  await withDb(async (db) => {
    const { chatApp, events, turns, incognito } = setup(db);
    const before = rowCounts(db);
    const id = incognito.create();
    const sent = await chatApp.send(id, "my secret plan");
    assert.equal(sent.ok, true);
    await chatApp.idle();
    assert.deepEqual(rowCounts(db), before, "no table gained a row");
    const page = chatApp.messages(id, {});
    assert.deepEqual(page.items.map((m) => `${m.role}: ${m.text}`), ["user: my secret plan", "assistant: reply to my secret plan"]);
    assert.equal(turns[0].thread.incognito, true);
    assert.deepEqual(turns[0].thread.turns.map((t) => t.role), ["user"], "the brain is handed this chat's own history");
    assert.deepEqual(events.map((e) => [e.type, e.channelId, e.role]), [
      ["channel_message", id, "user"],
      ["channel_message", id, "assistant"],
    ]);
  });
});

test("an incognito chat that does not exist is refused, and one that ended is gone", async () => {
  await withDb(async (db) => {
    const { chatApp, incognito } = setup(db);
    assert.equal((await chatApp.send("i-nothere12", "hello")).code, "NO_CHANNEL");
    const id = incognito.create();
    assert.equal(incognito.drop(id), true);
    assert.equal((await chatApp.send(id, "hello")).code, "NO_CHANNEL");
    assert.equal(chatApp.messages(id, {}), null);
  });
});

test("an incognito chat expires after two idle hours and its files go with it", () => {
  let clock = T;
  const dropped = [];
  const store = createIncognitoStore({ now: () => clock, onDrop: (files) => dropped.push(...files) });
  const id = store.create();
  store.add(id, { role: "user", text: "hi" });
  store.keepFile(id, "file-1");
  clock += INCOGNITO_TTL_MS - 1;
  assert.equal(store.has(id), true);
  clock += 2;
  assert.equal(store.has(id), false);
  assert.deepEqual(dropped, ["file-1"]);
});

test("deleting an incognito chat hands its files back, and the oldest makes room past the limit", () => {
  const dropped = [];
  const store = createIncognitoStore({ now: () => T, onDrop: (files) => dropped.push(...files) });
  const first = store.create();
  store.keepFile(first, "f1");
  for (let i = 1; i < MAX_INCOGNITO; i += 1) store.create();
  assert.equal(store.size, MAX_INCOGNITO);
  store.create();
  assert.equal(store.size, MAX_INCOGNITO);
  assert.equal(store.has(first), false);
  assert.deepEqual(dropped, ["f1"]);
});

test("pages work like a saved chat: newest page, before and after", () => {
  const store = createIncognitoStore({ now: () => T });
  const id = store.create();
  for (let i = 1; i <= 5; i += 1) store.add(id, { role: i % 2 ? "user" : "assistant", text: `m${i}` });
  assert.deepEqual(store.messages(id, { limit: 2 }).items.map((m) => m.text), ["m4", "m5"]);
  assert.deepEqual(store.messages(id, { beforeId: 4, limit: 2 }).items.map((m) => m.text), ["m2", "m3"]);
  assert.deepEqual(store.messages(id, { afterId: 3 }).items.map((m) => m.text), ["m4", "m5"]);
  assert.equal(store.add(id, { role: "user", text: "   " }), null);
});

test("the tools that write what she keeps about him are blocked in incognito", () => {
  for (const name of ["remember", "update_profile", "forget_memory", "remember_lesson", "set_instruction"]) assert.ok(INCOGNITO_BLOCKED_TOOLS.has(name), name);
  for (const name of ["add_reminder", "web_search"]) assert.equal(INCOGNITO_BLOCKED_TOOLS.has(name), false, `${name} is not a memory tool`);
});

test("a saved chat is named from its first message and the phone is told", async () => {
  await withDb(async (db) => {
    const { chatApp, events, turns } = setup(db);
    const store = createChannelStore(db);
    const { id } = store.createChat(T);
    await chatApp.send(id, "Plan my week around the exam timetable");
    await chatApp.idle();
    assert.equal(store.getChat(id).title, "Plan my week around the exam timetable");
    assert.deepEqual(events.find((e) => e.type === "chat"), { type: "chat", ts: T, action: "titled", id: String(id), title: "Plan my week around the exam timetable" });
    assert.equal(turns[0].thread.kind, "chat");
    await chatApp.send(id, "and one more thing");
    await chatApp.idle();
    assert.equal(store.getChat(id).title, "Plan my week around the exam timetable", "named once");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM conversations").get().n, 0, "a chat never touches the shared stream");
  });
});

test("history lists Main first, then pinned, then recent; a search finds text in Main too", async () => {
  await withDb((db) => {
    const reads = createAppReads(db, createIncognitoStore());
    const store = createChannelStore(db);
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', 'ordering jollof for Friday', 'web', ?)").run(T);
    const a = store.createChat(T + 10).id;
    const b = store.createChat(T + 20).id;
    store.renameChat(a, "Exam prep");
    store.pinChat(a, true);
    const all = reads.listChats();
    assert.deepEqual(all.map((row) => row.id), ["general", String(a), String(b)]);
    assert.equal(all[0].main, true);
    assert.equal(all[0].title, "Main");
    assert.equal(all[2].title, "New chat");
    assert.deepEqual(reads.listChats({ q: "jollof" }).map((row) => row.id), ["general"]);
    assert.deepEqual(reads.listChats({ q: "exam" }).map((row) => row.id), [String(a)]);
    assert.deepEqual(reads.listChats({ q: "zzz" }), []);
  });
});
