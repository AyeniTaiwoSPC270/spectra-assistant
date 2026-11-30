import assert from "node:assert/strict";
import test from "node:test";
import { createMellowTools } from "../lib/spectra/mellowTools.js";

// The real handler keeps `{ command, file }` registry entries, so the fake has to hand back
// the same shape; returning the bare plugin hid a crash where `.execute` was read off the wrapper.
function fakeCommandHandler(plugin) {
  return {
    getCommand: (name) => (name === "antilink" ? { command: plugin, file: "antilink.js" } : null),
    getCommands: () => [
      { name: "antilink", description: "Turn the anti-link guard on or off", usage: "antilink on|off" },
      { name: "menu", description: "List commands", usage: "menu" },
    ],
  };
}

function build({ plugin, captureSends } = {}) {
  const sock = { user: { id: "2349135302482:3@s.whatsapp.net" }, sendMessage: async () => ({}) };
  const sent = [];
  const whatsapp = {
    captureSends:
      captureSends ||
      ((fn) => {
        const collected = [];
        const previous = sent.length;
        return Promise.resolve(fn()).then(() => collected.slice(previous));
      }),
  };
  return createMellowTools({
    sock,
    whatsapp,
    commandHandler: fakeCommandHandler(plugin),
    ownerJid: "2349135302482@s.whatsapp.net",
    now: () => 1,
  });
}

test("no command returns the catalogue she can choose from", async () => {
  const tools = build({ plugin: { execute: async () => {} } });
  const result = await tools.execute("mellow_command", {});
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.commands.map((entry) => entry.name),
    ["antilink", "menu"],
  );
  // The catalogue is also words: a model handed only a JSON array said "there's the
  // full list" while sending nothing.
  assert.match(result.output, /antilink/);
  assert.match(result.output, /menu/);
  assert.match(result.output, /2 commands/);
});

test("a mention list is sent to the chat, not read back as her own words", async () => {
  const sent = [];
  const tools = createMellowTools({
    sock: {
      user: { id: "2349135302482:3@s.whatsapp.net" },
      sendMessage: async (to, content) => {
        sent.push({ to, content });
        return {};
      },
    },
    whatsapp: null,
    commandHandler: fakeCommandHandler({
      execute: async (sock, _msg, _args, mellow) => {
        await sock.sendMessage(mellow.chatID, {
          text: "Everyone:\n@1\n@2",
          mentions: ["1@s.whatsapp.net", "2@s.whatsapp.net"],
        });
      },
    }),
    ownerJid: "2349135302482@s.whatsapp.net",
  });
  const result = await tools.execute("mellow_command", { command: "antilink on" });
  assert.equal(result.ok, true);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].content.mentions, ["1@s.whatsapp.net", "2@s.whatsapp.net"]);
  assert.match(result.output, /Tagged 2 people/);
});

test("an unknown or self-destructive command is refused with a reason", async () => {
  const tools = build({ plugin: { execute: async () => {} } });
  const unknown = await tools.execute("mellow_command", { command: "nonsense on" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "UNKNOWN_COMMAND");

  const blockedTools = createMellowTools({
    sock: {},
    whatsapp: null,
    commandHandler: fakeCommandHandler({ execute: async () => {} }),
    ownerJid: "x",
  });
  const blocked = await blockedTools.execute("mellow_command", { command: "delplugin menu" });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "COMMAND_BLOCKED");
});

test("what the plugin says is captured, not sent, and comes back as output", async () => {
  const plugin = {
    execute: async (sock, _message, args) => {
      await sock.sendMessage("2349135302482@s.whatsapp.net", { text: `anti-link is now ${args[0]}` });
      sock.__captureText("2349135302482@s.whatsapp.net", "done");
    },
  };
  const tools = build({ plugin });
  const result = await tools.execute("mellow_command", { command: "!antilink on" });
  assert.equal(result.ok, true);
  assert.equal(result.command, "antilink");
  assert.match(result.output, /anti-link is now on/);
  assert.match(result.output, /done/);
});

test("output sent through the transport is captured too", async () => {
  const plugin = {
    execute: async (sock) => {
      await sock.sendMessage("x", {});
    },
  };
  const tools = build({
    plugin,
    captureSends: async (fn) => {
      await fn();
      return [{ to: "x", text: "sent through the transport" }];
    },
  });
  const result = await tools.execute("mellow_command", { command: "antilink" });
  assert.equal(result.ok, true);
  assert.match(result.output, /sent through the transport/);
});

test("a command asked in a group runs in that group, as the person who asked", async () => {
  const effects = [];
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    sendMessage: async (to, content) => {
      effects.push({ kind: "send", to, content });
      return {};
    },
    groupParticipantsUpdate: async (jid, participants, action) => {
      effects.push({ kind: "update", jid, participants, action });
    },
  };
  const seen = [];
  const plugin = {
    execute: async (pluginSock, _message, _args, mellow) => {
      seen.push({
        chatID: mellow.chatID,
        isGroup: mellow.chatIDisGroup,
        senderID: mellow.senderID,
        botID: mellow.botID,
        mentioned: mellow.ctxInfo?.mentionedJid || [],
        pushname: mellow.pushname,
      });
      await pluginSock.groupParticipantsUpdate(mellow.chatID, [mellow.ctxInfo.mentionedJid[0]], "remove");
      await pluginSock.sendMessage(mellow.chatID, { text: "Removed." });
    },
  };
  const tools = createMellowTools({
    sock,
    whatsapp: null,
    commandHandler: fakeCommandHandler(plugin),
    ownerJid: "2349135302482@s.whatsapp.net",
    currentTurn: () => ({
      message: {
        key: { remoteJid: "1203630000000@g.us", participant: "2348029061967@s.whatsapp.net", fromMe: false },
        message: {
          extendedTextMessage: {
            text: "Spectra kick him",
            contextInfo: { mentionedJid: ["2348000000001@s.whatsapp.net"] },
          },
        },
        pushName: "Ayeni",
      },
    }),
  });

  const result = await tools.execute("mellow_command", { command: "antilink on" });
  assert.equal(result.ok, true);
  assert.equal(seen[0].chatID, "1203630000000@g.us");
  assert.equal(seen[0].isGroup, true);
  assert.equal(seen[0].senderID, "2348029061967@s.whatsapp.net");
  assert.equal(seen[0].botID, "29584456204522@lid");
  assert.deepEqual(seen[0].mentioned, ["2348000000001@s.whatsapp.net"]);
  assert.equal(seen[0].pushname, "Ayeni");
  // The removal really happened; only the sentence she repeats was held back.
  assert.deepEqual(effects.find((entry) => entry.kind === "update"), {
    kind: "update",
    jid: "1203630000000@g.us",
    participants: ["2348000000001@s.whatsapp.net"],
    action: "remove",
  });
  assert.equal(effects.filter((entry) => entry.kind === "send").length, 0);
  assert.match(result.output, /Removed\./);
});

test("a file a command produces lands in the chat, while its words come back to her", async () => {
  const sent = [];
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net" },
    sendMessage: async (to, content) => {
      sent.push({ to, content });
      return {};
    },
  };
  const plugin = {
    execute: async (pluginSock) => {
      await pluginSock.sendMessage("1203630000000@g.us", { audio: { url: "https://example.com/song.mp3" }, mimetype: "audio/mpeg" });
      await pluginSock.sendMessage("1203630000000@g.us", { text: "Here it is." });
    },
  };
  const tools = createMellowTools({
    sock,
    whatsapp: null,
    commandHandler: fakeCommandHandler(plugin),
    ownerJid: "2349135302482@s.whatsapp.net",
    currentTurn: () => ({
      message: {
        key: { remoteJid: "1203630000000@g.us", participant: "2348029061967@s.whatsapp.net" },
        message: { conversation: "Spectra play that song" },
      },
    }),
  });

  const result = await tools.execute("mellow_command", { command: "antilink on" });
  assert.equal(result.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "1203630000000@g.us");
  assert.ok(sent[0].content.audio);
  assert.match(result.output, /Here it is\./);
  // The file really went out, and she is told so rather than reporting silence.
  assert.match(result.output, /\[sent an audio\]/);
});

test("a command that sends only a file reports what went out", async () => {
  const sock = { user: { id: "2349135302482:3@s.whatsapp.net" }, sendMessage: async () => ({}) };
  const plugin = {
    execute: async (pluginSock) => {
      await pluginSock.sendMessage("1203630000000@g.us", { image: { url: "https://example.com/qr.png" }, caption: "Here is your QR code" });
    },
  };
  const tools = createMellowTools({
    sock,
    whatsapp: null,
    commandHandler: fakeCommandHandler(plugin),
    ownerJid: "2349135302482@s.whatsapp.net",
  });
  const result = await tools.execute("mellow_command", { command: "antilink on" });
  assert.equal(result.ok, true);
  assert.match(result.output, /\[sent an image\]/);
  assert.match(result.output, /Here is your QR code/);
});

test("the owner-only tool lane tells the command plugin it is already verified", async () => {
  let seen = null;
  const plugin = {
    execute: async (_sock, _message, _args, mellow) => {
      seen = mellow;
    },
  };
  const tools = build({ plugin });
  await tools.execute("mellow_command", { command: "antilink on" });
  assert.equal(seen.ownerVerified, true);
  assert.equal(seen.fromMe, true);
});

test("a plugin that throws is reported honestly instead of crashing the turn", async () => {
  const plugin = {
    execute: async () => {
      throw new Error("network is down");
    },
  };
  const tools = build({ plugin });
  const result = await tools.execute("mellow_command", { command: "antilink on" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "COMMAND_FAILED");
  assert.match(result.message, /network is down/);
});

// The group commands read their target from a tag, and his own tag of her name is the
// one that used to win: "you can't kick yourself" while the person he named stayed put.
const GROUP = "120363420315946213@g.us";
const BOT_LID = "29584456204522@lid";
const OWNER_LID = "13490760749203@lid";
const OWNER_PHONE = "2348029061967@s.whatsapp.net";

function groupSock() {
  const removed = [];
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    async groupMetadata(jid) {
      assert.equal(jid, GROUP);
      return {
        participants: [
          { id: BOT_LID, admin: "admin" },
          { id: OWNER_PHONE, admin: "admin" },
          { id: "265747225956355@lid", name: "Chizzy" },
          { id: "187342681858110@lid", notify: "Freddy🪖" },
        ],
      };
    },
    async groupParticipantsUpdate(jid, jids, action) {
      removed.push({ jid, jids, action });
    },
    async groupLeave(jid) {
      removed.push({ left: jid });
    },
    async sendMessage() {
      return {};
    },
  };
  return { sock, removed };
}

test("a kick goes to the person he named, never to her own name in his message", async () => {
  const { sock, removed } = groupSock();
  const tools = createMellowTools({
    sock,
    whatsapp: { captureSends: async (fn) => ((await fn()), []) },
    commandHandler: {
      getCommand: () => null,
      getCommands: () => [],
    },
    ownerJid: OWNER_PHONE,
    currentTurn: () => ({
      message: {
        key: { remoteJid: GROUP, participant: OWNER_LID, participantAlt: OWNER_PHONE },
        message: {
          extendedTextMessage: { text: "@29584456204522 remove chizzy", contextInfo: { mentionedJid: [BOT_LID] } },
        },
      },
    }),
  });

  const result = await tools.execute("mellow_command", { command: "kick", person: "chizzy" });
  assert.equal(result.ok, true);
  assert.deepEqual(removed, [{ jid: GROUP, jids: ["265747225956355@lid"], action: "remove" }]);
  assert.match(result.output, /out of the group/);
});

test("a removal never lands on the owner or on herself", async () => {
  const { sock, removed } = groupSock();
  const tools = createMellowTools({
    sock,
    whatsapp: { captureSends: async (fn) => ((await fn()), []) },
    commandHandler: { getCommand: () => null, getCommands: () => [] },
    ownerJid: OWNER_PHONE,
    isOwnerPerson: (jid) => String(jid).includes("2348029061967"),
    currentTurn: () => ({
      message: { key: { remoteJid: GROUP, participant: OWNER_LID }, message: { conversation: "remove" } },
    }),
  });
  const owner = await tools.execute("mellow_command", { command: "kick", person: "2348029061967" });
  assert.equal(owner.ok, false);
  assert.equal(owner.code, "PROTECTED_PERSON");
  const herself = await tools.execute("mellow_command", { command: "kick", person: "29584456204522" });
  assert.equal(herself.ok, false);
  assert.equal(herself.code, "PROTECTED_PERSON");
  assert.equal(removed.length, 0, "nothing is sent to WhatsApp for either");
});

test("when she is not an admin she says that, instead of removing anyone", async () => {
  const removed = [];
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    async groupMetadata() {
      return { participants: [{ id: BOT_LID, admin: null }, { id: "265747225956355@lid", name: "Chizzy" }] };
    },
    async groupParticipantsUpdate(jid, jids, action) {
      removed.push({ jid, jids, action });
    },
    async sendMessage() {
      return {};
    },
  };
  const tools = createMellowTools({
    sock,
    whatsapp: { captureSends: async (fn) => ((await fn()), []) },
    commandHandler: { getCommand: () => null, getCommands: () => [] },
    ownerJid: OWNER_PHONE,
    currentTurn: () => ({
      message: { key: { remoteJid: GROUP, participant: OWNER_LID }, message: { conversation: "remove" } },
    }),
  });
  const result = await tools.execute("mellow_command", { command: "kick", person: "chizzy" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "BOT_NOT_ADMIN");
  assert.match(result.message, /not an admin here/);
  assert.equal(removed.length, 0);
});

test("a leave says one line in the group before she goes", async () => {
  const { sock, removed } = groupSock();
  const order = [];
  const plugin = {
    execute: async (_proxy, _message, _args, mellow) => {
      order.push("leave");
      await sock.groupLeave(mellow.chatID);
    },
  };
  const tools = createMellowTools({
    sock,
    whatsapp: {
      captureSends: async (fn) => ((await fn()), []),
      sendText: async (to, text) => order.push(`said:${to}:${text}`),
    },
    commandHandler: {
      getCommand: (name) => (name === "leave" ? { command: plugin, file: "leave.js" } : null),
      getCommands: () => [],
    },
    ownerJid: OWNER_PHONE,
    currentTurn: () => ({
      message: { key: { remoteJid: GROUP, participant: OWNER_LID }, message: { conversation: "leave this group" } },
    }),
  });
  const result = await tools.execute("mellow_command", { command: "leave" });
  assert.equal(result.ok, true);
  assert.equal(result.left, true);
  assert.deepEqual(order, [`said:${GROUP}:Alright — leaving as you asked.`, "leave"]);
  assert.deepEqual(removed, [{ left: GROUP }]);
});
