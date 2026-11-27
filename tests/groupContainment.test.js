import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { saveGroupProfile } from "../lib/spectra/groupContext.js";

const GROUP = "120363000000@g.us";

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-group-contain-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    db.prepare(
      "INSERT INTO chat_access(jid, label, can_read, can_send, updated_at) VALUES (?, 'Crew', 1, 1, 1)",
    ).run(GROUP);
    saveGroupProfile(db, { chatJid: GROUP, subject: "Crew", description: "Saturday football" }, 1);
    return run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function postSource(posts) {
  return {
    toolDefinitions: [{ type: "function", function: { name: "post_message", parameters: { type: "object" } } }],
    handles: (name) => name === "post_message",
    execute: async (_name, args) => {
      posts.push(args);
      return { ok: true, jid: GROUP };
    },
  };
}

test("eleven posts in one turn send two, and a repeat is refused", async () => {
  await withDb(async (db) => {
    const posts = [];
    const calls = Array.from({ length: 11 }, (_, index) => ({
      id: `p-${index}`,
      name: "post_message",
      args: { to: GROUP, text: index === 1 ? "same words" : `message ${index}` },
    }));
    let round = 0;
    const provider = {
      async generate() {
        round += 1;
        if (round > 1) return { text: "Sent.", toolCalls: [] };
        return { text: "Sending.", toolCalls: calls };
      },
    };
    const response = await chat({
      text: "tell them all",
      transport: "whatsapp",
      db,
      provider,
      now: () => 2000,
      ownerGroup: { chatJid: GROUP, groupName: "Crew" },
      channels: { whatsapp: { self: "2348000000000" } },
      mellow: postSource(posts),
    });
    assert.equal(posts.length, 2);
    const refused = response.actions.filter((action) => action.result?.code === "GROUP_POST_LIMIT");
    assert.equal(refused.length, 9);
    assert.match(posts[0].text, /message 0/);
    assert.equal(posts.filter((post) => post.text === "same words").length, 1);
    assert.match(refused[0].result.message, /said enough in this turn/);
  });
});

test("the group prompt tells her to speak as herself, never as him", async () => {
  await withDb(async (db) => {
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        return { text: "Fine." };
      },
    };
    await chat({
      text: "what did you tell them",
      transport: "whatsapp",
      db,
      provider,
      now: () => 2000,
      ownerGroup: { chatJid: GROUP, groupName: "Crew" },
      channels: { whatsapp: { self: "2348000000000" } },
    });
    const system = requests[0].messages[0].content;
    assert.match(system, /never as him/);
    assert.match(system, /do not put words in his mouth/);
    assert.match(system, /One message is one thing said/);
  });
});

test("an exhausted group turn answers with the model, not a fixed sentence", async () => {
  await withDb(async (db) => {
    let asked = 0;
    const provider = {
      async generate(request) {
        asked += 1;
        if (!request.tools || request.tools.length === 0) return { text: "They said Saturday, as far as I heard." };
        return { text: "", toolCalls: [{ id: `c-${asked}`, name: "post_message", args: { to: GROUP, text: `line ${asked}` } }] };
      },
    };
    const posts = [];
    const response = await chat({
      text: "sort it out",
      transport: "whatsapp",
      db,
      provider,
      now: () => 2000,
      ownerGroup: { chatJid: GROUP, groupName: "Crew" },
      channels: { whatsapp: { self: "2348000000000" } },
      mellow: postSource(posts),
    });
    assert.equal(response.text, "They said Saturday, as far as I heard.");
    assert.doesNotMatch(response.text, /not going to get to that/);
  });
});
