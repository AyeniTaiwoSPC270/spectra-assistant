import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { createGuestTools } from "../lib/spectra/guestTools.js";
import {
  findGuestByName,
  guestStatus,
  guestThread,
  isGuestBlocked,
  openGuestRequest,
  rememberGuestTurn,
  setGuestStatus,
} from "../lib/spectra/guestAccess.js";
import { recordOwnMessage } from "../lib/spectra/chatAccess.js";
import { createWhatsAppTransport } from "../lib/spectra/transports/whatsapp.js";
import { initSpectra, onWhatsAppCall, onWhatsAppMessage } from "../lib/spectra/index.js";
import { BLOCKED_REFUSAL, pendingGuestRequests } from "../lib/spectra/guestAccess.js";
import { createProvider } from "../lib/spectra/providers/index.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-guests-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const GROUP = "120363@g.us";
const OTHER_GROUP = "999@g.us";
const TUNDE = "2348033334444@s.whatsapp.net";

function allowGroup(db, jid) {
  db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, 1, 1, 30, ?)").run(
    jid,
    "Ayeni test group",
    1,
  );
}

test("one refusal, one group: the same person is still answered in another group", async () => {
  await withDb((db) => {
    assert.equal(guestStatus(db, GROUP, TUNDE), null);
    setGuestStatus(db, { chatJid: GROUP, jid: TUNDE, status: "blocked", label: "Tunde" }, 10);
    assert.equal(isGuestBlocked(db, GROUP, TUNDE), true);
    // A phone number, a JID and a LID all name the same person.
    assert.equal(isGuestBlocked(db, GROUP, "+234 803 333 4444"), true);
    assert.equal(isGuestBlocked(db, OTHER_GROUP, TUNDE), false);
    assert.equal(isGuestBlocked(db, GROUP, "2348000000000@s.whatsapp.net"), false);
  });
});

test("a name he says is found in what the group already said, and two matches are a question", async () => {
  await withDb((db) => {
    allowGroup(db, GROUP);
    const insert = db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts) VALUES (?, ?, ?, ?, ?)");
    insert.run(GROUP, TUNDE, "Tunde", "morning", 1);
    insert.run(GROUP, "2348055556666@s.whatsapp.net", "Tunde B", "morning", 2);
    insert.run(GROUP, "2348077778888@s.whatsapp.net", "Sam", "morning", 3);

    const single = findGuestByName(db, { name: "Sam", chatJid: GROUP });
    assert.deepEqual(single, { ok: true, jid: "2348077778888@s.whatsapp.net", name: "Sam" });

    const both = findGuestByName(db, { name: "tunde", chatJid: GROUP });
    assert.equal(both.ok, false);
    assert.equal(both.code, "PERSON_AMBIGUOUS");
    assert.equal(both.matches.length, 2);
  });
});

test("replying to somebody's message names them, so the owner never has to type a number", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    const turn = {
      message: {
        key: { remoteJid: GROUP, participant: "2348029061967@s.whatsapp.net" },
        message: { extendedTextMessage: { text: "mute him", contextInfo: { participant: TUNDE } } },
      },
    };
    const tools = createGuestTools({ db, currentTurn: () => turn, now: () => 100 });

    const blocked = await tools.execute("block_guest", { person: "him" });
    assert.equal(blocked.ok, true);
    assert.match(blocked.confirmation, /Blocked .*2348033334444/);
    assert.equal(isGuestBlocked(db, GROUP, TUNDE), true);

    const listed = await tools.execute("list_guests", {});
    assert.equal(listed.guests.length, 1);
    assert.equal(listed.guests[0].status, "blocked");
    assert.equal(listed.guests[0].where, "Ayeni test group");

    const allowed = await tools.execute("unblock_guest", {});
    assert.equal(allowed.ok, true);
    assert.equal(isGuestBlocked(db, GROUP, TUNDE), false);
  });
});

test("she can name the groups she is switched on in, and everyone he has decided about", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, 1, 1, 30, ?)").run(
      OTHER_GROUP,
      "Quiet group",
      1,
    );
    setGuestStatus(db, { chatJid: GROUP, jid: TUNDE, status: "blocked", label: "Tunde" }, 10);
    setGuestStatus(db, { chatJid: GROUP, jid: "2348066667777@s.whatsapp.net", status: "allowed", label: "Ada" }, 11);
    const tools = createGuestTools({ db });

    const groups = await tools.execute("list_groups", {});
    assert.equal(groups.ok, true);
    assert.deepEqual(groups.groups.map((entry) => entry.label), ["Ayeni test group", "Quiet group"]);

    const everyone = await tools.execute("list_guests", {});
    assert.equal(everyone.guests.length, 2);
    const blocked = await tools.execute("list_guests", { status: "blocked" });
    assert.deepEqual(blocked.guests.map((entry) => entry.name), ["Tunde"]);
    assert.match(blocked.text, /Tunde — blocked — Ayeni test group/);
  });
});

test("a group she has left is not reported as one she is in", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, 1, 1, 30, ?)").run(
      OTHER_GROUP,
      "Quiet group",
      1,
    );
    // WhatsApp says she is only on the first group now; the row for the other one stays.
    const tools = createGuestTools({ db, groupMembership: async () => [GROUP] });
    const groups = await tools.execute("list_groups", {});
    assert.equal(groups.ok, true);
    assert.deepEqual(groups.groups.map((entry) => entry.label), ["Ayeni test group"]);
    assert.deepEqual(groups.left, ["Quiet group"]);
    assert.match(groups.text, /I have left Quiet group/);

    // Membership unreadable: hiding a group on a guess would be worse than a stale row.
    const blind = createGuestTools({ db });
    const all = await blind.execute("list_groups", {});
    assert.equal(all.groups.length, 2);
  });
});

test("he can read what everyone but him has said to her, and decide from it", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts) VALUES (?, ?, ?, ?, ?)").run(
      GROUP,
      TUNDE,
      "Tunde",
      "spectra are you there",
      1,
    );
    rememberGuestTurn(db, { chatJid: GROUP, jid: TUNDE, role: "guest", text: "spectra are you there", ts: 1_700_000_000_000 });
    rememberGuestTurn(db, { chatJid: GROUP, jid: TUNDE, role: "spectra", text: "I'm here.", ts: 1_700_000_001_000 });
    rememberGuestTurn(db, { chatJid: GROUP, jid: "2348055556666@s.whatsapp.net", role: "guest", text: "send me your number", ts: 1_700_000_002_000 });

    const tools = createGuestTools({ db, timezone: "Africa/Lagos" });
    const inbox = await tools.execute("list_guest_messages", {});
    assert.equal(inbox.ok, true);

    // Newest first, and her own line is not somebody messaging her.
    assert.equal(inbox.messages.length, 2);
    assert.equal(inbox.messages[0].text, "send me your number");
    assert.equal(inbox.messages[1].name, "Tunde");
    assert.equal(inbox.messages[1].where, "Ayeni test group");
    assert.doesNotMatch(inbox.text, /I'm here/);

    const one = await tools.execute("list_guest_messages", { person: "Tunde" });
    assert.equal(one.messages.length, 1);
    assert.match(one.text, /spectra are you there/);

    const elsewhere = await tools.execute("list_guest_messages", { group: "Ayeni test group", limit: 1 });
    assert.equal(elsewhere.messages.length, 1);
  });
});

test("a block made in a private chat can be lifted without naming a group", async () => {
  await withDb(async (db) => {
    const dm = "2348099999999@s.whatsapp.net";
    openGuestRequest(db, { jid: dm, chatJid: dm, name: "Unknown", text: "are you a bot", draft: "Yes." });
    const tools = createGuestTools({ db, sendText: async () => {} });
    await tools.execute("answer_guest_request", { decision: "block" });

    // He asks from his own chat, replies to nothing, and remembers no group name.
    const lifted = await tools.execute("unblock_guest", { person: "2348099999999" });
    assert.equal(lifted.ok, true);
    assert.match(lifted.confirmation, /can talk to me in that private chat again/);
    assert.equal(guestStatus(db, dm, dm), "allowed");
  });
});

test("\"unblock him\" lifts the only block on record, with no name and no group", async () => {
  await withDb(async (db) => {
    const dm = "2348088888888@s.whatsapp.net";
    openGuestRequest(db, { jid: dm, chatJid: dm, name: "Unknown", text: "hi", draft: "Hello." });
    const tools = createGuestTools({ db, sendText: async () => {} });
    await tools.execute("answer_guest_request", { decision: "block" });

    // How it actually arrived: a pronoun for the person, and the place mistaken for a group called "private".
    const plainly = await tools.execute("unblock_guest", { group: "private", person: "him" });
    assert.equal(plainly.ok, true);
    assert.match(plainly.confirmation, /can talk to me in that private chat again/);
    assert.equal(guestStatus(db, dm, dm), "allowed");

    // And again by the id she had read off a screen.
    await tools.execute("block_guest", { group: dm, person: dm });
    const byId = await tools.execute("unblock_guest", { group: dm, person: "him" });
    assert.equal(byId.ok, true);

    // And by the name she has on record for him, which no message of his ever taught her.
    await tools.execute("block_guest", { group: dm, person: dm });
    const byName = await tools.execute("unblock_guest", { person: "coursemap" });
    assert.equal(byName.ok, true);
    assert.match(plainly.confirmation, /can talk to me in that private chat again/);
    assert.equal(guestStatus(db, dm, dm), "allowed");
  });
});

test("outside the group she asks which group rather than blocking an innocent one", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    const selfChatTurn = {
      message: { key: { remoteJid: "2349135302482@s.whatsapp.net" }, message: { conversation: "block Tunde" } },
    };
    const tools = createGuestTools({ db, currentTurn: () => selfChatTurn });
    const refused = await tools.execute("block_guest", { person: "2348033334444" });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "GROUP_REQUIRED");

    const named = await tools.execute("block_guest", { person: "2348033334444", group: "Ayeni test group" });
    assert.equal(named.ok, true);
    assert.equal(isGuestBlocked(db, GROUP, TUNDE), true);
  });
});

test("a named member of an enabled group reaches her guest lane, never the owner's", async () => {
  const sock = { user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" } };
  const env = { OWNER_WHATSAPP_NUMBERS: "2348029061967" };
  const transport = createWhatsAppTransport({
    sock,
    sendQueue: { sendText: async () => {} },
    env,
    isGroupAllowed: async (jid) => jid === GROUP,
  });
  const ownerHeard = [];
  const guestHeard = [];
  transport.onOwnerMessage(async (_message, text) => ownerHeard.push(text));
  transport.onGuestMessage(async (_message, text, meta) => guestHeard.push({ text, meta }));

  // The owner, naming her.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g1", fromMe: false, remoteJid: GROUP, participant: "2348029061967@s.whatsapp.net" },
      message: { extendedTextMessage: { text: "Spectra, say hi", contextInfo: {} } },
    }),
    true,
  );
  // A member, naming her.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g2", fromMe: false, remoteJid: GROUP, participant: TUNDE },
      pushName: "Tunde",
      message: { extendedTextMessage: { text: "Spectra what's this group about", contextInfo: {} } },
    }),
    true,
  );
  // A member who does not name her: silence.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g3", fromMe: false, remoteJid: GROUP, participant: TUNDE },
      message: { conversation: "anybody there" },
    }),
    false,
  );
  // The owner typing from her own phone in the group is still the owner.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g4", fromMe: true, remoteJid: GROUP },
      message: { extendedTextMessage: { text: "Spectra, say hi", contextInfo: {} } },
    }),
    true,
  );

  assert.deepEqual(ownerHeard, ["Spectra, say hi", "Spectra, say hi"]);
  assert.equal(guestHeard.length, 1);
  assert.equal(guestHeard[0].meta.lane, "guest");
  assert.equal(guestHeard[0].meta.direct, false);
  assert.equal(guestHeard[0].meta.senderJid, TUNDE);
  assert.equal(guestHeard[0].meta.senderName, "Tunde");
});

test("a group's real name comes from WhatsApp, not from a label typed once", async () => {
  let asked = null;
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net" },
    groupMetadata: async (jid) => {
      asked = jid;
      return { subject: "Coursemates 2026" };
    },
  };
  const transport = createWhatsAppTransport({ sock, sendQueue: { sendText: async () => {} }, env: {} });
  assert.equal(await transport.groupSubject(GROUP), "Coursemates 2026");
  assert.equal(asked, GROUP);

  // A person is not a group, so she does not ask WhatsApp for a subject.
  assert.equal(await transport.groupSubject("2348033334444@s.whatsapp.net"), null);

  const broken = createWhatsAppTransport({
    sock: { user: sock.user, groupMetadata: async () => { throw new Error("not a member"); } },
    sendQueue: { sendText: async () => {} },
    env: {},
  });
  assert.equal(await broken.groupSubject(GROUP), null);
});

test("a private stranger is a guest lane turn marked direct, and her own DMs are not", async () => {
  const sock = { user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" } };
  const env = { OWNER_WHATSAPP_NUMBERS: "2348029061967" };
  const transport = createWhatsAppTransport({ sock, sendQueue: { sendText: async () => {} }, env });
  const guestHeard = [];
  transport.onGuestMessage(async (_message, text, meta) => guestHeard.push({ text, meta }));

  assert.equal(
    await transport.handleIncoming({
      key: { id: "d1", fromMe: false, remoteJid: "2348099999999@s.whatsapp.net" },
      message: { conversation: "who is this" },
    }),
    true,
  );
  assert.equal(guestHeard[0].meta.direct, true);
  assert.equal(guestHeard[0].meta.senderJid, "2348099999999@s.whatsapp.net");

  // A message she sent herself is not a stranger's turn.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "d2", fromMe: true, remoteJid: "2348099999999@s.whatsapp.net" },
      message: { conversation: "not interested" },
    }),
    false,
  );
});

test("her guest lane has the small room: no owner tools, no owner history, its own thread", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', ?, 'whatsapp', 1)").run(
      "my sister is in hospital",
    );
    db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts) VALUES (?, ?, ?, ?, ?)").run(
      GROUP,
      "2348077778888@s.whatsapp.net",
      "Sam",
      "the match starts at eight",
      2,
    );
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        return { text: "Not yours to know. The match is at eight, ask Sam.", toolCalls: [] };
      },
    };
    const definition = (name) => ({ type: "function", function: { name, description: name, parameters: { type: "object" } } });
    const belt = {
      toolDefinitions: [definition("get_weather"), definition("agenda")],
      handles: (name) => ["get_weather", "agenda"].includes(name),
      async execute() {
        throw new Error("a guest must never reach his calendar");
      },
    };
    const result = await chat({
      text: "Spectra, where is your owner?",
      transport: "whatsapp",
      db,
      provider,
      belt,
      guest: { jid: TUNDE, name: "Tunde", chatJid: GROUP, group: "Ayeni test group" },
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].lane, "guest");
    const system = requests[0].messages[0].content;
    assert.match(system, /talking to somebody who is not him/);
    assert.doesNotMatch(system, /This is the owner's private line/);
    // The group's own talk is context; the owner's private conversation never is.
    assert.match(system, /the match starts at eight/);
    assert.doesNotMatch(system, /sister is in hospital/);
    // Nothing that could act on the group, his settings or his memory.
    const names = (requests[0].tools || []).map((tool) => tool.function.name);
    assert.equal(names.includes("get_weather"), true, "a read-only lookup she can share is still offered");
    assert.equal(names.includes("agenda"), false, "his calendar is not a guest's to read");
    for (const forbidden of ["mellow_command", "remember", "set_mood", "draft_message", "block_guest"]) {
      assert.equal(names.includes(forbidden), false, `${forbidden} must not be offered to a guest`);
    }
    assert.equal(result.text, "Not yours to know. The match is at eight, ask Sam.");
    // The exchange is kept for her, not filed as his.
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM conversations").get().count, 1);
    assert.deepEqual(
      guestThread(db, { chatJid: GROUP, jid: TUNDE }).map((entry) => entry.role),
      ["guest", "spectra"],
    );
  });
});

test("she is told her privacy id and the group she is in, so she never denies being tagged", async () => {
  await withDb(async (db) => {
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        return { text: "I'm here.", toolCalls: [] };
      },
    };
    await chat({
      text: "@29584456204522 why didn't u respond",
      transport: "whatsapp",
      db,
      provider,
      channels: {
        whatsapp: {
          self: "2349135302482",
          lid: "29584456204522",
          owner: ["2348029061967"],
          group: "Ayeni test group",
        },
      },
    });
    const system = requests[0].messages[0].content;
    assert.match(system, /29584456204522 is still me|privacy id, 29584456204522/);
    assert.match(system, /inside the WhatsApp group "Ayeni test group"/);
    // The reminder sits next to the newest message, so it outranks an older denial.
    const reminder = requests[0].messages.find((entry) => entry.role === "system" && /Capability check/.test(entry.content));
    assert.ok(reminder, "a capability reminder must be present");
    assert.match(reminder.content, /privacy id/);
    assert.match(reminder.content, /Ayeni test group/);
  });
});

test("she is told to teach a forgotten tool from the toolbook, not to refuse", async () => {
  await withDb(async (db) => {
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        return { text: "Here is how.", toolCalls: [] };
      },
    };
    await chat({ text: "i forgot how to use the football tool", transport: "whatsapp", db, provider });
    const reminder = requests[0].messages.find(
      (entry) => entry.role === "system" && /Capability check/.test(entry.content),
    );
    assert.ok(reminder, "a capability reminder must be present");
    assert.match(reminder.content, /lookup_toolbook/);
    assert.match(reminder.content, /teach him/);
  });
});

test("the real provider runs her guest lane, tools and all, while untrusted still forbids them", async () => {
  const seen = [];
  const provider = createProvider({
    env: { SPECTRA_ROUTE_CHAT: "test/model" },
    requestCompletion: async (request) => {
      seen.push(request);
      return { text: "Fine.", toolCalls: [], model: request.model, usage: null };
    },
  });
  const tools = [
    { type: "function", function: { name: "web_search", description: "search", parameters: { type: "object" } } },
  ];
  const result = await provider.generate({
    task: "chat",
    lane: "guest",
    messages: [{ role: "user", content: "who are you" }],
    tools,
    maxTokens: 100,
  });
  assert.equal(result.text, "Fine.");
  assert.equal(seen[0].tools.length, 1, "a guest keeps the read-only tools she was given");
  await assert.rejects(
    provider.generate({ task: "chat", lane: "untrusted", messages: [{ role: "user", content: "x" }], tools }),
    /Tools are forbidden/,
  );
});

test("a guest may ask her to pass a message on, but gets no music and no control", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-guest-powers-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const dm = "2348099999999@s.whatsapp.net";
  setGuestStatus(db, { chatJid: dm, jid: dm, status: "allowed", label: "Nobody" }, 1);
  const requests = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage() {
      return { key: { id: "out" } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate(request) {
        requests.push(request);
        return { text: "Fine.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "guest-powers-1", fromMe: false, remoteJid: dm },
        pushName: "Nobody",
        message: { conversation: "Spectra make me a song" },
      }),
      true,
    );
    const names = (requests[0].tools || []).map((tool) => tool.function.name);
    assert.ok(names.includes("post_message"), "a guest can have a message passed on");
    assert.ok(!names.includes("compose_music"), "music is his alone");
    assert.ok(!names.includes("send_audio"), "voice notes are his alone");
    for (const denied of ["answer_guest_request", "list_guest_messages", "agenda", "mellow_command", "draft_message"])
      assert.ok(!names.includes(denied), `${denied} stays with the owner`);
    // His rule for how she treats them: rude on purpose, short, and a real answer when
    // asked properly. "Roast them" became "a roast is one line" because the register
    // had turned every reply into a lecture with teeth.
    assert.match(requests[0].messages[0].content, /a roast is one line/i);
    assert.match(requests[0].messages[0].content, /one or two sentences/i);
    // An ordinary reply is not a failed track; those rows used to bury the real ones.
    const musicRows = db.prepare("SELECT COUNT(*) c FROM audit_log WHERE event = 'music_failed'").get().c;
    assert.equal(musicRows, 0);
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("in the group she answers a named member, and a blocked one gets the flat line and no model call", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-guest-lane-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  allowGroup(db, GROUP);
  // Migrations left the group readable and writable; that is what her lane needs.
  db.prepare("UPDATE chat_access SET can_read = 1, can_send = 1 WHERE jid = ?").run(GROUP);
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const lanes = [];
  const prompts = [];
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate(request) {
        lanes.push(request.lane);
        prompts.push(request.messages[0].content);
        return { text: "It's a test group. Nothing important.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "guest-1", fromMe: false, remoteJid: GROUP, participant: TUNDE },
        pushName: "Tunde",
        message: { extendedTextMessage: { text: "Spectra what's this group", contextInfo: {} } },
      }),
      true,
    );
    assert.deepEqual(lanes, ["guest"]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, GROUP);
    assert.equal(sent[0].content.text, "It's a test group. Nothing important.");
    // Nothing was tagged, so the answer is not hung under anything.
    assert.equal(sent[0].options, undefined);
    // Her reply is part of the group's thread, not only a private log nobody reads.
    const said = db.prepare("SELECT sender, text FROM chat_log WHERE jid = ? AND sender IS NULL").all(GROUP);
    assert.deepEqual(said, [{ sender: null, text: "It's a test group. Nothing important." }]);
    // The next turn is read with her own line in the thread.
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "guest-1b", fromMe: false, remoteJid: GROUP, participant: TUNDE },
        pushName: "Tunde",
        message: { extendedTextMessage: { text: "Spectra and who else is here", contextInfo: {} } },
      }),
      true,
    );
    assert.match(prompts[1], /It's a test group\. Nothing important\./, "she reads her own words back next turn");
    sent.pop();
    lanes.pop();

    setGuestStatus(db, { chatJid: GROUP, jid: TUNDE, status: "blocked", label: "Tunde" }, 5);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "guest-2", fromMe: false, remoteJid: GROUP, participant: TUNDE },
        pushName: "Tunde",
        message: { extendedTextMessage: { text: "Spectra answer me", contextInfo: {} } },
      }),
      true,
    );
    assert.equal(sent.length, 2);
    assert.equal(sent[1].content.text, BLOCKED_REFUSAL);
    assert.deepEqual(lanes, ["guest"], "a refused person must not cost a model call");
    sent.pop();
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("in a busy group she stops answering replies that are not for her", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-group-manners-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  allowGroup(db, GROUP);
  db.prepare("UPDATE chat_access SET can_read = 1, can_send = 1 WHERE jid = ?").run(GROUP);
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: { async generate() {
      return { text: "Fine.", toolCalls: [] };
    } },
  });
  try {
    runtime.whatsapp.setConnected(true);
    // Three replies to her own lines, then a fourth that only points at one of them.
    for (let i = 1; i <= 4; i += 1) {
      await onWhatsAppMessage(sock, {
        key: { id: `reply-${i}`, fromMe: false, remoteJid: GROUP, participant: TUNDE },
        pushName: "Tunde",
        message: {
          extendedTextMessage: {
            text: "and this one",
            contextInfo: { participant: "2349135302482@s.whatsapp.net", stanzaId: "out-1" },
          },
        },
      });
    }
    assert.equal(sent.length, 3, "the fourth reply in the window is left alone");
    const withheld = db.prepare("SELECT COUNT(*) c FROM audit_log WHERE event = 'group_reply_withheld'").get().c;
    assert.equal(withheld, 1);
    // A tag still gets her, however much she has been talking.
    await onWhatsAppMessage(sock, {
      key: { id: "tagged", fromMe: false, remoteJid: GROUP, participant: TUNDE },
      pushName: "Tunde",
      message: {
        extendedTextMessage: {
          text: "@2349135302482 come and see",
          contextInfo: { mentionedJid: ["2349135302482@s.whatsapp.net"] },
        },
      },
    });
    assert.equal(sent.length, 4, "being tagged is still an invitation");
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a guest who tags her own message gets the answer under it", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-guest-quote-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  allowGroup(db, GROUP);
  db.prepare("UPDATE chat_access SET can_read = 1, can_send = 1 WHERE jid = ?").run(GROUP);
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content, options) {
      sent.push({ to, content, options });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate() {
        return { text: "Because it was a test.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "guest-quote-1", fromMe: false, remoteJid: GROUP, participant: TUNDE },
        pushName: "Tunde",
        message: {
          extendedTextMessage: {
            text: "Spectra why did you say that",
            contextInfo: {
              stanzaId: "HER-LINE-1",
              participant: "2349135302482@s.whatsapp.net",
              quotedMessage: { conversation: "It's a test group." },
            },
          },
        },
      }),
      true,
    );
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content.text, "Because it was a test.");
    // Under their message, not under the line they pointed at: quoting her own line
    // back made WhatsApp show her answering herself.
    assert.deepEqual(sent[0].options, {
      quoted: {
        key: { remoteJid: GROUP, fromMe: false, id: "guest-quote-1", participant: TUNDE },
        message: {
          extendedTextMessage: {
            text: "Spectra why did you say that",
            contextInfo: {
              stanzaId: "HER-LINE-1",
              participant: "2349135302482@s.whatsapp.net",
              quotedMessage: { conversation: "It's a test group." },
            },
          },
        },
      },
    });
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a stranger's first private message is reported to him and never answered directly", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-stranger-dm-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const dm = "2348099999999@s.whatsapp.net";
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: { async generate() {
      return { text: "Not your business who I am.", toolCalls: [] };
    } },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "stranger-1", fromMe: false, remoteJid: dm },
        pushName: "Nobody",
        message: { conversation: "who are you" },
      }),
      true,
    );
    // Nothing went to the stranger; the report went to his own number, not her self-chat.
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "2348029061967@s.whatsapp.net");
    assert.match(sent[0].content.text, /A stranger wrote to my line/);
    assert.match(sent[0].content.text, /allow 1/);
    assert.equal(pendingGuestRequests(db).length, 1);
    const requests = db.prepare("SELECT status, draft FROM guest_requests").all();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].status, "pending");
    assert.equal(requests[0].draft, "Not your business who I am.");
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a stranger's private message waits for the owner, then goes out on his word", async () => {
  await withDb(async (db) => {
    const dm = "2348099999999@s.whatsapp.net";
    const request = openGuestRequest(db, {
      jid: dm,
      chatJid: dm,
      name: "Unknown",
      text: "are you a bot",
      draft: "Yes. Now go away.",
    });
    assert.equal(request.status, "pending");
    // A second message from them does not open a second request.
    assert.equal(openGuestRequest(db, { jid: dm, chatJid: dm, name: "Unknown", text: "hello?", draft: "No." }).id, request.id);

    const sent = [];
    const tools = createGuestTools({
      db,
      sendText: async (jid, body) => sent.push({ jid, body }),
      now: () => 200,
    });
    const allowed = await tools.execute("answer_guest_request", { decision: "allow" });
    assert.equal(allowed.ok, true);
    assert.deepEqual(sent, [{ jid: dm, body: "Yes. Now go away." }]);
    assert.equal(guestStatus(db, dm, dm), "allowed");
    assert.equal(db.prepare("SELECT status FROM guest_requests WHERE id = ?").get(request.id).status, "allowed");
  });
});

test("a stranger he refuses is blocked without a word being sent to them", async () => {
  await withDb(async (db) => {
    const dm = "2348099999999@s.whatsapp.net";
    openGuestRequest(db, { jid: dm, chatJid: dm, name: "Unknown", text: "are you a bot", draft: "Yes." });
    const sent = [];
    const tools = createGuestTools({ db, sendText: async (jid, body) => sent.push({ jid, body }) });
    const blocked = await tools.execute("answer_guest_request", { decision: "block" });
    assert.equal(blocked.ok, true);
    assert.deepEqual(sent, []);
    assert.equal(guestStatus(db, dm, dm), "blocked");
  });
});

test("his words go into the group he is speaking in, with no asking first", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    const turn = {
      message: {
        key: { remoteJid: GROUP, participant: "2348029061967@s.whatsapp.net" },
        message: { extendedTextMessage: { text: "tell them I'm coming" } },
      },
    };
    const sent = [];
    const tools = createGuestTools({
      db,
      currentTurn: () => turn,
      sendText: async (jid, body, options) => sent.push({ jid, body, options }),
      now: () => 300,
    });
    const posted = await tools.execute("post_message", { text: "He's coming." });
    assert.equal(posted.ok, true);
    assert.equal(posted.quoted, false);
    assert.match(posted.where, /Ayeni test group/);
    assert.deepEqual(sent, [{ jid: GROUP, body: "He's coming.", options: undefined }]);
    // What she posted is part of the thread she reads there, not a line only he saw.
    const line = db.prepare("SELECT sender, sender_name, text FROM chat_log WHERE jid = ? ORDER BY id DESC LIMIT 1").get(GROUP);
    assert.deepEqual({ ...line }, { sender: null, sender_name: "Spectra", text: "He's coming." });
  });
});

test("she takes down the message he tagged, and only what WhatsApp lets her take down", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    const turn = (contextInfo) => ({
      message: {
        key: { remoteJid: GROUP, participant: "2348029061967@s.whatsapp.net" },
        message: { extendedTextMessage: { text: "delete this", contextInfo } },
      },
    });
    const deleted = [];
    const tools = (overrides = {}) =>
      createGuestTools({
        db,
        currentTurn: () => turn({ stanzaId: "Q1", participant: TUNDE }),
        deleteMessage: async (jid, key) => {
          deleted.push({ jid, key });
          return { ok: true, id: key.id };
        },
        isOwnJid: (jid) => jid === "2349029061967@s.whatsapp.net",
        ...overrides,
      });

    // Somebody else's message, and she is not an admin: WhatsApp refuses, she says so.
    const refused = await tools({ isGroupAdmin: async () => false }).execute("delete_message", {});
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "NOT_ALLOWED");
    assert.deepEqual(deleted, []);

    // An admin in the group may take anybody's message down.
    const asAdmin = await tools({ isGroupAdmin: async () => true }).execute("delete_message", {});
    assert.equal(asAdmin.ok, true);
    assert.deepEqual(deleted[0], {
      jid: GROUP,
      key: { remoteJid: GROUP, id: "Q1", fromMe: false, participant: TUNDE },
    });

    // Her own message needs no admin.
    const own = createGuestTools({
      db,
      currentTurn: () => turn({ stanzaId: "Q2", participant: "2349029061967@s.whatsapp.net" }),
      deleteMessage: async (jid, key) => {
        deleted.push({ jid, key });
        return { ok: true, id: key.id };
      },
      isOwnJid: (jid) => jid === "2349029061967@s.whatsapp.net",
    });
    const mine = await own.execute("delete_message", {});
    assert.equal(mine.ok, true);
    assert.deepEqual(deleted[1].key, { remoteJid: GROUP, id: "Q2", fromMe: true });
  });
});

test("with nothing tagged she takes down her last message, and says so when there is none", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    const turn = {
      message: {
        key: { remoteJid: GROUP, participant: "2348029061967@s.whatsapp.net" },
        message: { conversation: "delete what you just said" },
      },
    };
    const deleted = [];
    const tools = createGuestTools({
      db,
      currentTurn: () => turn,
      deleteMessage: async (jid, key) => {
        deleted.push({ jid, key });
        return { ok: true, id: key.id };
      },
    });
    const empty = await tools.execute("delete_message", {});
    assert.equal(empty.code, "NOTHING_TO_DELETE");

    recordOwnMessage(db, { chatJid: GROUP, msgId: "OWN1", text: "He's coming." }, 10);
    const gone = await tools.execute("delete_message", {});
    assert.equal(gone.ok, true);
    assert.deepEqual(deleted[0], { jid: GROUP, key: { remoteJid: GROUP, id: "OWN1", fromMe: true } });
    assert.match(gone.deleted, /He's coming/);
    // A deletion that happened has a sentence the turn falls back on, so a model
    // that keeps going cannot turn it into "I couldn't safely finish that request".
    assert.match(gone.confirmation, /Deleted/);
    assert.match(gone.confirmation, /Ayeni test group/);
    // The message is gone, and so is the pointer: the same request twice is not a
    // second revoke that quietly does nothing.
    const again = await tools.execute("delete_message", {});
    assert.equal(again.ok, false);
    assert.equal(again.code, "NOTHING_TO_DELETE");
    assert.equal(deleted.length, 1);
  });
});

test("a group he names loosely is found through decorated WhatsApp labels", async () => {
  await withDb(async (db) => {
    db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, 1, 1, 30, 1)").run(
      GROUP,
      "⛩️𝕋𝕙𝕖 𝔸𝕟𝕚𝕞𝕖 ℍ𝕒𝕧𝕖𝕟 ⛩️ ⟪𝕌ℕ𝕀𝕃𝔸𝔾⟫",
    );
    db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, 1, 1, 30, 1)").run(
      OTHER_GROUP,
      "Spectra bot",
    );
    const turn = { message: { key: { remoteJid: "2348029061967@s.whatsapp.net" }, message: { conversation: "delete the last one" } } };
    const deleted = [];
    const tools = createGuestTools({
      db,
      currentTurn: () => turn,
      deleteMessage: async (jid, key) => {
        deleted.push({ jid, key });
        return { ok: true, id: key.id };
      },
    });
    recordOwnMessage(db, { chatJid: GROUP, msgId: "INV1", text: "Good." }, 10);
    const found = await tools.execute("delete_message", { group: "the anime group" });
    assert.equal(found.ok, true);
    assert.deepEqual(deleted[0], { jid: GROUP, key: { remoteJid: GROUP, id: "INV1", fromMe: true } });
    const unknown = await tools.execute("delete_message", { group: "the football group" });
    assert.equal(unknown.code, "GROUP_UNKNOWN");
  });
});

test("a tag from one chat is not revoked in another, however the group is named", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    const turn = {
      message: {
        key: { remoteJid: "2348029061967@s.whatsapp.net", participant: "2348029061967@s.whatsapp.net" },
        message: {
          extendedTextMessage: {
            text: "delete this",
            contextInfo: { stanzaId: "HERE1", participant: "2349029061967@s.whatsapp.net" },
          },
        },
      },
    };
    const deleted = [];
    const tools = createGuestTools({
      db,
      currentTurn: () => turn,
      deleteMessage: async (jid, key) => {
        deleted.push({ jid, key });
        return { ok: true, id: key.id };
      },
      isOwnJid: () => true,
    });
    const wrong = await tools.execute("delete_message", { group: "Ayeni test group" });
    assert.equal(wrong.ok, false);
    assert.equal(wrong.code, "TAG_ELSEWHERE");
    assert.deepEqual(deleted, []);
  });
});

test("a message he quoted is quoted back, on the same message", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    const turn = {
      message: {
        key: { remoteJid: GROUP, participant: "2348029061967@s.whatsapp.net" },
        message: {
          extendedTextMessage: {
            text: "reply this",
            contextInfo: {
              stanzaId: "ABCD1234",
              participant: "2348033334444@s.whatsapp.net",
              quotedMessage: { conversation: "when are you coming" },
            },
          },
        },
      },
    };
    const sent = [];
    const tools = createGuestTools({
      db,
      currentTurn: () => turn,
      sendText: async (jid, body, options) => sent.push({ jid, body, options }),
    });
    const posted = await tools.execute("post_message", { text: "Now now." });
    assert.equal(posted.ok, true);
    assert.equal(posted.quoted, true);
    assert.equal(sent[0].options.quoted.key.id, "ABCD1234");
    assert.equal(sent[0].options.quoted.key.participant, "2348033334444@s.whatsapp.net");
    assert.equal(sent[0].options.quoted.message.conversation, "when are you coming");
  });
});

test("a number he names is written to, and a failed quote still sends the words", async () => {
  await withDb(async (db) => {
    const sent = [];
    let tries = 0;
    const tools = createGuestTools({
      db,
      sendText: async (jid, body, options) => {
        tries += 1;
        if (options?.quoted) throw new Error("quote gone");
        sent.push({ jid, body });
      },
      now: () => 400,
    });
    const posted = await tools.execute("post_message", {
      text: "Call me back.",
      person: "+234 805 555 6666",
    });
    assert.equal(posted.ok, true);
    assert.equal(tries, 1);
    assert.deepEqual(sent, [{ jid: "2348055556666@s.whatsapp.net", body: "Call me back." }]);
  });
});

test("a message sent to a stranger is on the record even though she does not read that chat", async () => {
  await withDb(async (db) => {
    // No chat_access row: she may not remember his side of this chat. That is no
    // reason for her own words to vanish, which is how she came to deny a send.
    const sent = [];
    const tools = createGuestTools({
      db,
      sendText: async (jid, body) => {
        sent.push({ jid, body });
        return { key: { id: "SENT-1" } };
      },
      now: () => 1000,
    });
    const posted = await tools.execute("post_message", { text: "Octopuses have three hearts.", person: "+234 901 853 5677" });
    assert.equal(posted.ok, true);
    assert.equal(posted.sent, "Octopuses have three hearts.");
    assert.equal(posted.msg_id, "SENT-1");
    const turn = db
      .prepare("SELECT role, text FROM guest_log WHERE jid = ? ORDER BY id DESC LIMIT 1")
      .get("2349018535677@s.whatsapp.net");
    assert.deepEqual({ ...turn }, { role: "spectra", text: "Octopuses have three hearts." });
    const row = db
      .prepare("SELECT event, detail FROM audit_log WHERE event = 'message_sent' ORDER BY id DESC LIMIT 1")
      .get();
    assert.equal(row.event, "message_sent");
    const detail = JSON.parse(row.detail);
    assert.equal(detail.chat_jid, "2349018535677@s.whatsapp.net");
    assert.equal(detail.msg_id, "SENT-1");
  });
});

test("the same words to the same person are not sent twice in a row", async () => {
  await withDb(async (db) => {
    const sent = [];
    let clock = 5_000;
    const tools = createGuestTools({
      db,
      sendText: async (jid, body) => sent.push({ jid, body }),
      now: () => clock,
    });
    const first = await tools.execute("post_message", { text: "Octopuses have three hearts.", person: "2349018535677" });
    clock += 30_000;
    const second = await tools.execute("post_message", { text: "Octopuses have three hearts.", person: "2349018535677" });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(sent.length, 1, "one request, one message");
    assert.ok(second.duplicate_of);
    assert.match(second.message, /already sent/i);
    // Later the same words are a new message, not a mistake.
    clock += 10 * 60_000;
    await tools.execute("post_message", { text: "Octopuses have three hearts.", person: "2349018535677" });
    assert.equal(sent.length, 2);
  });
});

test("she can read back what she sent him, in both directions", async () => {
  await withDb(async (db) => {
    const tools = createGuestTools({ db, sendText: async () => ({ key: { id: "S1" } }), now: () => 2_000 });
    await tools.execute("post_message", { text: "Octopuses have three hearts.", person: "2349018535677" });
    rememberGuestTurn(db, {
      chatJid: "2349018535677@s.whatsapp.net",
      jid: "2349018535677@s.whatsapp.net",
      role: "guest",
      text: "You ad your boss are fools",
      ts: 3_000,
    });
    const thread = await tools.execute("guest_thread", { person: "2349018535677" });
    assert.equal(thread.ok, true);
    assert.deepEqual(
      thread.messages.map(({ from, text }) => ({ from, text })),
      [
        { from: "me", text: "Octopuses have three hearts." },
        { from: "them", text: "You ad your boss are fools" },
      ],
    );
    assert.match(thread.text, /I sent/);
    assert.match(thread.text, /they wrote/);
    // A person nobody has ever spoken to is an empty thread, not an invented one.
    const empty = await tools.execute("guest_thread", { person: "2347000000000" });
    assert.equal(empty.ok, true);
    assert.deepEqual(empty.messages, []);
    assert.match(empty.text, /Nothing has been said/i);
  });
});

test("speaking for him needs a place, and an unnamed person is a question, not a guess", async () => {
  await withDb(async (db) => {
    const sent = [];
    const tools = createGuestTools({ db, sendText: async (jid, body) => sent.push({ jid, body }) });
    // Asked from her own private chat, with no group named: the words wait.
    const nowhere = await tools.execute("post_message", { text: "hello" });
    assert.equal(nowhere.ok, false);
    assert.equal(nowhere.code, "CHAT_REQUIRED");
    const unknown = await tools.execute("post_message", { text: "hello", person: "Nobody At All" });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.code, "PERSON_UNKNOWN");
    const noText = await tools.execute("post_message", { person: "2348055556666" });
    assert.equal(noText.ok, false);
    assert.equal(noText.code, "INVALID_TOOL_ARGS");
    assert.deepEqual(sent, []);
  });
});

test("a group that is off lets his request through and nothing else", async () => {
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const transport = createWhatsAppTransport({
    sock,
    sendQueue: { sendText: async (to, text) => sent.push({ to, content: { text } }) },
    loopGuard: { consume: () => false },
    env: { OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    isGroupAllowed: async () => false,
  });
  const asked = [];
  transport.onEnableRequest(async (message, text) => {
    asked.push(text);
    return true;
  });
  const message = (participant, text) => ({
    key: { id: `m-${participant}-${text.length}`, fromMe: false, remoteJid: GROUP, participant },
    message: { extendedTextMessage: { text } },
  });

  assert.equal(await transport.handleIncoming(message("2348029061967@s.whatsapp.net", "enable this group")), true);
  assert.deepEqual(asked, ["enable this group"]);
  // A member cannot switch her on, even with the same words.
  assert.equal(await transport.handleIncoming(message(TUNDE, "enable this group")), false);
  assert.deepEqual(asked, ["enable this group"]);
  transport.stop();
});

test("saying \"enable this group\" in the group itself switches it on, with its real name", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-enable-group-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async groupMetadata(jid) {
      return { id: jid, subject: "Invincible" };
    },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate() {
        throw new Error("switching a group on is not a model turn");
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chat_access").get().n, 0);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "owner-enable-1", fromMe: false, remoteJid: GROUP, participant: "2348029061967@s.whatsapp.net" },
        pushName: "Owner",
        message: { extendedTextMessage: { text: "enable this group" } },
      }),
      true,
    );
    const row = db.prepare("SELECT jid, label, can_read, can_send, retention_days FROM chat_access WHERE jid = ?").get(GROUP);
    assert.equal(row.label, "Invincible");
    assert.equal(row.can_read, 1);
    assert.equal(row.can_send, 1);
    assert.equal(row.retention_days, 30);
    assert.deepEqual(sent.map((entry) => entry.to), [GROUP]);
    assert.match(sent[0].content.text, /^On\./);
    // A member saying the same thing changes nothing.
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "guest-enable-1", fromMe: false, remoteJid: OTHER_GROUP, participant: TUNDE },
        pushName: "Tunde",
        message: { extendedTextMessage: { text: "enable this group" } },
      }),
      false,
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chat_access").get().n, 1);
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one instruction reaches several numbers at once", async () => {
  await withDb(async (db) => {
    const sent = [];
    const tools = createGuestTools({ db, sendText: async (jid, body) => sent.push({ jid, body }) });
    const posted = await tools.execute("post_message", {
      text: "We move at 6.",
      people: ["+234 805 555 6666", "2348077778888"],
    });
    assert.equal(posted.ok, true);
    assert.deepEqual(
      sent.map((entry) => entry.jid),
      ["2348055556666@s.whatsapp.net", "2348077778888@s.whatsapp.net"],
    );
    assert.match(posted.where, /2348055556666/);
    assert.match(posted.where, /2348077778888/);
    // One unknown name in the list sends nothing at all.
    sent.length = 0;
    const unknown = await tools.execute("post_message", { text: "hello", people: ["2348055556666", "Nobody At All"] });
    assert.equal(unknown.ok, false);
    assert.deepEqual(sent, []);
  });
});

test("a stranger still waiting on him said something he can read", async () => {
  await withDb(async (db) => {
    openGuestRequest(db, {
      jid: "259283367247979@s.whatsapp.net",
      chatJid: "259283367247979@lid",
      name: "Abdul",
      text: "Did you get my intro?",
      draft: "Yeah?",
    });
    const tools = createGuestTools({ db });
    const inbox = await tools.execute("list_guest_messages", {});
    assert.equal(inbox.ok, true);
    assert.match(inbox.text, /Did you get my intro\?/);
    assert.match(inbox.text, /waiting on him/);
  });
});

test("switching the group off from inside it needs no model turn", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-disable-group-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  allowGroup(db, GROUP);
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate() {
        throw new Error("switching a group off is not a model turn");
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "owner-off-1", fromMe: false, remoteJid: GROUP, participant: "2348029061967@s.whatsapp.net" },
        pushName: "Owner",
        message: { extendedTextMessage: { text: "switch this group off" } },
      }),
      true,
    );
    const row = db.prepare("SELECT can_read, can_send FROM chat_access WHERE jid = ?").get(GROUP);
    assert.deepEqual({ ...row }, { can_read: 0, can_send: 0 });
    assert.deepEqual(sent.map((entry) => entry.to), [GROUP]);
    assert.match(sent[0].content.text, /^Off\./);
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bare \"Allow 2\" decides the request her own report numbered", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-allow-command-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const stranger = "259283367247979@s.whatsapp.net";
  openGuestRequest(db, { jid: "2348011111111@s.whatsapp.net", chatJid: "2348011111111@s.whatsapp.net", name: "One", text: "hi", draft: "No." });
  openGuestRequest(db, { jid: stranger, chatJid: stranger, name: "Two", text: "Spectra", draft: "Yeah?" });
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate() {
        throw new Error("a numbered decision is not a model turn");
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "owner-allow-2", fromMe: true, remoteJid: "2349135302482@s.whatsapp.net" },
        message: { conversation: "Allow 2" },
      }),
      true,
    );
    const requests = db.prepare("SELECT id, status FROM guest_requests ORDER BY id").all();
    assert.deepEqual(requests, [
      { id: 1, status: "pending" },
      { id: 2, status: "allowed" },
    ]);
    assert.deepEqual(sent.map((entry) => entry.to), [stranger, "2349135302482@s.whatsapp.net"]);
    assert.equal(sent[0].content.text, "Yeah?");
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("allowing a stranger keeps what they said in her record", async () => {
  await withDb(async (db) => {
    const dm = "259283367247979@s.whatsapp.net";
    openGuestRequest(db, { jid: dm, chatJid: dm, name: "Abdul", text: "Spectra", draft: "Yeah?" });
    const tools = createGuestTools({ db, sendText: async () => {}, now: () => 500 });
    const allowed = await tools.execute("answer_guest_request", { decision: "allow" });
    assert.equal(allowed.ok, true);
    const inbox = await tools.execute("list_guest_messages", {});
    // Her own answers are not other people's words, and his inbox says so.
    assert.match(inbox.text, /Spectra/);
    assert.match(inbox.text, /allowed/);
    assert.doesNotMatch(inbox.text, /Yeah\?/);
  });
});

test("a call is declined and answered by text, and nobody he blocked hears from her", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-call-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const rejected = [];
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
    async rejectCall(id, from) {
      rejected.push({ id, from });
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate() {
        throw new Error("a call must not cost a model turn");
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    const friend = "187342681858110";
    // His decision was recorded against a LID chat, while the call may arrive either way.
    setGuestStatus(db, { chatJid: `${friend}@lid`, jid: `${friend}@s.whatsapp.net`, status: "allowed", label: "Freddy" }, 1);
    assert.equal(
      await onWhatsAppCall(sock, [{ id: "call-1", chatId: `${friend}@lid`, from: `${friend}@lid`, status: "offer" }]),
      true,
    );
    assert.deepEqual(rejected, [{ id: "call-1", from: `${friend}@lid` }]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, `${friend}@lid`);
    assert.match(sent[0].content.text, /can't take calls/);

    // Blocked: the call is still declined, and he gets no words from her at all.
    setGuestStatus(db, { chatJid: `${friend}@lid`, jid: `${friend}@s.whatsapp.net`, status: "blocked", label: "Freddy" }, 2);
    await onWhatsAppCall(sock, [{ id: "call-2", chatId: `${friend}@lid`, from: `${friend}@lid`, status: "offer" }]);
    assert.equal(rejected.length, 2);
    assert.equal(sent.length, 1);

    // The owner's own call is declined without a lecture.
    await onWhatsAppCall(sock, [
      { id: "call-3", chatId: "2348029061967@s.whatsapp.net", from: "2348029061967@s.whatsapp.net", status: "offer" },
    ]);
    assert.equal(rejected.length, 3);
    assert.equal(sent.length, 1);

    // A stranger: he is told, they are not answered before he decides.
    await onWhatsAppCall(sock, [
      { id: "call-4", chatId: "2348011122233@s.whatsapp.net", from: "2348011122233@s.whatsapp.net", status: "offer" },
    ]);
    assert.equal(rejected.length, 4);
    assert.equal(sent.length, 2);
    assert.notEqual(sent[1].to, "2348011122233@s.whatsapp.net");
    assert.match(sent[1].content.text, /called my line/);

    // A call ending or being missed is not a new call.
    await onWhatsAppCall(sock, [{ id: "call-4", chatId: "2348011122233@s.whatsapp.net", status: "terminate" }]);
    assert.equal(rejected.length, 4);
    assert.equal(sent.length, 2);
    const audited = db.prepare("SELECT detail FROM audit_log WHERE event = 'call_rejected'").all();
    assert.equal(audited.length, 4);
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a privacy id is never read back as a phone number", async () => {
  await withDb(async (db) => {
    const lid = "187342681858110@lid";
    setGuestStatus(db, { chatJid: lid, jid: "187342681858110@s.whatsapp.net", status: "allowed", label: "Freddy" }, 1);
    const sent = [];
    const tools = createGuestTools({ db, sendText: async (jid, body) => sent.push({ jid, body }) });
    const posted = await tools.execute("post_message", { text: "I'm a bot", person: "187342681858110" });
    assert.equal(posted.ok, true);
    assert.equal(posted.where, "Freddy");
    assert.doesNotMatch(posted.where, /187/);
    assert.deepEqual(sent.map((entry) => entry.jid), [lid]);
  });
});

test("read_chat gives back the whole thread, oldest first, whoever said it", async () => {
  await withDb(async (db) => {
    allowGroup(db, GROUP);
    const insert = db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts, msg_id) VALUES (?, ?, ?, ?, ?, ?)");
    insert.run(GROUP, TUNDE, "Tunde", "who is coming?", 1000, "m1");
    insert.run(GROUP, null, "Spectra", "I'll ask him.", 2000, null);
    insert.run(GROUP, "2348077778888@s.whatsapp.net", "Sam", "I'm coming", 3000, "m3");
    insert.run(OTHER_GROUP, TUNDE, "Tunde", "elsewhere", 4000, "m4");

    const turn = { message: { key: { remoteJid: GROUP } } };
    const tools = createGuestTools({ db, currentTurn: () => turn, timezone: "Africa/Lagos" });
    const thread = await tools.execute("read_chat", {});
    assert.equal(thread.ok, true);
    assert.deepEqual(
      thread.messages.map((entry) => `${entry.name}: ${entry.text}`),
      ["Tunde: who is coming?", "Spectra: I'll ask him.", "Sam: I'm coming"],
    );
    // Newest at the bottom, so the last line she reads is what was just said.
    assert.match(thread.text.trimEnd(), /Sam: "I'm coming"$/);

    const capped = await tools.execute("read_chat", { limit: 2 });
    assert.deepEqual(
      capped.messages.map((entry) => entry.text),
      ["I'll ask him.", "I'm coming"],
    );

    const other = await tools.execute("read_chat", { group: "Quiet group" });
    assert.equal(other.ok, false);
    assert.equal(other.code, "GROUP_UNKNOWN");
  });
});

test("read_chat needs a chat when he asks from outside one", async () => {
  await withDb(async (db) => {
    const tools = createGuestTools({ db });
    const result = await tools.execute("read_chat", {});
    assert.equal(result.ok, false);
    assert.equal(result.code, "CHAT_REQUIRED");
  });
});

test("a tagged member at the cap gets one flat line and then silence, with no model call", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-guest-cap-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  allowGroup(db, GROUP);
  for (let index = 0; index < 15; index += 1)
    db.prepare("INSERT INTO group_outbound(chat_jid, member_jid, kind, ts) VALUES (?, ?, 'reply', ?)")
      .run(GROUP, TUNDE, Date.now() - 1000 - index);
  const sent = [];
  const sock = {
    user: { id: "2349135302482:1@s.whatsapp.net", lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const lanes = [];
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate(request) {
        lanes.push(request.lane);
        return { text: "should never be used", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "cap-1", fromMe: false, remoteJid: GROUP, participant: TUNDE },
        pushName: "Tunde",
        message: { extendedTextMessage: { text: "Spectra, one more question", contextInfo: {} } },
      }),
      true,
    );
    assert.deepEqual(lanes, [], "a capped member must not cost a model call");
    assert.equal(sent.length, 1);
    assert.match(sent[0].content.text, /sit this one out/);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM group_outbound WHERE chat_jid = ? AND kind = 'cooldown'").get(GROUP).n,
      1,
    );
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "cap-2", fromMe: false, remoteJid: GROUP, participant: TUNDE },
        pushName: "Tunde",
        message: { extendedTextMessage: { text: "Spectra?", contextInfo: {} } },
      }),
      true,
    );
    assert.equal(sent.length, 1, "the cooldown line is said once, not on every message");
    assert.deepEqual(lanes, []);
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
