import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { archiveDeadSession, normalizePhoneDigits, startWhatsAppPairing } from "../lib/spectra/whatsappLink.js";

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
  };
  return child;
}

function pairingWith(child) {
  return startWhatsAppPairing({
    phoneDigits: "2348012345678",
    sessionDir: "session",
    cwd: tmpdir(),
    spawnImpl: () => child,
    env: {},
    codeTimeoutMs: 5_000,
  });
}

test("the number is taken as international digits, and a local number is refused", () => {
  assert.equal(normalizePhoneDigits("+234 801 234 5678"), "2348012345678");
  assert.equal(normalizePhoneDigits("08012345678"), "08012345678");
  assert.equal(normalizePhoneDigits("12345"), "");
  assert.equal(normalizePhoneDigits(""), "");
  assert.equal(normalizePhoneDigits(undefined), "");
});

test("a logged-out session is moved aside, never deleted, so a new link can start", () => {
  const root = mkdtempSync(path.join(tmpdir(), "spectra-link-"));
  const sessionDir = path.join(root, "session");
  mkdirSync(sessionDir);
  writeFileSync(path.join(sessionDir, "creds.json"), "{}");
  const archived = archiveDeadSession({ sessionDir, now: Date.UTC(2026, 10, 16, 12) });
  assert.equal(existsSync(sessionDir), false);
  assert.ok(archived.startsWith(`${sessionDir}.dead-`));
  assert.deepEqual(readdirSync(archived), ["creds.json"]);
  assert.equal(archiveDeadSession({ sessionDir }), null);
});

test("the pairing code is lifted out of the script output and a clean exit means linked", async () => {
  const child = fakeChild();
  const attempt = pairingWith(child);
  child.stdout.write("Pairing the number ending 5678 with a code instead of a QR.\n");
  child.stdout.write("Pairing code: ABCD2345\n");
  assert.equal(await attempt.code, "ABCD2345");
  child.emit("close", 0);
  assert.deepEqual(await attempt.done, { ok: true, message: "Linked." });
});

test("a refused pairing reports WhatsApp's own words instead of an exit code", async () => {
  const child = fakeChild();
  const attempt = pairingWith(child);
  child.stdout.write("WhatsApp refused the pairing code: bad request.\n");
  child.emit("close", 1);
  await assert.rejects(attempt.code, /bad request/);
  assert.deepEqual(await attempt.done, { ok: false, message: "WhatsApp refused the pairing code: bad request." });
});

test("QR mode asks the script for the payload and hands every rotation to the caller", async () => {
  const child = fakeChild();
  const spawnArgs = [];
  const seen = [];
  const attempt = startWhatsAppPairing({
    mode: "qr",
    sessionDir: "session",
    cwd: tmpdir(),
    spawnImpl: (command, args) => {
      spawnArgs.push(...args);
      return child;
    },
    env: {},
    codeTimeoutMs: 5_000,
    onQr: async (payload) => seen.push(payload),
  });
  assert.ok(spawnArgs.includes("--qr"), "the script is asked for a machine-readable payload");
  assert.equal(spawnArgs.includes("--code"), false, "QR mode must not ask for a pairing code");

  child.stdout.write("Scan this with WhatsApp on the second number:\n");
  child.stdout.write("QR payload: 2@FirstRef\n");
  assert.equal(await attempt.code, "2@FirstRef");
  // WhatsApp rotates the code; the caller needs every refresh, not just the first.
  child.stdout.write("QR payload: 2@SecondRef\n");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(seen, ["2@FirstRef", "2@SecondRef"]);
  child.emit("close", 0);
  assert.deepEqual(await attempt.done, { ok: true, message: "Linked." });
});

test("QR mode that never receives a payload says so in its own words", async () => {
  const child = fakeChild();
  const attempt = startWhatsAppPairing({
    mode: "qr",
    sessionDir: "session",
    cwd: tmpdir(),
    spawnImpl: () => child,
    env: {},
    codeTimeoutMs: 20,
  });
  await assert.rejects(attempt.code, /did not offer a QR code/);
});

test("a failing QR sender does not break the attempt", async () => {
  const child = fakeChild();
  const attempt = startWhatsAppPairing({
    mode: "qr",
    sessionDir: "session",
    cwd: tmpdir(),
    spawnImpl: () => child,
    env: {},
    codeTimeoutMs: 5_000,
    onQr: async () => {
      throw new Error("telegram said no");
    },
  });
  child.stdout.write("QR payload: 2@Ref\n");
  assert.equal(await attempt.code, "2@Ref");
  await new Promise((resolve) => setImmediate(resolve));
  child.emit("close", 0);
  assert.deepEqual(await attempt.done, { ok: true, message: "Linked." });
});

test("a script that never offers a code fails instead of waiting forever", async () => {
  const child = fakeChild();
  const attempt = startWhatsAppPairing({
    phoneDigits: "2348012345678",
    sessionDir: "session",
    cwd: tmpdir(),
    spawnImpl: () => child,
    env: {},
    codeTimeoutMs: 20,
  });
  await assert.rejects(attempt.code, /did not offer a pairing code/);
});
