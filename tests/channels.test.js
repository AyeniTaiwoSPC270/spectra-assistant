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
