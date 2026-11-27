import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  bodyOf,
  countGroupOutbound,
  forgetGroupMember,
  groupMemberFor,
  groupRosterNames,
  markGroupMessageDeleted,
  messageMeta,
  optoutFor,
  recordGroupOutbound,
  recordGroupSignal,
  setGroupOptout,
  syncGroupRoster,
  upsertGroupMember,
} from "../lib/spectra/groupStore.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-group-store-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const GROUP = "120363000000000001@g.us";
const SAM = "2348000000001@s.whatsapp.net";
const TUNDE = "2348000000002@s.whatsapp.net";

test("layered WhatsApp messages unwrap to the real body and metadata", () => {
  const body = bodyOf({
    message: {
      ephemeralMessage: {
        message: {
          extendedTextMessage: {
            text: "hello",
            contextInfo: { stanzaId: "q1", participant: TUNDE, quotedMessage: { conversation: "earlier" } },
          },
        },
      },
    },
  });
  assert.equal(body.extendedTextMessage.text, "hello");
  const meta = messageMeta({ message: { ephemeralMessage: { message: body } } });
  assert.equal(meta.text, "hello");
  assert.equal(meta.quotedMsgId, "q1");
  assert.equal(meta.quotedAuthorJid, TUNDE);
  assert.equal(meta.quotedText, "earlier");
});

test("a member is known by both the LID and phone form, without inventing a number", async () => {
  await withDb((db) => {
    assert.equal(
      upsertGroupMember(db, {
        chatJid: GROUP,
        memberJid: "999999999999999@lid",
        altJid: SAM,
        name: "Sam",
        countMessage: true,
      }, 1000),
      true,
    );
    assert.equal(upsertGroupMember(db, { chatJid: GROUP, memberJid: "999999999999999@lid", name: "Samuel" }, 2000), true);
    const row = db.prepare("SELECT * FROM group_members WHERE chat_jid = ? AND member_jid = ?").get(
      GROUP,
      "999999999999999@lid",
    );
    assert.equal(row.phone_jid, SAM);
    assert.deepEqual(JSON.parse(row.names), ["Sam", "Samuel"]);
    assert.equal(row.display_name, "Samuel");
    assert.equal(row.message_count, 1);
    assert.equal(groupMemberFor(db, GROUP, SAM).member_jid, "999999999999999@lid");
    assert.equal(groupMemberFor(db, GROUP, "999999999999999@lid").phone_jid, SAM);
    assert.equal(upsertGroupMember(db, { chatJid: "not-a-group", memberJid: SAM }), false);
  });
});

test("roster sync marks absent people as left and brings them back when they return", async () => {
  await withDb((db) => {
    assert.equal(
      syncGroupRoster(db, GROUP, {
        participants: [
          { id: SAM, name: "Sam", admin: "admin" },
          { id: TUNDE, name: "Tunde" },
        ],
      }, 1000),
      2,
    );
    assert.deepEqual(groupRosterNames(db, GROUP), ["Sam", "Tunde"]);
    assert.equal(
      syncGroupRoster(db, GROUP, { participants: [{ id: SAM, name: "Sam", admin: null }] }, 2000),
      1,
    );
    assert.equal(db.prepare("SELECT role FROM group_members WHERE member_jid = ?").get(TUNDE).role, "left");
    assert.deepEqual(groupRosterNames(db, GROUP), ["Sam"]);
    syncGroupRoster(db, GROUP, { participants: [{ id: TUNDE, name: "Tunde" }] }, 3000);
    assert.equal(db.prepare("SELECT role FROM group_members WHERE member_jid = ?").get(TUNDE).role, "member");
    assert.deepEqual(groupRosterNames(db, GROUP), ["Tunde"]);
    syncGroupRoster(db, GROUP, { participants: [{ id: SAM, name: "Sam" }, { id: TUNDE, name: "Tunde" }] }, 4000);
    assert.deepEqual(groupRosterNames(db, GROUP), ["Sam", "Tunde"]);
  });
});

test("a deleted message is a tombstone and a signal is recorded once per event", async () => {
  await withDb((db) => {
    db.prepare(
      "INSERT INTO chat_log(jid, sender, sender_name, text, ts, msg_id) VALUES (?, ?, 'Sam', ?, ?, 'm1')",
    ).run(GROUP, SAM, "something", 1000);
    assert.equal(markGroupMessageDeleted(db, GROUP, "m1", 2000), true);
    assert.equal(markGroupMessageDeleted(db, GROUP, "m1", 3000), false);
    const row = db.prepare("SELECT text, deleted_at FROM chat_log WHERE msg_id = 'm1'").get();
    assert.equal(row.text, "[deleted message]");
    assert.equal(row.deleted_at, 2000);
    assert.equal(recordGroupSignal(db, { chatJid: GROUP, kind: "reaction", emoji: "🔥" }, 4000), true);
    assert.equal(recordGroupSignal(db, { chatJid: GROUP, kind: "nonsense" }, 5000), false);
    assert.equal(recordGroupSignal(db, { chatJid: "not-a-group", kind: "reaction" }, 5000), false);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM group_signals").get().n, 1);
  });
});

test("stop and forget are a member's choice, and forgetting removes their facts and turns", async () => {
  await withDb((db) => {
    assert.equal(setGroupOptout(db, { chatJid: GROUP, memberJid: SAM, stopReplies: true, noMemory: true }, 1000), true);
    assert.equal(optoutFor(db, GROUP, SAM).stop_replies, 1);
    assert.equal(optoutFor(db, GROUP, SAM).no_memory, 1);
    assert.equal(optoutFor(db, GROUP, TUNDE), null);
    db.prepare("INSERT INTO people_facts(chat_jid, jid, fact, created_at) VALUES (?, ?, 'likes tea', 1000)").run(GROUP, SAM);
    db.prepare("INSERT INTO guest_log(jid, chat_jid, role, text, ts) VALUES (?, ?, 'guest', 'hello', 1000)").run(SAM, GROUP);
    db.prepare("INSERT INTO guest_log(jid, chat_jid, role, text, ts) VALUES (?, ?, 'guest', 'other', 1000)").run(TUNDE, GROUP);
    assert.deepEqual(forgetGroupMember(db, { chatJid: GROUP, memberJid: SAM }), { facts: 1, turns: 1 });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM people_facts").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM guest_log").get().n, 1);
  });
});

test("the outbound ledger counts what she sent, by member and kind, without the words", async () => {
  await withDb((db) => {
    recordGroupOutbound(db, { chatJid: GROUP, memberJid: SAM, kind: "reply", modelBacked: true }, 1000);
    recordGroupOutbound(db, { chatJid: GROUP, memberJid: SAM, kind: "cooldown" }, 2000);
    recordGroupOutbound(db, { chatJid: GROUP, memberJid: TUNDE, kind: "reply", modelBacked: true }, 3000);
    recordGroupOutbound(db, { chatJid: GROUP, kind: "unsolicited_reply" }, 4000);
    assert.equal(countGroupOutbound(db, { chatJid: GROUP }), 4);
    assert.equal(countGroupOutbound(db, { chatJid: GROUP, memberJid: SAM }), 2);
    assert.equal(countGroupOutbound(db, { chatJid: GROUP, kinds: ["reply"], since: 2000 }), 1);
    assert.equal(countGroupOutbound(db, { chatJid: GROUP, memberJid: SAM, kinds: ["reply"] }), 1);
    assert.equal(recordGroupOutbound(db, { chatJid: GROUP, kind: "shout" }), false);
    const columns = db.prepare("PRAGMA table_info(group_outbound)").all().map((column) => column.name);
    assert.equal(columns.includes("text"), false);
  });
});
