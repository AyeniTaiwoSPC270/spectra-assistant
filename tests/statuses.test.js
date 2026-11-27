import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createStatusTools, listStatuses, pruneStatuses, saveStatus, statusAuthor, statusKind } from "../lib/spectra/statuses.js";

const NOW = Date.UTC(2026, 10, 19, 15, 0, 0);

function withTemp(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-statuses-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const root = path.join(dir, "statuses");
  return Promise.resolve(run({ db, root, dir })).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

function imageStatus({ id = "STATUS1", jid = "2348030000001@s.whatsapp.net", caption = "Lagos sunset", at = NOW } = {}) {
  return {
    key: { remoteJid: "status@broadcast", participant: jid, id },
    pushName: "Chidi",
    messageTimestamp: Math.floor(at / 1000),
    message: { imageMessage: { mimetype: "image/jpeg", caption } },
  };
}

test("a status she receives is kept, with its picture on disk", async () => {
  await withTemp(async ({ db, root }) => {
    assert.equal(statusKind(imageStatus()), "image");
    assert.equal(statusAuthor(imageStatus()), "2348030000001@s.whatsapp.net");

    const result = await saveStatus({
      db,
      root,
      message: imageStatus(),
      meta: { authorName: "Chidi" },
      download: async () => Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      now: NOW,
    });
    assert.equal(result.saved, true);
    assert.equal(result.kind, "image");

    const row = db.prepare("SELECT * FROM saved_statuses").get();
    assert.equal(row.author_name, "Chidi");
    assert.equal(row.caption, "Lagos sunset");
    assert.ok(existsSync(row.file_path));
    assert.equal(row.mimetype, "image/jpeg");
  });
});

test("the same status arriving twice is one row, not two", async () => {
  await withTemp(async ({ db, root }) => {
    const options = { db, root, meta: { authorName: "Chidi" }, download: async () => Buffer.from([1, 2, 3]), now: NOW };
    await saveStatus({ ...options, message: imageStatus() });
    await saveStatus({ ...options, message: imageStatus({ caption: "Lagos sunset, again" }) });
    const rows = db.prepare("SELECT caption FROM saved_statuses").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].caption, "Lagos sunset, again");
  });
});

test("yesterday's status is not resurrected by a history sync", async () => {
  await withTemp(async ({ db, root }) => {
    const result = await saveStatus({
      db,
      root,
      message: imageStatus({ at: NOW - 25 * 60 * 60 * 1000 }),
      meta: { authorName: "Chidi" },
      download: async () => Buffer.from([1]),
      now: NOW,
    });
    assert.equal(result.saved, false);
    assert.equal(result.reason, "EXPIRED");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM saved_statuses").get().count, 0);
  });
});

test("what she can read back names the person, the kind and the time", async () => {
  await withTemp(async ({ db, root }) => {
    await saveStatus({
      db,
      root,
      message: imageStatus(),
      meta: { authorName: "Chidi" },
      download: async () => Buffer.from([1, 2, 3]),
      now: NOW,
    });
    await saveStatus({
      db,
      root,
      message: {
        key: { remoteJid: "status@broadcast", participant: "2348030000002@s.whatsapp.net", id: "STATUS2" },
        pushName: "Amina",
        messageTimestamp: Math.floor((NOW - 3_600_000) / 1000),
        message: { conversation: "Good morning" },
      },
      meta: { authorName: "Amina" },
      now: NOW,
    });
    const rows = listStatuses(db, { author: "chidi", now: NOW });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].author_name, "Chidi");

    const tools = createStatusTools({ db, root, timezone: "Africa/Lagos", now: () => NOW });
    const read = await tools.execute("read_statuses", {});
    assert.equal(read.ok, true);
    assert.equal(read.statuses.length, 2);
    assert.match(read.text, /Chidi — image/);
    assert.match(read.text, /Amina — text/);
    assert.match(read.text, /<untrusted>/);

    const shown = await tools.execute("show_status", { person: "Chidi" });
    assert.equal(shown.ok, true);
    assert.equal(shown.kind, "image");
    assert.ok(tools.take(shown.id)?.buffer?.length);
    assert.equal(tools.take(shown.id), null);
  });
});

test("a words-only status has nothing to send, and says so", async () => {
  await withTemp(async ({ db, root }) => {
    await saveStatus({
      db,
      root,
      message: {
        key: { remoteJid: "status@broadcast", participant: "2348030000002@s.whatsapp.net", id: "STATUS3" },
        messageTimestamp: Math.floor(NOW / 1000),
        message: { extendedTextMessage: { text: "just words" } },
      },
      meta: { authorName: "Amina" },
      now: NOW,
    });
    const tools = createStatusTools({ db, root, now: () => NOW });
    const shown = await tools.execute("show_status", { person: "Amina" });
    assert.equal(shown.ok, false);
    assert.equal(shown.code, "NO_MEDIA");
  });
});

test("once the day is over the row and its file are gone", async () => {
  await withTemp(async ({ db, root }) => {
    await saveStatus({
      db,
      root,
      message: imageStatus(),
      meta: { authorName: "Chidi" },
      download: async () => Buffer.from([1, 2, 3]),
      now: NOW,
    });
    const file = db.prepare("SELECT file_path FROM saved_statuses").get().file_path;
    assert.ok(existsSync(file));
    const removed = await pruneStatuses({ db, root, now: NOW + 25 * 60 * 60 * 1000 });
    assert.equal(removed, 1);
    assert.equal(existsSync(file), false);
    assert.equal(listStatuses(db, { now: NOW + 25 * 60 * 60 * 1000 }).length, 0);
  });
});

test("a status with nobody attached is refused instead of saved as a mystery", async () => {
  await withTemp(async ({ db, root }) => {
    await mkdir(root, { recursive: true });
    const result = await saveStatus({
      db,
      root,
      message: { key: { remoteJid: "status@broadcast", id: "NONE" }, messageTimestamp: Math.floor(NOW / 1000), message: { conversation: "hi" } },
      now: NOW,
    });
    assert.equal(result.saved, false);
    assert.equal(result.reason, "NO_AUTHOR");
  });
});

test("a sticker, a location and a poll are kept instead of being called unsupported", async () => {
  await withTemp(async ({ db, root }) => {
    const base = (id, message) => ({
      key: { remoteJid: "status@broadcast", participant: "2348030000002@s.whatsapp.net", id },
      messageTimestamp: Math.floor(NOW / 1000),
      message,
    });
    const sticker = base("STICKER1", { stickerMessage: { mimetype: "image/webp" } });
    const location = base("LOCATION1", { locationMessage: { name: "National Theatre", address: "Iganmu, Lagos" } });
    const poll = base("POLL1", {
      pollCreationMessageV3: { name: "Where are we watching?", options: [{ optionName: "Mine" }, { optionName: "Yours" }] },
    });
    assert.equal(statusKind(sticker), "sticker");
    assert.equal(statusKind(location), "location");
    assert.equal(statusKind(poll), "poll");
    const downloaded = [];
    const save = (message, id) =>
      saveStatus({
        db,
        root,
        message,
        meta: { authorName: "Chidi" },
        download: async (kind) => {
          downloaded.push(`${id}:${kind}`);
          return Buffer.from([1, 2, 3]);
        },
        now: NOW,
      });
    assert.equal((await save(sticker, "s")).saved, true);
    assert.equal((await save(location, "l")).saved, true);
    assert.equal((await save(poll, "p")).saved, true);
    // Only the sticker had bytes to fetch; a location and a poll are words.
    assert.deepEqual(downloaded, ["s:sticker"]);
    const rows = Object.fromEntries(db.prepare("SELECT kind, caption FROM saved_statuses").all().map((row) => [row.kind, row.caption]));
    assert.equal(rows.sticker, null);
    assert.equal(rows.location, "National Theatre");
    assert.match(rows.poll, /Where are we watching\?/);
    assert.match(rows.poll, /- Mine/);
  });
});
