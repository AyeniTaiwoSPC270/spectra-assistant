import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  MAX_ACTIVE_CODES,
  MAX_DEVICES,
  MAX_FAILURES,
  PAIR_TTL_MS,
  createPairingCode,
  listDevices,
  redeemPairingCode,
  revokeDevice,
  verifyDeviceToken,
} from "../lib/spectra/devices.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { hashPassphrase } from "../lib/spectra/api/auth.js";

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-devices-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db, dir)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

const T = Date.UTC(2026, 11, 2, 9, 0);

test("a pairing code is readable, works once, and the token is only ever stored as a hash", async () => {
  await withDb(async (db) => {
    const made = createPairingCode(db, T);
    assert.match(made.code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    const paired = redeemPairingCode(db, made.code.toLowerCase().replace("-", " "), "Ada's Pixel 8", T + 1000);
    assert.equal(paired.ok, true);
    assert.match(paired.token, /^spd_[a-f0-9]{64}$/);
    assert.equal(paired.name, "Adas Pixel 8", "odd characters are dropped from the label");
    assert.equal(redeemPairingCode(db, made.code, "again", T + 2000).code, "BAD_CODE", "a code works once");
    const stored = db.prepare("SELECT token_hash FROM devices").get().token_hash;
    assert.notEqual(stored, paired.token);
    assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM devices").all()), new RegExp(paired.token.slice(4, 30)));
    assert.deepEqual(verifyDeviceToken(db, paired.token, T + 3000), { id: paired.deviceId, name: "Adas Pixel 8" });
    assert.equal(verifyDeviceToken(db, "spd_" + "0".repeat(64), T), null);
    assert.equal(verifyDeviceToken(db, "not a token", T), null);
  });
});

test("a code expires, and only a few can be outstanding at once", async () => {
  await withDb(async (db) => {
    const old = createPairingCode(db, T);
    assert.equal(redeemPairingCode(db, old.code, "x", T + PAIR_TTL_MS + 1).code, "BAD_CODE");
    const codes = Array.from({ length: MAX_ACTIVE_CODES + 2 }, (_, i) => createPairingCode(db, T + i).code);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM state WHERE key LIKE 'pair:code:%'").get().n, MAX_ACTIVE_CODES);
    assert.equal(redeemPairingCode(db, codes[0], "x", T + 100).code, "BAD_CODE", "the oldest made way");
    assert.equal(redeemPairingCode(db, codes.at(-1), "x", T + 100).ok, true);
  });
});

test("ten wrong guesses lock pairing and burn every outstanding code", async () => {
  await withDb(async (db) => {
    const live = createPairingCode(db, T);
    for (let i = 0; i < MAX_FAILURES; i += 1) assert.equal(redeemPairingCode(db, `WRONG-${i}00`, "x", T + i).code, "BAD_CODE");
    assert.equal(redeemPairingCode(db, live.code, "x", T + 100).code, "PAIRING_LOCKED", "even the right code is refused while locked");
    assert.equal(createPairingCode(db, T + 200).code, "PAIRING_LOCKED");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM devices").get().n, 0);
    // After the lock runs out, a fresh code works again; the burned one stays burned.
    const later = T + PAIR_TTL_MS + 5000;
    assert.equal(redeemPairingCode(db, live.code, "x", later).code, "BAD_CODE");
    const fresh = createPairingCode(db, later);
    assert.equal(redeemPairingCode(db, fresh.code, "x", later + 1).ok, true);
  });
});

test("a revoked phone stops working at once, and there is a ceiling on phones", async () => {
  await withDb(async (db) => {
    const tokens = [];
    for (let i = 0; i < MAX_DEVICES; i += 1) tokens.push(redeemPairingCode(db, createPairingCode(db, T + i).code, `Phone ${i}`, T + i));
    assert.ok(tokens.every((paired) => paired.ok));
    assert.equal(createPairingCode(db, T + 99).code, "TOO_MANY_DEVICES");
    assert.equal(listDevices(db).length, MAX_DEVICES);
    assert.equal(revokeDevice(db, tokens[0].deviceId, T + 100), true);
    assert.equal(revokeDevice(db, tokens[0].deviceId, T + 101), false);
    assert.equal(verifyDeviceToken(db, tokens[0].token, T + 102), null, "its token no longer works");
    assert.notEqual(verifyDeviceToken(db, tokens[1].token, T + 102), null, "the others are untouched");
    assert.equal(createPairingCode(db, T + 103).ok, true, "a place opened up");
  });
});

test("/pair, /devices and /unpair work from chat, and never show a token", async () => {
  await withDb(async (db) => {
    const talk = (command, args = []) => handleDirectCommand({ command, args, db, now: T, timezone: "Africa/Lagos", transport: "telegram" });
    assert.match(await talk("devices"), /No phones are paired/);
    const reply = await talk("pair");
    const code = reply.match(/[A-Z2-9]{4}-[A-Z2-9]{4}/)[0];
    const paired = redeemPairingCode(db, code, "Pixel", T + 1);
    assert.match(await talk("devices"), /#1 Pixel/);
    assert.doesNotMatch(await talk("devices"), /spd_/);
    assert.match(await talk("unpair", ["1"]), /Phone #1 is unpaired/);
    assert.match(await talk("unpair", ["1"]), /There is no paired phone #1/);
    assert.match(await talk("unpair", ["x"]), /Usage: \/unpair/);
    assert.equal(verifyDeviceToken(db, paired.token, T + 2), null);
  });
});

// --- through the real API --------------------------------------------------------------------

async function withApi(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-devices-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const events = new EventEmitter();
  const api = createSpectraApi({
    db,
    runtime: { events },
    env: { SPECTRA_WEB_PASSPHRASE_HASH: await hashPassphrase("correct horse battery staple"), SPECTRA_WEB_ORIGIN: "http://localhost:5173" },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, db, events });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const pair = (base, body) => fetch(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("a phone pairs over the API and then reads, writes and listens with only its token", async () => {
  await withApi(async ({ base, db, events }) => {
    assert.equal((await fetch(`${base}/api/status`)).status, 401, "no token, no access");
    assert.equal((await pair(base, { code: "NOPE-NOPE" })).status, 401);
    const { code } = createPairingCode(db);
    const response = await pair(base, { code, name: "Pixel 8" });
    assert.equal(response.status, 200);
    const { token } = await response.json();
    const auth = { authorization: `Bearer ${token}` };

    assert.equal((await fetch(`${base}/api/status`, { headers: auth })).status, 200);
    // A write needs no CSRF header for a phone: a token is what it proves.
    const write = await fetch(`${base}/api/goals`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ title: "From the phone" }) });
    assert.equal(write.status, 201, await write.clone().text());
    assert.equal(db.prepare("SELECT COUNT(*) n FROM goals WHERE title = 'From the phone'").get().n, 1);
    // A browser cookie session without the CSRF header is still refused.
    assert.equal((await fetch(`${base}/api/goals`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "x" }) })).status, 401);

    // The live stream carries a notice as it is sent.
    const stream = await fetch(`${base}/api/events`, { headers: auth });
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    await reader.read();
    events.emit("event", { type: "notice", ts: 1, kind: "run", text: "Done: your report" });
    const chunk = new TextDecoder().decode((await reader.read()).value);
    assert.match(chunk, /event: notice/);
    assert.match(chunk, /Done: your report/);
    await reader.cancel();

    // A wrong token, a malformed one and a revoked one are all refused.
    for (const bad of ["Bearer spd_" + "a".repeat(64), "Bearer nonsense", "Basic abc"])
      assert.equal((await fetch(`${base}/api/status`, { headers: { authorization: bad } })).status, 401, bad);
    revokeDevice(db, 1);
    assert.equal((await fetch(`${base}/api/status`, { headers: auth })).status, 401, "revoked");
  });
});

test("a phone cannot unpair another, and pairing attempts are rate limited", async () => {
  await withApi(async ({ base, db }) => {
    const first = await (await pair(base, { code: createPairingCode(db).code, name: "One" })).json();
    const second = await (await pair(base, { code: createPairingCode(db).code, name: "Two" })).json();
    const auth = { authorization: `Bearer ${first.token}` };
    const list = await (await fetch(`${base}/api/devices`, { headers: auth })).json();
    assert.deepEqual(list.items.map((item) => item.name), ["One", "Two"]);
    assert.doesNotMatch(JSON.stringify(list), /spd_|token/i);
    assert.equal((await fetch(`${base}/api/devices/${second.deviceId}`, { method: "DELETE", headers: auth })).status, 403);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM devices WHERE revoked_at IS NULL").get().n, 2);

    let limited = 0;
    for (let i = 0; i < 8; i += 1) if ((await pair(base, { code: "WRONG-CODE" })).status === 429) limited += 1;
    assert.ok(limited >= 2, "the address was slowed down");
  });
});
