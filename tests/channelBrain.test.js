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
