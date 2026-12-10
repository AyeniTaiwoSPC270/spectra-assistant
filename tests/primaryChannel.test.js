import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";
import {
  getPrimaryChannel,
  parsePrimaryRequest,
  resolveDestination,
  setPrimaryChannel,
} from "../lib/spectra/primaryChannel.js";

function withDb(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-primary-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(body(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

test("the pinned channel defaults to Telegram and can be changed to WhatsApp or the app", () =>
  withDb((db) => {
    assert.equal(getPrimaryChannel(db), "telegram");
    const connected = () => true;
    assert.deepEqual(setPrimaryChannel(db, "whatsapp", { isConnected: connected }), { ok: true, channel: "whatsapp" });
    assert.equal(getPrimaryChannel(db), "whatsapp");
    assert.equal(setPrimaryChannel(db, "app", { isConnected: connected }).ok, true);
    assert.equal(getPrimaryChannel(db), "app");
  }));

test("she refuses to pin a channel that is not connected, and an unknown channel", () =>
  withDb((db) => {
    const result = setPrimaryChannel(db, "whatsapp", { isConnected: (channel) => channel !== "whatsapp" });
    assert.equal(result.ok, false);
    assert.equal(result.code, "NOT_CONNECTED");
    assert.equal(getPrimaryChannel(db), "telegram", "nothing changed");
    assert.equal(setPrimaryChannel(db, "signal", { isConnected: () => true }).code, "UNKNOWN_CHANNEL");
  }));

test("things she starts herself go to the pinned channel; replies go back where the owner wrote from", () => {
  const up = () => true;
  assert.deepEqual(resolveDestination({ primary: "telegram", isConnected: up, lastUsed: "whatsapp" }), { channel: "telegram", fellBack: false });
  assert.deepEqual(resolveDestination({ primary: "telegram", isConnected: up, replyTo: "whatsapp" }), { channel: "whatsapp", fellBack: false });
});

test("when the pinned channel is down she uses the other connected one last used and says so; with none connected she holds on the pinned one", () => {
  const onlyApp = (channel) => channel === "app";
  const down = resolveDestination({ primary: "telegram", isConnected: onlyApp, lastUsed: "app" });
  assert.deepEqual(down, { channel: "app", fellBack: true, because: "telegram is not connected" });
  const prefersLastUsed = resolveDestination({ primary: "telegram", isConnected: (c) => c !== "telegram", lastUsed: "whatsapp" });
  assert.equal(prefersLastUsed.channel, "whatsapp");
  const none = resolveDestination({ primary: "telegram", isConnected: () => false, lastUsed: "whatsapp" });
  assert.deepEqual(none, { channel: "telegram", fellBack: false, held: true });
});

test("/primary shows the pin, changes it, and refuses a channel that is down", () =>
  withDb(async (db) => {
    const up = (channel) => channel !== "whatsapp";
    const run = (args) => handleDirectCommand({ command: "primary", args, db, env: {}, isChannelConnected: up });
    assert.match(await run([]), /start things on telegram/);
    assert.match(await run(["app"]), /Done\. I will start things on app/);
    assert.equal(getPrimaryChannel(db), "app");
    assert.match(await run(["whatsapp"]), /not connected/);
    assert.equal(getPrimaryChannel(db), "app", "a refused change leaves the pin alone");
    assert.match(await run(["signal"]), /Choose telegram, whatsapp or app/);
  }));

test("the owner can say it plainly or with /primary", () => {
  assert.equal(parsePrimaryRequest("/primary whatsapp"), "whatsapp");
  assert.equal(parsePrimaryRequest("/primary Telegram"), "telegram");
  assert.equal(parsePrimaryRequest("make WhatsApp your main channel"), "whatsapp");
  assert.equal(parsePrimaryRequest("message me on the app from now on"), "app");
  assert.equal(parsePrimaryRequest("switch my primary channel to telegram please"), "telegram");
  assert.equal(parsePrimaryRequest("what's the weather on whatsapp status"), null);
  assert.equal(parsePrimaryRequest("/primary"), null);
});
