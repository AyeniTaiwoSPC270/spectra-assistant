import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createTelegramTransport } from "../lib/spectra/transports/telegram.js";
import { initSpectra } from "../lib/spectra/index.js";
import { createScheduler } from "../lib/spectra/scheduler.js";

async function withApi(handler, run) {
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => (body += chunk));
    request.on("end", async () => {
      try {
        const result = await handler(request, body);
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ ok: true, result }));
      } catch (error) {
        response.writeHead(500, { "content-type": "application/json" });
        response.end(JSON.stringify({ ok: false, description: error.message }));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-telegram-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("Telegram long polling handles only the configured owner and advances offset", async () => {
  await withDb(async (db) => {
    const seen = [];
    const requests = [];
    await withApi(
      async (request, body) => {
        requests.push({ path: request.url, payload: JSON.parse(body) });
        if (request.url.endsWith("/getUpdates")) {
          return [
            { update_id: 10, message: { from: { id: 100 }, chat: { id: 100, type: "private" }, text: "/goals" } },
            { update_id: 11, message: { from: { id: 200 }, chat: { id: 200, type: "private" }, text: "not owner" } },
            { update_id: 12, message: { from: { id: 100 }, chat: { id: -100, type: "supergroup" }, text: "group" } },
          ];
        }
        return true;
      },
      async (apiBase) => {
        const transport = createTelegramTransport({
          token: "test-token",
          ownerId: "100",
          db,
          apiBase,
        });
        transport.onOwnerMessage(async (message, text) => seen.push({ chatId: message.chat.id, text }));
        assert.equal(await transport.pollOnce(), 3);
        assert.equal(transport.isConnected(), true);
        assert.deepEqual(seen, [{ chatId: 100, text: "/goals" }]);
        assert.equal(requests[0].path, "/bottest-token/getUpdates");
        assert.deepEqual(requests[0].payload.allowed_updates, ["message"]);
        assert.equal(requests[0].payload.timeout, 25);
        assert.equal(db.prepare("SELECT value FROM state WHERE key = 'telegram:update_offset'").get().value, "13");
      },
    );
  });
});

test("a photo or a document on Telegram reaches her instead of being dropped", async () => {
  await withDb(async (db) => {
    const seen = [];
    await withApi(
      async (request) => {
        if (request.url.endsWith("/getUpdates")) {
          return [
            {
              update_id: 20,
              message: {
                from: { id: 100 },
                chat: { id: 100, type: "private" },
                photo: [
                  { file_id: "small", width: 90, height: 90 },
                  { file_id: "large", width: 1280, height: 1280 },
                ],
              },
            },
            {
              update_id: 21,
              message: {
                from: { id: 100 },
                chat: { id: 100, type: "private" },
                caption: "read this",
                document: { file_id: "doc-1", file_name: "brief.pdf", mime_type: "application/pdf" },
              },
            },
            {
              update_id: 22,
              message: {
                from: { id: 100 },
                chat: { id: 100, type: "private" },
                sticker: { file_id: "sticker-1", emoji: "😂" },
              },
            },
          ];
        }
        return true;
      },
      async (apiBase) => {
        const transport = createTelegramTransport({ token: "test-token", ownerId: "100", db, apiBase });
        transport.onOwnerMessage(async (message, text) =>
          seen.push({ photo: Boolean(message.photo), document: Boolean(message.document), text }),
        );
        await transport.pollOnce();
        // A picture with no words still has to reach her; a sticker still has nothing
        // for her to answer.
        assert.deepEqual(seen, [
          { photo: true, document: false, text: "" },
          { photo: false, document: true, text: "read this" },
        ]);
      },
    );
  });
});

test("when owner ID is unset Telegram reveals the sender's ID once and processes no messages", async () => {
  await withDb(async (db) => {
    const sent = [];
    let poll = 0;
    await withApi(
      async (request, body) => {
        if (request.url.endsWith("/getUpdates")) {
          poll += 1;
          return poll === 1
            ? [{ update_id: 1, message: { from: { id: 321 }, chat: { id: 321, type: "private" }, text: "hello" } }]
            : [{ update_id: 2, message: { from: { id: 654 }, chat: { id: 654, type: "private" }, text: "hello" } }];
        }
        if (request.url.endsWith("/sendMessage")) {
          sent.push(JSON.parse(body));
          return { message_id: sent.length };
        }
        return true;
      },
      async (apiBase) => {
        const transport = createTelegramTransport({ token: "test-token", ownerId: "", db, apiBase });
        const handled = [];
        transport.onOwnerMessage(async (_message, text) => handled.push(text));
        await transport.pollOnce();
        await transport.pollOnce();
        assert.equal(sent.length, 1);
        assert.match(sent[0].text, /321/);
        assert.deepEqual(handled, []);
        assert.equal(
          db.prepare("SELECT value FROM state WHERE key = 'telegram:owner_id_revealed'").get().value,
          "true",
        );
      },
    );
  });
});

test("Telegram replies split at API length limit and typing stops promptly", async () => {
  const sent = [];
  const actions = [];
  await withApi(
    async (request, body) => {
      if (request.url.endsWith("/sendMessage")) {
        sent.push(JSON.parse(body));
        return { message_id: sent.length };
      }
      if (request.url.endsWith("/sendChatAction")) {
        actions.push(JSON.parse(body));
        return true;
      }
      return true;
    },
    async (apiBase) => {
      const transport = createTelegramTransport({ token: "test-token", ownerId: "100", apiBase });
      await transport.sendText(100, "x".repeat(5000));
      const result = await transport.withTyping(100, async () => "finished");
      assert.equal(result, "finished");
      assert.equal(sent.length, 2);
      assert.ok(sent.every((part) => part.text.length <= 4096));
      assert.equal(actions.length, 1);
    },
  );
});

test("proactive message falls back to connected Telegram and writes an audit event", async () => {
  await withDb(async (db) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-failover-test-"));
    try {
      const sock = {
        user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
        async sendMessage() {
          throw new Error("WhatsApp is disconnected");
        },
      };
      const telegramSent = [];
      let ownerHandler;
      let providerCalls = 0;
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
          telegramSent.push({ to, text });
          return { ok: true };
        },
      };
      const runtime = await initSpectra({
        sock,
        db,
        telegramTransport: telegram,
        env: { SPECTRA_ENABLED: "true", SPECTRA_PRIMARY: "whatsapp", TELEGRAM_OWNER_ID: "100" },
        provider: {
          async generate() {
            providerCalls += 1;
            return { text: "", toolCalls: [] };
          },
        },
      });
      try {
        const result = await runtime.sendProactive("A scheduled check-in", { kind: "checkin" });
        assert.deepEqual(result, { ok: true });
        assert.deepEqual(telegramSent, [{ to: "100", text: "A scheduled check-in\n\n(Sent here because whatsapp is not connected.)" }]);
        await ownerHandler({ chat: { id: 100 } }, "/status");
        assert.equal(telegramSent.length, 2);
        assert.match(telegramSent[1].text, /Spectra database: ready/);
        assert.equal(providerCalls, 0);
        const scheduler = createScheduler({
          db,
          sendText: (text, metadata) => runtime.sendProactive(text, metadata),
          provider: {
            async generate() {
              providerCalls += 1;
              return { text: "Good morning, owner." };
            },
          },
          env: { SPECTRA_ROUTE_CHECKIN: "mock/checkin" },
          timezone: "Africa/Lagos",
          morning: "07:30",
          evening: "21:00",
          now: () => Date.UTC(2027, 5, 1, 6, 31),
        });
        const checkin = await scheduler.tick();
        assert.deepEqual(checkin.sentCheckins, ["morning"]);
        assert.equal(providerCalls, 1);
        assert.equal(telegramSent[2].text, "Good morning, owner.\n\n(Sent here because whatsapp is not connected.)");
        // The proactive send now chooses a connected channel before sending, so
        // there is no failed attempt to fail over from: the choice itself is audited.
        const audit = db.prepare("SELECT event, detail FROM audit_log WHERE event = 'proactive_channel'").all();
        assert.equal(audit.length, 2);
        assert.ok(audit.every((entry) => entry.detail.includes('"chosen":"telegram"')));
        const reasons = audit.map((entry) => JSON.parse(entry.detail).reason).sort();
        // The pinned channel (WhatsApp) is down both times, so she uses Telegram and says why;
        // speaking on Telegram does not move the pin.
        assert.deepEqual(reasons, ["pinned_down_fallback", "pinned_down_fallback"]);
        assert.equal(db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE event = 'transport_failover'").get().c, 0);
        assert.ok(audit.every((entry) => !entry.detail.includes("A scheduled check-in")));
        assert.equal(
          db.prepare("SELECT event FROM audit_log WHERE event = 'checkin_sent'").get().event,
          "checkin_sent",
        );
      } finally {
        await runtime.stop();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("Telegram voice-note delivery uploads MP3 via sendVoice with a duration", async () => {
  let request;
  const transport = createTelegramTransport({
    token: "test-token",
    ownerId: "100",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  await transport.sendVoice("100", Buffer.from("mp3"), {
    mimetype: "audio/mpeg",
    fileName: "spectra.mp3",
    duration: 3,
  });
  assert.match(request.url, /\/sendVoice$/);
  assert.equal(request.options.body.get("chat_id"), "100");
  assert.equal(request.options.body.get("duration"), "3");
  assert.equal(request.options.body.get("voice").name, "spectra.mp3");
});

test("a failed poll records the cause, not only that it failed", async () => {
  await withDb(async (db) => {
    const errors = [];
    await withApi(
      async (request) => {
        if (request.url.endsWith("/getUpdates")) throw new Error("upstream is unwell");
        return true;
      },
      async (apiBase) => {
        const transport = createTelegramTransport({
          token: "test-token",
          ownerId: "100",
          db,
          apiBase,
          onError: (detail) => errors.push(detail),
        });
        transport.start();
        for (let i = 0; i < 100 && !errors.length; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
        await transport.stop();

        assert.ok(errors.length, "the failed poll is reported");
        assert.equal(errors[0].code, "TELEGRAM_POLL_FAILED");
        // The reason used to be discarded, leaving 83 failures that said only status: null.
        assert.match(errors[0].message, /\(500\)/);
      },
    );
  });
});

test("a polling outage is reported once, again at the tenth attempt, and closed with a recovery", async () => {
  await withDb(async (db) => {
    let updates = 0;
    const errors = [];
    const transport = createTelegramTransport({
      token: "test-token",
      ownerId: "100",
      db,
      initialBackoffMs: 1,
      onError: (detail) => errors.push(detail),
      fetchImpl: async () => {
        updates += 1;
        // Ten failed polls, then the link is back. A real long poll holds the
        // connection; without a pause the loop would spin in microtasks and starve
        // every timer in this test.
        if (updates > 10) await new Promise((resolve) => setTimeout(resolve, 5));
        if (updates <= 10)
          return new Response(JSON.stringify({ ok: false, description: "Bad Gateway" }), {
            status: 502,
            headers: { "content-type": "application/json" },
          });
        return new Response(JSON.stringify({ ok: true, result: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    transport.start();
    for (let i = 0; i < 400 && !errors.some((detail) => detail.code === "TELEGRAM_POLL_RECOVERED"); i += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    await transport.stop();

    const failed = errors.filter((detail) => detail.code === "TELEGRAM_POLL_FAILED");
    assert.deepEqual(failed.map((detail) => detail.failures), [1, 10]);
    assert.equal(failed[0].status, 502);
    const recovered = errors.find((detail) => detail.code === "TELEGRAM_POLL_RECOVERED");
    assert.ok(recovered, "the end of the outage is reported");
    assert.equal(recovered.failures, 10);
  });
});

function pollResponse(result) {
  return new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function ownerUpdate(id, text) {
  return { update_id: id, message: { from: { id: 100 }, chat: { id: 100, type: "private" }, text } };
}

test("a turn that never finishes does not stop Telegram from being read", async () => {
  const seen = [];
  let calls = 0;
  const transport = createTelegramTransport({
    token: "test-token",
    ownerId: "100",
    initialBackoffMs: 1,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return pollResponse([ownerUpdate(1, "first")]);
      if (calls === 2) return pollResponse([ownerUpdate(2, "second")]);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return pollResponse([]);
    },
  });
  transport.onOwnerMessage(async (_message, text) => {
    seen.push(text);
    // The first turn hangs for good, as a stuck model call or send would.
    if (text === "first") await new Promise(() => {});
  });
  transport.start();
  for (let i = 0; i < 100 && !seen.includes("second"); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  await transport.stop();
  assert.deepEqual(seen, ["first", "second"], "the message after a stuck turn is still delivered");
});

test("an error reporter that throws does not end polling", async () => {
  let calls = 0;
  let recovered = false;
  const transport = createTelegramTransport({
    token: "test-token",
    ownerId: "100",
    initialBackoffMs: 1,
    onError: (detail) => {
      if (detail.code === "TELEGRAM_POLL_RECOVERED") recovered = true;
      throw new Error("audit write failed");
    },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new Error("fetch failed");
      await new Promise((resolve) => setTimeout(resolve, 5));
      return pollResponse([]);
    },
  });
  transport.start();
  for (let i = 0; i < 100 && calls < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  await transport.stop();
  assert.ok(calls >= 4, "polling carried on after the reporter threw");
  assert.ok(recovered, "recovery was still reported");
});

test("a poll that ignores its own timeout is restarted by the watchdog", async () => {
  let calls = 0;
  const errors = [];
  const transport = createTelegramTransport({
    token: "test-token",
    ownerId: "100",
    initialBackoffMs: 1,
    stallMs: 60,
    onError: (detail) => errors.push(detail.code),
    fetchImpl: async () => {
      calls += 1;
      // The first request never answers and never honours the abort signal.
      if (calls === 1) return new Promise(() => {});
      await new Promise((resolve) => setTimeout(resolve, 5));
      return pollResponse([]);
    },
  });
  transport.start();
  for (let i = 0; i < 100 && calls < 3; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  await transport.stop();
  assert.ok(calls >= 3, "a fresh poll started after the stall");
  assert.ok(errors.includes("TELEGRAM_POLL_STALLED"), "the stall is reported");
});
