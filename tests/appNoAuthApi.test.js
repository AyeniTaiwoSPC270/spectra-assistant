import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createPairingCode, revokeDevice } from "../lib/spectra/devices.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";

/**
 * The deployed dashboard runs with web auth off. A browser still has to send the CSRF header there,
 * but the phone app has no such header: it has its own token, and a valid one must be enough.
 */
async function withNoAuthApi(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-noauth-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const appChat = {
    send: async (id, text) => {
      sent.push({ id, text });
      return { ok: true, status: 202, messageId: 7 };
    },
    working: () => new Set(),
  };
  const api = createSpectraApi({
    db,
    runtime: { events: new EventEmitter(), appChat },
    env: { SPECTRA_WEB_NO_AUTH: "true", SPECTRA_WEB_ORIGIN: "http://localhost:5173" },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  const paired = await (
    await fetch(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: createPairingCode(db).code, name: "Pixel" }) })
  ).json();
  const post = (url, body, token) =>
    fetch(`${base}${url}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  try {
    await run({ base, db, post, token: paired.token, deviceId: paired.deviceId, sent });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("with web auth off, a paired phone can write without the browser's CSRF header", async () => {
  await withNoAuthApi(async ({ post, token, sent }) => {
    const response = await post("/api/app/channels/general/messages", { text: "hello" }, token);
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { accepted: true, messageId: 7 });
    assert.deepEqual(sent, [{ id: "general", text: "hello" }]);
    assert.equal((await post("/api/app/channels", { name: "jobs" }, token)).status, 201);
    assert.equal((await post("/api/app/channels/general/read", { through: 0 }, token)).status, 200);
  });
});

test("with web auth off, a write with no token still needs the CSRF header", async () => {
  await withNoAuthApi(async ({ post, sent }) => {
    const response = await post("/api/app/channels/general/messages", { text: "hello" });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, "CSRF_REQUIRED");
    assert.deepEqual(sent, []);
  });
});

test("with web auth off, a wrong token is no better than none for a write", async () => {
  await withNoAuthApi(async ({ post, sent }) => {
    const wrong = `spd_${"a".repeat(64)}`;
    assert.equal((await post("/api/app/channels/general/messages", { text: "hello" }, wrong)).status, 403);
    assert.equal((await post("/api/app/channels/general/messages", { text: "hello" }, "not-a-token")).status, 403);
    assert.deepEqual(sent, []);
  });
});

test("with web auth off, a revoked phone's writes stop at once", async () => {
  await withNoAuthApi(async ({ db, post, token, deviceId }) => {
    assert.equal((await post("/api/app/channels/general/messages", { text: "one" }, token)).status, 202);
    revokeDevice(db, deviceId);
    assert.equal((await post("/api/app/channels/general/messages", { text: "two" }, token)).status, 403);
  });
});

test("with web auth off, reads work with or without a token", async () => {
  await withNoAuthApi(async ({ base, token }) => {
    assert.equal((await fetch(`${base}/api/app/home`)).status, 200);
    assert.equal((await fetch(`${base}/api/app/home`, { headers: { authorization: `Bearer ${token}` } })).status, 200);
    assert.equal((await fetch(`${base}/api/app/home`, { headers: { authorization: `Bearer spd_${"b".repeat(64)}` } })).status, 200);
  });
});

test("a paired phone still cannot unpair another when web auth is off", async () => {
  await withNoAuthApi(async ({ base, token }) => {
    const response = await fetch(`${base}/api/devices/1`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, "FORBIDDEN");
  });
});
