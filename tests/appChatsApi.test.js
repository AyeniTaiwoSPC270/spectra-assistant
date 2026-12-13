import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { createPairingCode } from "../lib/spectra/devices.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { hashPassphrase } from "../lib/spectra/api/auth.js";
import { sharedIncognito } from "../lib/spectra/incognito.js";

const T = Date.UTC(2026, 11, 13, 9, 0);

async function withApi(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-chats-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const events = new EventEmitter();
  const seen = [];
  events.on("event", (event) => seen.push(event));
  const api = createSpectraApi({
    db,
    runtime: { events, appChat: { send: async () => ({ ok: true, status: 202, messageId: 1 }), working: () => new Set() } },
    env: { SPECTRA_WEB_PASSPHRASE_HASH: await hashPassphrase("correct horse battery staple"), SPECTRA_WEB_ORIGIN: "http://localhost:5173" },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  const paired = await (
    await fetch(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: createPairingCode(db).code, name: "Pixel" }) })
  ).json();
  const auth = { authorization: `Bearer ${paired.token}`, "content-type": "application/json" };
  const call = (method, url, body) => fetch(`${base}${url}`, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    await run({ base, db, call, seen });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("every chat route needs a paired phone", async () => {
  await withApi(async ({ base }) => {
    for (const [method, url] of [["GET", "/api/app/chats"], ["POST", "/api/app/chats"], ["PATCH", "/api/app/chats/1"], ["DELETE", "/api/app/chats/1"]]) {
      assert.equal((await fetch(`${base}${url}`, { method })).status, 401, `${method} ${url}`);
    }
  });
});

test("a chat is created, listed after Main, renamed, pinned and deleted", async () => {
  await withApi(async ({ call, seen }) => {
    const made = await call("POST", "/api/app/chats", {});
    assert.equal(made.status, 201);
    const chat = await made.json();
    assert.equal(chat.incognito, false);
    assert.match(chat.id, /^\d+$/);

    let list = (await (await call("GET", "/api/app/chats")).json()).items;
    assert.deepEqual(list.map((row) => [row.id, row.title, row.main]), [["general", "Main", true], [chat.id, "New chat", false]]);

    const patched = await (await call("PATCH", `/api/app/chats/${chat.id}`, { title: "  Exam   prep ", pinned: true })).json();
    assert.deepEqual(patched, { id: chat.id, title: "Exam prep", pinned: true });
    list = (await (await call("GET", "/api/app/chats")).json()).items;
    assert.equal(list[1].title, "Exam prep");
    assert.equal(list[1].pinned, true);

    assert.equal((await (await call("DELETE", `/api/app/chats/${chat.id}`)).json()).removed, true);
    assert.deepEqual((await (await call("GET", "/api/app/chats")).json()).items.map((row) => row.id), ["general"]);
    assert.deepEqual(seen.filter((e) => e.type === "chat").map((e) => e.action), ["created", "updated", "archived"]);
  });
});

test("a search finds a chat by its text, and a bad request is refused with a code", async () => {
  await withApi(async ({ call, db }) => {
    const store = createChannelStore(db);
    const { id } = store.createChat(T);
    store.addMessage(id, { role: "user", text: "how do I cook efo riro" }, T + 1);
    const hits = (await (await call("GET", "/api/app/chats?q=efo")).json()).items;
    assert.deepEqual(hits.map((row) => row.id), [String(id)]);
    assert.equal((await call("PATCH", `/api/app/chats/${id}`, {})).status, 400);
    assert.equal((await call("PATCH", `/api/app/chats/${id}`, { title: "   " })).status, 400);
    assert.equal((await call("PATCH", `/api/app/chats/${id}`, { nonsense: 1 })).status, 400);
    assert.equal((await call("PATCH", "/api/app/chats/9999", { title: "x" })).status, 404);
    assert.equal((await call("PATCH", "/api/app/chats/general", { title: "x" })).status, 404, "Main cannot be renamed");
    assert.equal((await call("DELETE", "/api/app/chats/general")).status, 404, "Main cannot be deleted");
  });
});

test("an incognito chat is created in memory, readable through the channel route, and dropped by delete", async () => {
  await withApi(async ({ call, db }) => {
    const before = db.prepare("SELECT COUNT(*) n FROM channels").get().n;
    const made = await (await call("POST", "/api/app/chats", { incognito: true })).json();
    assert.equal(made.incognito, true);
    assert.match(made.id, /^i-[a-z0-9]{10}$/);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM channels").get().n, before, "no row was written");

    sharedIncognito.add(made.id, { role: "user", text: "hello" });
    const page = await (await call("GET", `/api/app/channels/${made.id}/messages`)).json();
    assert.deepEqual(page.items.map((m) => m.text), ["hello"]);
    const listed = (await (await call("GET", "/api/app/chats")).json()).items;
    assert.equal(listed.some((row) => row.id === made.id), false, "incognito chats are never in the history");

    assert.equal((await (await call("DELETE", `/api/app/chats/${made.id}`)).json()).removed, true);
    assert.equal((await call("GET", `/api/app/channels/${made.id}/messages`)).status, 404);
  });
});
