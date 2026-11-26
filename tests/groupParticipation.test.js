import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  DEFAULT_GROUP_LEVEL,
  GROUP_LIMIT_LINE,
  cooldownLineAllowed,
  groupGateConfigured,
  groupSettings,
  setGroupAmbient,
  setGroupDigest,
  setGroupLevel,
  setGroupMuted,
  setGroupReactions,
  shouldSpeakInGroup,
  taggedLimitReason,
  unpromptedDelayMs,
  unsolicitedLimitReason,
} from "../lib/spectra/groupParticipation.js";
import { countGroupOutbound, recordGroupOutbound } from "../lib/spectra/groupStore.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-group-participation-test-"));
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
const NOW = 10_000_000;

function allow(db, jid = GROUP) {
  db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, 'Crew', 1, 1, 30, 1)")
    .run(jid);
}

test("a group starts responsive and only the owner's settings move it", async () => {
  await withDb((db) => {
    allow(db);
    assert.equal(groupSettings(db, GROUP).level, DEFAULT_GROUP_LEVEL);
    assert.equal(groupSettings(db, GROUP).ambient, false);
    assert.equal(setGroupLevel(db, GROUP, "social", NOW), true);
    assert.equal(groupSettings(db, GROUP).level, "social");
    assert.equal(setGroupAmbient(db, GROUP, true, NOW), true);
    assert.equal(groupSettings(db, GROUP).ambient, true);
    assert.equal(setGroupMuted(db, GROUP, true, NOW), true);
    assert.equal(groupSettings(db, GROUP).muted, true);
    assert.equal(setGroupReactions(db, GROUP, false, NOW), true);
    assert.equal(groupSettings(db, GROUP).reactions, false);
    assert.equal(setGroupDigest(db, GROUP, true, NOW), true);
    assert.equal(groupSettings(db, GROUP).digest, true);
    // Silent closes the ambient lane with it.
    setGroupLevel(db, GROUP, "silent", NOW);
    assert.equal(groupSettings(db, GROUP).ambient, false);
    assert.equal(setGroupLevel(db, GROUP, "loud", NOW), false);
    assert.equal(setGroupLevel(db, "not-a-group", "social", NOW), false);
  });
});

test("a member gets fifteen answers an hour, the room thirty, then one flat line", async () => {
  await withDb((db) => {
    allow(db);
    for (let index = 0; index < 15; index += 1)
      recordGroupOutbound(db, { chatJid: GROUP, memberJid: SAM, kind: "reply" }, NOW - 1000 - index);
    assert.equal(taggedLimitReason(db, { chatJid: GROUP, memberJid: SAM, now: NOW }), "member_hour");
    assert.equal(cooldownLineAllowed(db, { chatJid: GROUP, memberJid: SAM, now: NOW }), true);
    recordGroupOutbound(db, { chatJid: GROUP, memberJid: SAM, kind: "cooldown" }, NOW);
    assert.equal(cooldownLineAllowed(db, { chatJid: GROUP, memberJid: SAM, now: NOW + 1 }), false);
    assert.equal(GROUP_LIMIT_LINE.length > 0, true);

    // Another member is still under their own cap, but the room's 30 is close.
    for (let index = 0; index < 15; index += 1)
      recordGroupOutbound(db, { chatJid: GROUP, memberJid: "2348000000002@s.whatsapp.net", kind: "reply" }, NOW - 500);
    assert.equal(
      taggedLimitReason(db, { chatJid: GROUP, memberJid: "2348000000003@s.whatsapp.net", now: NOW }),
      "group_hour",
    );
    // An old hour does not count against today's room cap.
    assert.equal(
      taggedLimitReason(db, { chatJid: GROUP, memberJid: SAM, now: NOW + 2 * 60 * 60_000 }),
      null,
    );
  });
});

test("unprompted speech needs a social level, the flag, a gap and the caps", async () => {
  await withDb((db) => {
    allow(db);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), "level");
    setGroupLevel(db, GROUP, "social", NOW);
    setGroupAmbient(db, GROUP, true, NOW);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), null);
    recordGroupOutbound(db, { chatJid: GROUP, kind: "reply" }, NOW - 1000);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), "gap");
    recordGroupOutbound(db, { chatJid: GROUP, kind: "unsolicited_reply" }, NOW - 20 * 60_000);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), "cooldown");
    recordGroupOutbound(db, { chatJid: GROUP, kind: "unsolicited_reply" }, NOW - 16 * 60_000);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), "cooldown");
    // Outside the cooldown and the gap, one line is in the way of nothing.
    db.prepare("DELETE FROM group_outbound").run();
    recordGroupOutbound(db, { chatJid: GROUP, kind: "unsolicited_reply" }, NOW - 40 * 60_000);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), null);
    recordGroupOutbound(db, { chatJid: GROUP, kind: "unsolicited_reply" }, NOW - 35 * 60_000);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), "hour_cap");
    setGroupMuted(db, GROUP, true, NOW);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), "muted");
    setGroupMuted(db, GROUP, false, NOW);
    setGroupLevel(db, GROUP, "responsive", NOW);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), "level");
    setGroupLevel(db, GROUP, "active", NOW);
    setGroupAmbient(db, GROUP, true, NOW);
    db.prepare("UPDATE group_outbound SET ts = ?").run(NOW - 3 * 60 * 60_000);
    for (let index = 0; index < 8; index += 1)
      recordGroupOutbound(db, { chatJid: GROUP, kind: "unsolicited_reply" }, NOW - 2 * 60 * 60_000 - index);
    assert.equal(unsolicitedLimitReason(db, { chatJid: GROUP, now: NOW }), "day_cap");
  });
});

test("the gate speaks only above the confidence line, and never without a route", async () => {
  await withDb(async (db) => {
    allow(db);
    let calls = 0;
    const provider = {
      async generate() {
        calls += 1;
        return { text: JSON.stringify({ speak: true, confidence: 0.9, reason: "answers a question" }) };
      },
    };
    const noRoute = await shouldSpeakInGroup({ db, provider, env: {}, chatJid: GROUP, text: "anyone?" });
    assert.equal(noRoute.speak, false);
    assert.equal(noRoute.reason, "no_route");
    assert.equal(calls, 0);
    assert.equal(groupGateConfigured(db, {}), false);
    assert.equal(groupGateConfigured(db, { SPECTRA_ROUTE_CHAT: "a/b" }), true);
    const spoken = await shouldSpeakInGroup({
      db,
      provider,
      env: { SPECTRA_ROUTE_GROUP: "a/b" },
      chatJid: GROUP,
      text: "does anybody know the time?",
      senderName: "Sam",
    });
    assert.equal(spoken.speak, true);
    assert.equal(spoken.confidence, 0.9);

    const low = await shouldSpeakInGroup({
      db,
      provider: { generate: async () => ({ text: JSON.stringify({ speak: true, confidence: 0.4 }) }) },
      env: { SPECTRA_ROUTE_GROUP: "a/b" },
      chatJid: GROUP,
      text: "hmm",
    });
    assert.equal(low.speak, false);
    assert.equal(low.reason, "low_confidence");

    const broken = await shouldSpeakInGroup({
      db,
      provider: { generate: async () => ({ text: "not json" }) },
      env: { SPECTRA_ROUTE_GROUP: "a/b" },
      chatJid: GROUP,
      text: "hmm",
    });
    assert.equal(broken.reason, "invalid_output");

    const timedOut = await shouldSpeakInGroup({
      db,
      provider: { generate: () => new Promise(() => {}) },
      env: { SPECTRA_ROUTE_GROUP: "a/b" },
      chatJid: GROUP,
      text: "hmm",
      timeoutMs: 30,
    });
    assert.equal(timedOut.speak, false);
    assert.equal(timedOut.reason, "timeout");
  });
});

test("an unprompted line pauses between three and eight seconds", () => {
  assert.equal(unpromptedDelayMs(() => 0), 3000);
  assert.equal(unpromptedDelayMs(() => 1), 8000);
  const middle = unpromptedDelayMs(() => 0.5);
  assert.ok(middle >= 3000 && middle <= 8000);
});

test("the owner can list and change a group without a model call", async () => {
  await withDb(async (db) => {
    allow(db);
    const list = await handleDirectCommand({
      command: "group",
      args: ["list"],
      db,
      now: NOW,
      timezone: "Africa/Lagos",
      transport: "telegram",
    });
    assert.match(list, /responsive/);
    const level = await handleDirectCommand({
      command: "group",
      args: ["level", GROUP, "social"],
      db,
      now: NOW,
      timezone: "Africa/Lagos",
      transport: "telegram",
    });
    assert.match(level, /now social/);
    assert.equal(groupSettings(db, GROUP).level, "social");
    const ambient = await handleDirectCommand({
      command: "group",
      args: ["ambient", GROUP, "on"],
      db,
      now: NOW,
      timezone: "Africa/Lagos",
      transport: "telegram",
    });
    assert.match(ambient, /Ambient speech is on/);
    assert.equal(groupSettings(db, GROUP).ambient, true);
    const mute = await handleDirectCommand({
      command: "group",
      args: ["mute", GROUP, "on"],
      db,
      now: NOW,
      timezone: "Africa/Lagos",
      transport: "telegram",
    });
    assert.match(mute, /Mute is on/);
    assert.equal(countGroupOutbound(db, { chatJid: GROUP }), 0);
    const purge = await handleDirectCommand({
      command: "group",
      args: ["purge", GROUP],
      db,
      now: NOW,
      timezone: "Africa/Lagos",
      transport: "telegram",
    });
    assert.match(purge, /Purged/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chat_access WHERE jid = ?").get(GROUP).n, 1);
  });
});
