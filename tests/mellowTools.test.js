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
  assert.doesNotMatch(result.output, /\[audio\]/);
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
