import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import spectraPlugin from "../plugins/spectra.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";
import { isOwnerCommand } from "../plugins/spectra.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-commands-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the chat model can be changed and reset without a provider", async () => {
  await withDb(async (db) => {
    assert.match(await handleDirectCommand({ command: "model", db, now: 10 }), /Chat model:/);
    const set = await handleDirectCommand({
      command: "model",
      args: ["anthropic/claude-haiku-5.5,", "groq:openai/gpt-oss-120b"],
      db,
      now: 11,
    });
    assert.match(set, /Chat model set to anthropic\/claude-haiku-5.5, groq:openai\/gpt-oss-120b/);
    const row = db.prepare("SELECT models FROM provider_routes WHERE task = 'chat'").get();
    assert.deepEqual(JSON.parse(row.models), ["anthropic/claude-haiku-5.5", "groq:openai/gpt-oss-120b"]);
    assert.match(await handleDirectCommand({ command: "model", db, now: 12 }), /haiku-5.5/);
    assert.match(await handleDirectCommand({ command: "model", args: ["reset"], db, now: 13 }), /reset/);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM provider_routes WHERE task = 'chat'").get().count, 0);
    assert.match(await handleDirectCommand({ command: "model", args: ["not a model!"], db, now: 14 }), /Usage: \/model/);
  });
});

test("direct commands list records and update goals/memories without a provider", async () => {
  await withDb(async (db) => {
    const goalId = Number(
      db.prepare("INSERT INTO goals(title, created_at) VALUES (?, ?)").run("Finish report", 100).lastInsertRowid,
    );
    const memoryId = Number(
      db
        .prepare("INSERT INTO memories(content, created_at, updated_at) VALUES (?, ?, ?)")
        .run("Prefers concise summaries", 100, 100).lastInsertRowid,
    );
    const reminderId = Number(
      db.prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)").run("Call clinic", 2000, 100)
        .lastInsertRowid,
    );

    assert.match(await handleDirectCommand({ command: "goals", db, now: 500 }), new RegExp(`#${goalId} Finish report`));
    assert.match(
      await handleDirectCommand({ command: "memories", db, now: 500 }),
      new RegExp(`#${memoryId} Prefers concise summaries`),
    );
    assert.match(
      await handleDirectCommand({ command: "reminders", db, now: 500 }),
      new RegExp(`#${reminderId} .*Call clinic`),
    );
    assert.match(await handleDirectCommand({ command: "done", args: [String(goalId)], db, now: 500 }), /Marked goal/);
    assert.match(
      await handleDirectCommand({ command: "forget", args: [String(memoryId)], db, now: 500 }),
      /Forgot memory/,
    );
    assert.equal(db.prepare("SELECT status FROM goals WHERE id = ?").get(goalId).status, "done");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM memories").get().count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM audit_log").get().count, 2);
  });
});

test("direct approval fails closed when no approval service is active", async () => {
  await withDb(async (db) => {
    const id = Number(
      db
        .prepare("INSERT INTO pending_actions(kind, payload, created_at, expires_at) VALUES ('send_message', ?, ?, ?)")
        .run(JSON.stringify({ recipient: "Example", text: "Exact draft" }), 1, 1000).lastInsertRowid,
    );
    const answer = await handleDirectCommand({ command: "approve", args: [String(id)], db, now: 10 });
    assert.match(answer, /Nothing was sent/);
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(id).status, "pending");
  });
});

test("WhatsApp Spectra command owner guard accepts an owner DM and an owner turn, group or not", async () => {
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net" },
    signalRepository: {
      lidMapping: {
        async getPNForLID() {
          return "2348000000000@s.whatsapp.net";
        },
      },
    },
  };
  const selfMessage = { key: { fromMe: true, remoteJid: "2348000000000@s.whatsapp.net" } };
  assert.equal(
    await isOwnerCommand(sock, { fromMe: true, chatIDisGroup: false, chatID: "2348000000000@s.whatsapp.net" }, selfMessage),
    true,
  );
  assert.equal(
    await isOwnerCommand(sock, { fromMe: true, chatIDisGroup: false, chatID: "2348000000000@s.whatsapp.net", ownerVerified: true }),
    true,
  );
  assert.equal(
    await isOwnerCommand(sock, { fromMe: true, chatIDisGroup: true, chatID: "123@g.us", ownerVerified: true }),
    true,
  );
  // A typed command in a group is his when the participant is his number.
  assert.equal(
    await isOwnerCommand(
      sock,
      { fromMe: false, chatIDisGroup: true, chatID: "123@g.us", senderID: "2348000000000@s.whatsapp.net" },
      { key: { fromMe: false, remoteJid: "123@g.us", participant: "2348000000000@s.whatsapp.net" } },
    ),
    true,
  );
  assert.equal(
    await isOwnerCommand(
      sock,
      { fromMe: false, chatIDisGroup: true, chatID: "123@g.us", senderID: "2348999999999@s.whatsapp.net" },
      { key: { fromMe: false, remoteJid: "123@g.us", participant: "2348999999999@s.whatsapp.net" } },
    ),
    false,
  );
  assert.equal(
    await isOwnerCommand(sock, { fromMe: false, chatIDisGroup: false, chatID: "2348111111111@s.whatsapp.net" }, {
      key: { fromMe: false, remoteJid: "2348111111111@s.whatsapp.net" },
    }),
    false,
  );
});

test("owner direct chat commands manage a per-chat read/send allowlist", async () => {
  await withDb(async (db) => {
    const jid = "120363000000000001@g.us";
    const enabled = await handleDirectCommand({
      command: "chats",
      args: ["enable", jid, "read", "30"],
      db,
      now: 1000,
    });
    assert.match(enabled, /Enabled read access/);
    await handleDirectCommand({ command: "chats", args: ["enable", jid, "send", "30"], db, now: 1001 });
    assert.deepEqual(db.prepare("SELECT can_read, can_send, retention_days FROM chat_access WHERE jid = ?").get(jid), {
      can_read: 1,
      can_send: 1,
      retention_days: 30,
    });
    const disabled = await handleDirectCommand({ command: "chats", args: ["disable", jid], db, now: 1002 });
    assert.match(disabled, /Disabled Spectra access/);
    assert.deepEqual(db.prepare("SELECT can_read, can_send FROM chat_access WHERE jid = ?").get(jid), {
      can_read: 0,
      can_send: 0,
    });
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE event = 'chat_access_updated'").get().count,
      3,
    );
  });
});

test("quoted Spectra plugin commands are ignored rather than treated as owner approvals", async () => {
  await spectraPlugin.execute({}, {}, ["approve", "12"], {
    fromMe: true,
    chatID: "12345@s.whatsapp.net",
    quotedMessage: { conversation: "approve 12" },
    quotedMessageText: "approve 12",
    ctxInfo: { quotedMessage: { conversation: "approve 12" } },
  });
});
