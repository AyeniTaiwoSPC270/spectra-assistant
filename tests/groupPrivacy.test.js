import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { filterGroupOutput } from "../lib/spectra/groupPrivacy.js";
import { chat } from "../lib/spectra/brain.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-group-privacy-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const GROUP = "120363000000000001@g.us";

test("a key, a token or a home path never reaches the group", () => {
  const filtered = filterGroupOutput(
    "Here is the key: sk-abcdefghijklmnop and the password: hunter2, saved at C:\\Users\\me\\secret.txt or /home/me/.env.",
  );
  assert.equal(filtered.redacted >= 4, true);
  assert.doesNotMatch(filtered.text, /sk-abcdefghijklmnop/);
  assert.doesNotMatch(filtered.text, /hunter2/);
  assert.doesNotMatch(filtered.text, /C:\\Users/);
  assert.doesNotMatch(filtered.text, /\/home\/me/);
  assert.match(filtered.text, /\[removed\]/);
});

test("a private memory that slips into a draft is removed before the room sees it", async () => {
  await withDb((db) => {
    db.prepare("INSERT INTO memories(content, kind, tags, created_at, updated_at) VALUES (?, 'fact', '[]', 1, 1)")
      .run("his private medical appointment is on Friday");
    const filtered = filterGroupOutput("I can't make it, his private medical appointment is on Friday.", { db });
    assert.equal(filtered.redacted, 1);
    assert.equal(filtered.text.includes("medical appointment"), false);
    assert.equal(filtered.text, "I can't make it, [removed].");
  });
});

test("ordinary group words pass through unchanged", () => {
  const text = "We are meeting at 6 by the pitch; bring the ball.";
  const filtered = filterGroupOutput(text);
  assert.equal(filtered.text, text);
  assert.equal(filtered.redacted, 0);
});

test("his own group turn is filtered too, not only a member's", async () => {
  await withDb(async (db) => {
    db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, 'Crew', 1, 1, 30, 1)")
      .run(GROUP);
    db.prepare("INSERT INTO memories(content, kind, tags, created_at, updated_at) VALUES (?, 'fact', '[]', 1, 1)")
      .run("safe combination is 12-34-56");
    const response = await chat({
      text: "what is the combination?",
      transport: "whatsapp",
      db,
      provider: { generate: async () => ({ text: "The safe combination is 12-34-56." }) },
      now: () => 1000,
      ownerGroup: { chatJid: GROUP, groupName: "Crew" },
    });
    assert.equal(response.redacted, 1);
    assert.equal(response.text.includes("12-34-56"), false);
  });
});
