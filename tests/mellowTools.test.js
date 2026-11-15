import assert from "node:assert/strict";
import test from "node:test";
import { createMellowTools } from "../lib/spectra/mellowTools.js";

function fakeCommandHandler(plugin) {
  return {
    getCommand: (name) => (name === "antilink" ? plugin : null),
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
