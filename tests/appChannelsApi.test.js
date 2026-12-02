import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAgentStore } from "../lib/spectra/agentTeam.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { createPairingCode } from "../lib/spectra/devices.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { hashPassphrase } from "../lib/spectra/api/auth.js";

const T = Date.UTC(2026, 11, 2, 9, 0);

async function withApi(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-channels-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const appChat = {
    send: async (id, text) => {
      sent.push({ id, text });
      if (text === "nope") return { ok: false, status: 404, code: "NO_CHANNEL", message: "That channel does not exist." };
      return { ok: true, status: 202, messageId: 7 };
    },
    working: () => new Set(),
  };
  const api = createSpectraApi({
    db,
    runtime: { events: new EventEmitter(), appChat },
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
    await run({ base, db, call, sent });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("every channel route needs a paired phone", async () => {
  await withApi(async ({ base }) => {
    for (const [method, url] of [["POST", "/api/app/channels"], ["GET", "/api/app/channels/general/messages"], ["POST", "/api/app/channels/general/messages"], ["POST", "/api/app/channels/general/read"], ["DELETE", "/api/app/channels/1"]]) {
      assert.equal((await fetch(`${base}${url}`, { method })).status, 401, `${method} ${url}`);
    }
  });
});

test("a channel is created, shows on Home, and can be archived", async () => {
  await withApi(async ({ call, db }) => {
    createAgentStore(db).create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T);
    const made = await call("POST", "/api/app/channels", { name: "Jobs", agent: "scout" });
    assert.equal(made.status, 201);
    const channel = await made.json();
    assert.deepEqual({ name: channel.name, agent: channel.agent }, { name: "jobs", agent: "scout" });

    const home = await (await call("GET", "/api/app/home")).json();
    assert.deepEqual(home.channels.map((c) => c.id), ["general", String(channel.id)]);
    assert.equal(home.channels[1].name, "#jobs");
    assert.equal(home.channels[1].agent.name, "scout");

    assert.equal((await (await call("DELETE", `/api/app/channels/${channel.id}`)).json()).removed, true);
    assert.deepEqual((await (await call("GET", "/api/app/home")).json()).channels.map((c) => c.id), ["general"]);
  });
});

test("a bad create says why, with a code", async () => {
  await withApi(async ({ call }) => {
    const bad = await call("POST", "/api/app/channels", { name: "9 lives" });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, "BAD_NAME");
    assert.equal((await (await call("POST", "/api/app/channels", { name: "general" })).json()).error.code, "RESERVED");
    assert.equal((await (await call("POST", "/api/app/channels", { name: "jobs", agent: "nobody" })).json()).error.code, "NO_SUCH_AGENT");
    assert.equal((await call("POST", "/api/app/channels", { name: "jobs", surprise: 1 })).status, 400, "unknown fields are refused");
  });
});

test("messages are read for #general and for a topic channel, with paging", async () => {
  await withApi(async ({ call, db }) => {
    const insert = db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, ?, ?)");
    insert.run("user", "g1", "telegram", T);
    insert.run("assistant", "g2", "telegram", T + 1);
    insert.run("user", "g3", "web", T + 2);
    const general = await (await call("GET", "/api/app/channels/general/messages?limit=2")).json();
    assert.deepEqual(general.items.map((m) => m.text), ["g2", "g3"]);
    assert.equal(general.hasMore, true);

    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    const ids = [1, 2, 3].map((i) => store.addMessage(id, { role: i === 2 ? "assistant" : "user", text: `t${i}` }, T + i));
    assert.deepEqual((await (await call("GET", `/api/app/channels/${id}/messages`)).json()).items.map((m) => m.text), ["t1", "t2", "t3"]);
    assert.deepEqual((await (await call("GET", `/api/app/channels/${id}/messages?afterId=${ids[0]}`)).json()).items.map((m) => m.text), ["t2", "t3"]);
    assert.deepEqual((await (await call("GET", `/api/app/channels/${id}/messages?beforeId=${ids[2]}&limit=1`)).json()).items.map((m) => m.text), ["t2"]);
  });
});

test("an unknown channel, a bad id and a bad query are refused", async () => {
  await withApi(async ({ call }) => {
    assert.equal((await call("GET", "/api/app/channels/99/messages")).status, 404);
    assert.equal((await call("GET", "/api/app/channels/abc/messages")).status, 404);
    assert.equal((await call("GET", "/api/app/channels/general/messages?limit=0")).status, 400);
    assert.equal((await call("GET", "/api/app/channels/general/messages?beforeId=x")).status, 400);
    assert.equal((await call("POST", "/api/app/channels/99/read", { through: 1 })).status, 404);
    assert.equal((await call("DELETE", "/api/app/channels/abc")).status, 400);
  });
});

test("sending hands the text to the pipeline and answers 202 at once", async () => {
  await withApi(async ({ call, sent }) => {
    const response = await call("POST", "/api/app/channels/general/messages", { text: "hello" });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { accepted: true, messageId: 7 });
    assert.deepEqual(sent, [{ id: "general", text: "hello" }]);
  });
});

test("a pipeline refusal comes back with its status and code", async () => {
  await withApi(async ({ call }) => {
    const refused = await call("POST", "/api/app/channels/general/messages", { text: "nope" });
    assert.equal(refused.status, 404);
    assert.equal((await refused.json()).error.code, "NO_CHANNEL");
    assert.equal((await call("POST", "/api/app/channels/abc/messages", { text: "hi" })).status, 404);
    assert.equal((await call("POST", "/api/app/channels/general/messages", {})).status, 400);
  });
});

test("reading a channel clears its unread badge on Home", async () => {
  await withApi(async ({ call, db }) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    const last = store.addMessage(id, { role: "assistant", text: "Found four." }, T);
    const before = await (await call("GET", "/api/app/home")).json();
    assert.deepEqual(before.channels[1].badge, { kind: "count", text: "1" });
    assert.equal((await call("POST", `/api/app/channels/${id}/read`, { through: last })).status, 200);
    assert.equal((await (await call("GET", "/api/app/home")).json()).channels[1].badge, null);
  });
});
