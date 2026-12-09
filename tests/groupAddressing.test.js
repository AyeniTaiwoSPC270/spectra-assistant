import test from "node:test";
import assert from "node:assert/strict";
import { openSpectraDb } from "../lib/spectra/db.js";
import { addressedToHer, namedOrMentioned } from "../lib/spectra/ownerIdentity.js";
import {
  leaveGroupIntent,
  quietGroupIntent,
  markGroupLeft,
  reconcileLeftGroups,
  selfRemovedFrom,
} from "../lib/spectra/groupLeaving.js";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const sock = { user: { id: "2348000000000:1@s.whatsapp.net", lid: "29584456204522:2@lid" } };
const HER = "29584456204522@lid";
const OTHER = "13490760749203@lid";

function say(text, { mention = [], replyTo = null } = {}) {
  return {
    key: { remoteJid: "120363422711862513@g.us", participant: OTHER },
    message: {
      extendedTextMessage: {
        text,
        contextInfo: { mentionedJid: mention, ...(replyTo ? { participant: replyTo, stanzaId: "X" } : {}) },
      },
    },
  };
}
const addressed = (text, opts) => addressedToHer(sock, say(text, opts), text);
const called = (text, opts) => namedOrMentioned(sock, say(text, opts), text);

test("a tag, a vocative name, or a reply to her is an invitation", () => {
  assert.equal(addressed("what do you think", { mention: [HER] }), true);
  assert.equal(addressed("Spectra do you love him"), true);
  assert.equal(addressed("Ok spectra leave this group"), true);
  assert.equal(addressed("Use mellow tools spectra gimme the clip"), true);
  assert.equal(addressed("lol true", { replyTo: HER }), true);
  assert.equal(addressed("Spectra tell him he is wrong", { mention: [OTHER] }), true);
  assert.equal(addressed("hey @29584456204522 and @13490760749203", { mention: [HER, OTHER] }), true);
});

test("talking about her, about the owner, or to someone else is not an invitation", () => {
  // Every one of these was answered in a real group.
  assert.equal(addressed("@13490760749203, no argue with Spectra here oo.", { mention: [OTHER] }), false);
  assert.equal(addressed("Another L for spectra bot"), false);
  assert.equal(addressed("Not the first time. She roasts Taiwo, her creator, more."), false);
  assert.equal(addressed("Nexus glaze me"), false);
  assert.equal(addressed("I think Specstar is cool"), false);
  assert.equal(addressed("Tell Specstar27 I said hi"), false);
  assert.equal(addressed("your spectra is dumb"), false);
  assert.equal(addressed("Spectra is useless"), false);
});

test("a reply to her that tags somebody else is meant for that person", () => {
  assert.equal(addressed("@13490760749203 you hear that", { mention: [OTHER], replyTo: HER }), false);
  assert.equal(called("@13490760749203 you hear that", { mention: [OTHER], replyTo: HER }), false);
});

test("namedOrMentioned is the strong form and ignores a bare reply", () => {
  assert.equal(called("lol true", { replyTo: HER }), false);
  assert.equal(called("Spectra what", {}), true);
  assert.equal(called("hi", { mention: [HER] }), true);
});

test("leaving is understood when it is aimed at her, and only then", () => {
  for (const yes of [
    "Leave this group",
    "Spectra leave this group",
    "Ok spectra leave this group",
    "Leave group na",
    "Baba comot group",
    "Get out of the group since u no fee glaze me",
    "@29584456204522 I order u to leave this group",
    "Leave the group na 😭😭 abeg let's not start this night",
    "U have a command that can leave groups use it",
    "comot",
  ])
    assert.equal(leaveGroupIntent(yes), true, yes);
  for (const no of [
    "Tell Nat to leave the group",
    "Don't leave the group",
    "Nat should leave this group",
    "I will leave this group tomorrow",
    "leave me alone",
    "Spectra, don't leave",
    "she can leave the group later",
    "what does leave group mean",
  ])
    assert.equal(leaveGroupIntent(no), false, no);
});

test("being told to be quiet is understood, an ordinary sentence is not", () => {
  for (const yes of ["Silence please", "Don't say anything on this group again", "stay quiet", "Keep quiet here", "be silent"])
    assert.equal(quietGroupIntent(yes), true, yes);
  for (const no of ["why are you so quiet", "the group is quiet today", "say something", "Shut up E no easy"])
    assert.equal(quietGroupIntent(no), false, no);
});

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-left-"));
  const db = openSpectraDb(path.join(dir, "t.db"));
  try {
    return run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
function addGroup(db, jid, label) {
  db.prepare("INSERT INTO chat_access(jid,label,can_read,can_send,retention_days,updated_at) VALUES (?,?,1,1,30,1)").run(jid, label);
}

test("a group she left is switched off, remembered, and reported once", () =>
  withDb((db) => {
    addGroup(db, "1@g.us", "Alpha");
    const first = markGroupLeft(db, "1@g.us", { reason: "owner_asked", now: 5 });
    assert.equal(first.label, "Alpha");
    const row = db.prepare("SELECT can_read,can_send FROM chat_access WHERE jid='1@g.us'").get();
    assert.deepEqual({ ...row }, { can_read: 0, can_send: 0 });
    assert.ok(db.prepare("SELECT value FROM state WHERE key='group_left:1@g.us'").get());
    assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE event='group_left'").get().n, 1);
    assert.equal(markGroupLeft(db, "1@g.us", { reason: "again", now: 6 }), null, "already off, nothing to report");
  }));

test("reconcile finds groups she is no longer in, and never trusts an unreadable list", () =>
  withDb((db) => {
    addGroup(db, "1@g.us", "Alpha");
    addGroup(db, "2@g.us", "Beta");
    assert.deepEqual(reconcileLeftGroups(db, null, { now: 9 }), [], "unknown is not left");
    assert.deepEqual(reconcileLeftGroups(db, [], { now: 9 }), [], "an empty list is not trusted");
    const gone = reconcileLeftGroups(db, ["2@g.us"], { now: 10 });
    assert.deepEqual(gone.map((g) => g.jid), ["1@g.us"]);
    assert.equal(db.prepare("SELECT can_read FROM chat_access WHERE jid='2@g.us'").get().can_read, 1);
  }));

test("a removal that names her own account is recognised", () => {
  assert.equal(selfRemovedFrom(sock, { action: "remove", participants: ["29584456204522@lid"] }), true);
  assert.equal(selfRemovedFrom(sock, { action: "remove", participants: [{ id: "2348000000000@s.whatsapp.net" }] }), true);
  assert.equal(selfRemovedFrom(sock, { action: "remove", participants: ["999@lid"] }), false);
  assert.equal(selfRemovedFrom(sock, { action: "add", participants: ["29584456204522@lid"] }), false);
});

import { initSpectra, onWhatsAppMessage, onWhatsAppGroupUpdate } from "../lib/spectra/index.js";

const OWNER = "2348029061967@s.whatsapp.net";
const GROUP = "120363@g.us";

async function withRuntime(run, { leaveFails = false } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-leave-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const left = [];
  const realSock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async groupMetadata(jid) {
      return { id: jid, subject: "Invincible" };
    },
    async groupLeave(jid) {
      if (leaveFails) throw new Error("forbidden");
      left.push(jid);
    },
    async groupFetchAllParticipating() {
      return { "other@g.us": {} };
    },
    async sendMessage(to, content) {
      sent.push({ to, text: content.text });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock: realSock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate() {
        throw new Error("leaving a group is not a model turn");
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    db.prepare("INSERT INTO chat_access(jid,label,can_read,can_send,retention_days,updated_at) VALUES (?,?,1,1,30,1)").run(GROUP, "Invincible");
    await run({ db, runtime, sock: realSock, sent, left });
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const ownerSays = (sock, text, id) =>
  onWhatsAppMessage(sock, {
    key: { id, fromMe: false, remoteJid: GROUP, participant: OWNER },
    pushName: "Owner",
    message: { extendedTextMessage: { text } },
  });

test("when he tells her to leave a group, she says goodbye once, leaves, and switches it off", () =>
  withRuntime(async ({ db, sock, sent, left }) => {
    // Untagged and without her name: this is the exact phrasing that got six refusals.
    await ownerSays(sock, "Leave this group", "leave-1");
    assert.deepEqual(left, [GROUP], "she actually left");
    assert.equal(sent.filter((m) => m.to === GROUP).length, 1, "one goodbye, no argument");
    const row = db.prepare("SELECT can_read, can_send FROM chat_access WHERE jid = ?").get(GROUP);
    assert.deepEqual({ ...row }, { can_read: 0, can_send: 0 });
    assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE event='group_left'").get().n, 1);
  }));

test("if WhatsApp refuses the leave, the group stays on and he is told plainly", () =>
  withRuntime(
    async ({ db, sock }) => {
      await ownerSays(sock, "Spectra leave this group", "leave-2");
      assert.equal(db.prepare("SELECT can_read FROM chat_access WHERE jid = ?").get(GROUP).can_read, 1);
      assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE event='group_leave_failed'").get().n, 1);
    },
    { leaveFails: true },
  ));

test("being told to be quiet really mutes the group, and enabling it lifts the mute", () =>
  withRuntime(async ({ db, sock }) => {
    await ownerSays(sock, "Spectra stay quiet", "quiet-1");
    assert.equal(db.prepare("SELECT group_muted FROM chat_access WHERE jid = ?").get(GROUP).group_muted, 1);
    await ownerSays(sock, "enable this group", "quiet-2");
    assert.equal(db.prepare("SELECT group_muted FROM chat_access WHERE jid = ?").get(GROUP).group_muted, 0);
  }));

test("being removed from a group is noticed and switches it off", () =>
  withRuntime(async ({ db, sock }) => {
    assert.equal(await onWhatsAppGroupUpdate(sock, { id: GROUP, action: "remove", participants: ["29584456204522@lid"] }), true);
    assert.equal(db.prepare("SELECT can_read FROM chat_access WHERE jid = ?").get(GROUP).can_read, 0);
    // Somebody else being removed changes nothing.
    db.prepare("UPDATE chat_access SET can_read = 1, can_send = 1 WHERE jid = ?").run(GROUP);
    assert.equal(await onWhatsAppGroupUpdate(sock, { id: GROUP, action: "remove", participants: ["999@lid"] }), false);
    assert.equal(db.prepare("SELECT can_read FROM chat_access WHERE jid = ?").get(GROUP).can_read, 1);
  }));

test("a group that is missing from WhatsApp's list is found on reconnect", () =>
  withRuntime(async ({ db, runtime }) => {
    assert.equal(await runtime.reconcileGroups(), 1);
    assert.equal(db.prepare("SELECT can_read FROM chat_access WHERE jid = ?").get(GROUP).can_read, 0);
  }));
