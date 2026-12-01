import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  buildGroupContext,
  getGroupProfile,
  getGroupSummary,
  groupCatchup,
  groupMemberPhones,
  groupSummaryConfigured,
  maybeSummarizeGroups,
  pendingGroupNotes,
  reviewGroupNote,
  saveGroupProfile,
  summarizeGroup,
} from "../lib/spectra/groupContext.js";
import { chat } from "../lib/spectra/brain.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-group-context-test-"));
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

function allow(db, jid, days = 30) {
  db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, 'Crew', 1, 1, ?, 1)")
    .run(jid, days);
}

function say(db, text, ts) {
  db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts, msg_id) VALUES (?, ?, 'Sam', ?, ?, ?)")
    .run(GROUP, SAM, text, ts, `m-${ts}`);
}

test("the group profile is the room's own words, not the owner's", async () => {
  await withDb((db) => {
    assert.equal(saveGroupProfile(db, { chatJid: GROUP, subject: "Crew", description: "Saturday football" }, 10), true);
    assert.deepEqual(getGroupProfile(db, GROUP), {
      subject: "Crew",
      description: "Saturday football",
      source_text: "Crew\n\nSaturday football",
    });
    assert.equal(saveGroupProfile(db, { chatJid: "not-a-group", subject: "no" }), false);
  });
});

test("a summary is written once and its notes wait for the owner", async () => {
  await withDb(async (db) => {
    allow(db, GROUP);
    say(db, "we should book the pitch", 1000);
    say(db, "I will call them tomorrow", 2000);
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        const system = request.messages[0].content;
        if (system.includes("JSON array"))
          return { text: JSON.stringify([{ note: "Sam will call about the pitch", kind: "commitment" }]) };
        return { text: "The crew is arranging a pitch; Sam will call." };
      },
    };
    const result = await summarizeGroup({ db, provider, chatJid: GROUP, now: 3000 });
    assert.equal(result.summarized, true);
    assert.equal(result.count, 2);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].task, "summarize");
    assert.equal(requests[0].lane, "untrusted");
    assert.deepEqual(requests[0].tools, []);
    assert.match(requests[0].messages[1].content, /<untrusted>/);
    assert.equal(getGroupSummary(db, GROUP).summary, "The crew is arranging a pitch; Sam will call.");
    const notes = pendingGroupNotes(db, GROUP);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].kind, "commitment");
    assert.equal(reviewGroupNote(db, { id: notes[0].id, status: "approved" }, 4000), true);
    assert.equal(pendingGroupNotes(db, GROUP).length, 0);
    assert.equal(reviewGroupNote(db, { id: notes[0].id, status: "approved" }, 5000), false);
    // Audit rows carry counts, never the room's words.
    const detail = db.prepare("SELECT detail FROM audit_log WHERE event = 'group_summarized'").get().detail;
    assert.equal(detail.includes("book the pitch"), false);
  });
});

test("the summary route comes only from the owner's configuration", async () => {
  await withDb((db) => {
    assert.equal(groupSummaryConfigured(db, {}), false);
    assert.equal(groupSummaryConfigured(db, { SPECTRA_ROUTE_SUMMARIZE: "a/b" }), true);
    db.prepare("INSERT INTO provider_routes(task, models, updated_at) VALUES ('summarize', '[\"a/b\"]', 1)").run();
    assert.equal(groupSummaryConfigured(db, {}), true);
  });
});

test("a group is summarized after forty lines, and catch-up returns summary plus recent lines", async () => {
  await withDb(async (db) => {
    allow(db, GROUP);
    for (let index = 0; index < 40; index += 1) say(db, `line ${index}`, 1000 + index);
    let calls = 0;
    const provider = {
      async generate(request) {
        calls += 1;
        if (request.messages[0].content.includes("JSON array")) return { text: "[]" };
        return { text: "Forty lines about the pitch." };
      },
    };
    const result = await maybeSummarizeGroups({ db, provider, now: () => 5000 });
    assert.equal(result.summarized, 1);
    assert.equal(calls, 2);
    const catchup = groupCatchup(db, { chatJid: GROUP, limit: 5 });
    assert.equal(catchup.summary, "Forty lines about the pitch.");
    assert.equal(catchup.profile, null);
    assert.equal(catchup.lines.length, 5);
  });
});

test("a guest lane gets the room but never the owner's review notes", async () => {
  await withDb((db) => {
    allow(db, GROUP);
    saveGroupProfile(db, { chatJid: GROUP, subject: "Crew", description: "Saturday football" }, 1);
    say(db, "hello", 1000);
    db.prepare("INSERT INTO group_notes(chat_jid, note, kind, created_at) VALUES (?, 'private owner note', 'note', 1)").run(GROUP);
    const guest = buildGroupContext(db, { chatJid: GROUP, forOwner: false });
    assert.equal(guest.profile.subject, "Crew");
    assert.equal(guest.notes.length, 0);
    assert.equal(guest.lines.length, 1);
    const owner = buildGroupContext(db, { chatJid: GROUP, forOwner: true });
    assert.equal(owner.notes.length, 1);
  });
});

test("his own lines in the room are labelled as the owner's, whatever the room calls him", async () => {
  const previous = process.env.OWNER_WHATSAPP_NUMBERS;
  process.env.OWNER_WHATSAPP_NUMBERS = "2348029061967";
  try {
    await withDb(async (db) => {
      const lid = "13490760749203@lid";
      const phone = "2348029061967@s.whatsapp.net";
      allow(db, GROUP);
      db.prepare(
        "INSERT INTO group_members(chat_jid, member_jid, member_alt_jid, phone_jid, display_name, first_seen, last_seen, role) VALUES (?, ?, ?, ?, 'Specstar27', 1, 1, 'admin')",
      ).run(GROUP, lid, phone, phone);
      db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts, msg_id) VALUES (?, ?, 'Specstar27', 'tag everyone', 1000, 'm-1')").run(GROUP, lid);
      say(db, "Glory be to God", 1100);
      assert.equal(groupMemberPhones(db, GROUP).get(lid), "2348029061967");
      const requests = [];
      const provider = {
        async generate(request) {
          requests.push(request);
          return { text: "On it." };
        },
      };
      await chat({
        text: "Spectra tag everyone in this group",
        transport: "whatsapp",
        db,
        provider,
        now: () => 2000,
        ownerGroup: { chatJid: GROUP, groupName: "Crew" },
        channels: { whatsapp: { self: "2348000000000" } },
      });
      const transcript = requests[0].messages.map((message) => message.content).join("\n");
      assert.match(transcript, /him — the owner \(Specstar27\): tag everyone/);
      assert.match(transcript, /Sam: Glory be to God/);
      // The history block inside the system prompt is written by a different function
      // than the conversation itself, and it once kept the room's plain name for him.
      const system = requests[0].messages[0].content;
      assert.match(system, /him — the owner \(Specstar27\): tag everyone/);
      assert.doesNotMatch(system, /"\[\d\d \w\w\w \d\d:\d\d\] Specstar27: tag everyone"/);
      // And the turn he is answering is labelled as his, not left bare.
      assert.match(requests[0].messages.at(-1).content, /^him — the owner: Spectra tag everyone in this group/);
    });
  } finally {
    if (previous === undefined) delete process.env.OWNER_WHATSAPP_NUMBERS;
    else process.env.OWNER_WHATSAPP_NUMBERS = previous;
  }
});

test("his group turn has the room and none of his private context", async () => {
  await withDb(async (db) => {
    allow(db, GROUP);
    saveGroupProfile(db, { chatJid: GROUP, subject: "Crew", description: "Saturday football" }, 1);
    say(db, "the pitch is booked", 1000);
    db.prepare("INSERT INTO memories(content, kind, tags, created_at, updated_at) VALUES ('PRIVATE-MEMORY', 'fact', '[]', 1, 1)").run();
    db.prepare("INSERT INTO memories(content, kind, tags, created_at, updated_at) VALUES ('PRIVATE-PROFILE', 'profile', '[]', 1, 1)").run();
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        return { text: "Booked, then." };
      },
    };
    const response = await chat({
      text: "did we get the pitch?",
      transport: "whatsapp",
      db,
      provider,
      now: () => 2000,
      ownerGroup: { chatJid: GROUP, groupName: "Crew" },
      channels: { whatsapp: { self: "2348000000000" } },
    });
    assert.equal(response.text, "Booked, then.");
    const system = requests[0].messages[0].content;
    assert.match(system, /Crew/);
    assert.match(system, /Saturday football/);
    assert.match(system, /the pitch is booked/);
    assert.doesNotMatch(system, /PRIVATE-MEMORY/);
    assert.doesNotMatch(system, /PRIVATE-PROFILE/);
    assert.match(system, /no private memories, no mailbox, no calendar/);
    assert.doesNotMatch(system, /memories:/);
    assert.equal(response.actions.length, 0);
  });
});
