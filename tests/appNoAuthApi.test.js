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

// Every write the phone makes, as the Android client sends it. With web auth off the phone has no CSRF
// header, only its device token, so each of these must accept that token and refuse a caller with neither.
// The bodies are minimal on purpose: a handler may answer 400 or 404, and only a CSRF refusal is a failure.
const PHONE_WRITES = [
  ["POST", "/api/app/runs", { goal: "Sort the invoices", review_plan: true }],
  ["POST", "/api/app/runs/1/go", {}],
  ["POST", "/api/app/runs/1/change", { note: "shorter" }],
  ["POST", "/api/runs/1/pause", {}],
  ["POST", "/api/runs/1/resume", {}],
  ["POST", "/api/runs/1/cancel", {}],
  ["POST", "/api/run-actions/1/approve", {}],
  ["POST", "/api/run-actions/1/reject", {}],
  ["POST", "/api/pending-actions/1/approve", {}],
  ["POST", "/api/pending-actions/1/reject", {}],
  ["POST", "/api/app/team", { name: "x" }],
  ["PATCH", "/api/app/team/scout", { role: "Finds prices" }],
  ["DELETE", "/api/app/team/scout", null],
  ["PATCH", "/api/memories/1", { content: "x" }],
  ["DELETE", "/api/memories/1", null],
  ["DELETE", "/api/app/memory?source=auto", null],
  ["DELETE", "/api/app/memory/lessons/1", null],
  ["POST", "/api/app/phone/requests/1/answer", { answered: false }],
];

test("with web auth off, every write the phone makes accepts its token and refuses a caller with neither", async () => {
  await withNoAuthApi(async ({ base, token }) => {
    const call = (method, url, body, bearer) =>
      fetch(`${base}${url}`, {
        method,
        headers: { "content-type": "application/json", ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: body === null ? undefined : JSON.stringify(body),
      });
    for (const [method, url, body] of PHONE_WRITES) {
      const withToken = await call(method, url, body, token);
      assert.notEqual(withToken.status, 403, `${method} ${url} must accept a paired phone, got ${withToken.status}`);
      const without = await call(method, url, body, null);
      assert.equal(without.status, 403, `${method} ${url} must refuse a caller with no token, got ${without.status}`);
      assert.equal((await without.json()).error.code, "CSRF_REQUIRED", `${method} ${url} must say why`);
    }
  });
});

test("with web auth off, sharing and transcribing accept the phone's token and refuse a caller with neither", async () => {
  await withNoAuthApi(async ({ base, token }) => {
    for (const url of ["/api/app/share?channel=general&kind=file&name=a.txt", "/api/app/voice/transcribe"]) {
      const withToken = await fetch(`${base}${url}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", authorization: `Bearer ${token}` },
        body: new Uint8Array(0),
      });
      assert.notEqual(withToken.status, 403, `POST ${url} must accept a paired phone, got ${withToken.status}`);
      const without = await fetch(`${base}${url}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(0) });
      assert.equal(without.status, 403, `POST ${url} must refuse a caller with no token, got ${without.status}`);
    }
  });
});
