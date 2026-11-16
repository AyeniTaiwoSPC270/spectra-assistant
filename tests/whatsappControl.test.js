import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { initSpectra } from "../lib/spectra/index.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-whatsapp-control-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withOwnerChat(whatsappControl, run) {
  await withDb(async (db) => {
    const sent = [];
    let ownerHandler;
    const telegram = {
      name: "telegram",
      start() {},
      async stop() {},
      isConnected: () => true,
      onOwnerMessage(handler) {
        ownerHandler = handler;
      },
      async withTyping(_to, operation) {
        return operation();
      },
      async sendText(to, text) {
        sent.push({ to, text });
        return { ok: true };
      },
    };
    const runtime = await initSpectra({
      db,
      telegramTransport: telegram,
      whatsappControl,
      env: { SPECTRA_ENABLED: "true", TELEGRAM_OWNER_ID: "100" },
      provider: {
        async generate() {
          throw new Error("a direct command must not reach a model");
        },
      },
    });
    try {
      await run({ send: (text) => ownerHandler({ chat: { id: 100 } }, text), sent });
    } finally {
      await runtime.stop();
    }
  });
}

test("/whatsapp reports the state the host gives it", async () => {
  const control = {
    status: () => "WhatsApp: not connected.",
    reconnect: async () => "unused",
    link: async () => "unused",
  };
  await withOwnerChat(control, async ({ send, sent }) => {
    await send("/whatsapp");
    assert.deepEqual(sent, [{ to: "100", text: "WhatsApp: not connected." }]);
  });
});

test("/whatsapp link hands the number to the linker and delivers its code as the reply", async () => {
  const calls = [];
  const control = {
    status: () => "status",
    reconnect: async () => "unused",
    async link(number, { notify }) {
      calls.push({ number, hasNotify: typeof notify === "function" });
      return "Pairing code: ABCD2345";
    },
  };
  await withOwnerChat(control, async ({ send, sent }) => {
    await send("/whatsapp link +234 801 234 5678");
    assert.deepEqual(calls, [{ number: "+234 801 234 5678", hasNotify: true }]);
    assert.equal(sent[0].text, "Pairing code: ABCD2345");
  });
});

test("/whatsapp reconnect asks the host to rebuild the socket", async () => {
  let reconnected = 0;
  const control = {
    status: () => "status",
    link: async () => "unused",
    async reconnect() {
      reconnected += 1;
      return "Reconnecting now.";
    },
  };
  await withOwnerChat(control, async ({ send, sent }) => {
    await send("/whatsapp reconnect");
    assert.equal(reconnected, 1);
    assert.equal(sent[0].text, "Reconnecting now.");
  });
});

test("an unknown /whatsapp subcommand lists what it can do", async () => {
  const control = { status: () => "status", link: async () => "unused", reconnect: async () => "unused" };
  await withOwnerChat(control, async ({ send, sent }) => {
    await send("/whatsapp dance");
    assert.match(sent[0].text, /\/whatsapp link <number>/);
  });
});
