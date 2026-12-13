import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { remember, updateProfile } from "../lib/spectra/memory.js";

const T = Date.UTC(2026, 11, 13, 9, 0);

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-incognito-brain-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const rowCounts = (db) => ({
  conversations: db.prepare("SELECT COUNT(*) n FROM conversations").get().n,
  channelMessages: db.prepare("SELECT COUNT(*) n FROM channel_messages").get().n,
  memories: db.prepare("SELECT COUNT(*) n FROM memories").get().n,
});

function recordingProvider(seen) {
  return {
    async generate(request) {
      seen.push(request);
      return { text: "Noted.", toolCalls: [], model: "mock/model", usage: null };
    },
  };
}

test("an incognito turn sees no memories or profile and is offered no memory tools", async () => {
  await withDb(async (db) => {
    remember(db, "He is allergic to groundnuts.", ["health"], T);
    updateProfile(db, "He is a student at UNILAG.", T);
    const seen = [];
    const before = rowCounts(db);
    const turns = [{ role: "user", text: "Do you know me?", ts: T }];
    await chat({
      text: "Do you know me? groundnuts",
      transport: "web",
      db,
      provider: recordingProvider(seen),
      thread: { id: "i-abcdef12", name: "Incognito", agent: null, incognito: true, turns },
    });
    const prompt = JSON.stringify(seen[0].messages);
    assert.doesNotMatch(prompt, /allergic to groundnuts/);
    assert.doesNotMatch(prompt, /UNILAG/);
    assert.match(prompt, /incognito chat/);
    const names = (seen[0].tools || []).map((tool) => tool.function.name);
    for (const blocked of ["remember", "update_profile", "forget_memory"]) assert.equal(names.includes(blocked), false, `${blocked} must not be offered`);
    assert.ok(names.length > 0, "her ordinary tools are still there");
    assert.deepEqual(rowCounts(db), before, "nothing was saved");
  });
});

test("an ordinary turn sees the same memory and has the memory tools, so the check above means something", async () => {
  await withDb(async (db) => {
    remember(db, "He is allergic to groundnuts.", ["health"], T);
    const seen = [];
    await chat({ text: "What am I allergic to? groundnuts", transport: "web", db, provider: recordingProvider(seen) });
    assert.match(JSON.stringify(seen[0].messages), /allergic to groundnuts/);
    assert.ok((seen[0].tools || []).some((tool) => tool.function.name === "remember"));
  });
});

test("a saved chat is told it is one of his separate chats", async () => {
  await withDb(async (db) => {
    const seen = [];
    await chat({ text: "hello", transport: "web", db, provider: recordingProvider(seen), thread: { id: 3, name: "chat-x", kind: "chat", agent: null } });
    assert.match(JSON.stringify(seen[0].messages), /one of his separate chats/);
    assert.doesNotMatch(JSON.stringify(seen[0].messages), /the channel #chat-x/);
  });
});
