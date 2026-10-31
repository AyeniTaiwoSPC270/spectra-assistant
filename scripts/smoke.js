import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const pluginDirs = ["plugins", "plugins/eplugins"];
const loaded = new Map();

try {
  for (const dir of pluginDirs) {
    let names = [];
    try {
      names = await readdir(dir);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    for (const name of names.filter((entry) => entry.endsWith(".js")).sort()) {
      const file = path.resolve(dir, name);
      const module = await import(pathToFileURL(file).href);
      const plugin = module.default;
      assert.ok(plugin && typeof plugin.name === "string", `${file} exports a named plugin`);
      assert.equal(typeof plugin.execute, "function", `${file} exports execute()`);
      loaded.set(plugin.name, plugin);
    }
  }

  assert.ok(loaded.size > 0, "at least one plugin loaded");
  const ping = loaded.get("ping");
  assert.ok(ping, "ping plugin loaded");
  const sent = [];
  const mockSocket = {
    async sendMessage(to, message, options) {
      sent.push({ to, message, options });
      return { key: { id: `mock-${sent.length}` } };
    },
  };
  const mockMessage = { key: { remoteJid: "mock-self-chat" } };
  await ping.execute(mockSocket, mockMessage, []);
  assert.equal(sent.length, 2, "ping sends two harmless replies through the mocked socket");
  assert.equal(sent[0].message.text, "Pong!");
  console.log(`Smoke test passed: loaded ${loaded.size} plugins; mock ping sent ${sent.length} replies.`);
  process.exitCode = 0;
} catch (error) {
  console.error("Smoke test failed:", error);
  process.exitCode = 1;
} finally {
  // Some legacy modules start cleanup timers while loading; this is a one-shot test process.
  setImmediate(() => process.exit(process.exitCode ?? 1));
}
