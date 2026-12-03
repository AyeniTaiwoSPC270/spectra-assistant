import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAppFiles } from "../lib/spectra/appFiles.js";
import { createAppChat } from "../lib/spectra/appChat.js";
import { createLibrary, kindOf } from "../lib/spectra/library.js";

const T = Date.UTC(2026, 11, 3, 9, 0);
const DAY = 24 * 60 * 60 * 1000;

async function withLibrary(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-library-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let clock = T;
  let library;
  const appFiles = createAppFiles({ root: path.join(dir, "files"), now: () => clock, keep: (id) => library?.holds(id) ?? false });
  library = createLibrary({ db, appFiles, now: () => clock });
  try {
    await run({ db, appFiles, library, advance: (ms) => (clock += ms) });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a kind is chosen from the type and the name", () => {
  assert.equal(kindOf("image/png", "a.png"), "image");
  assert.equal(kindOf("audio/mp4", "v.m4a"), "audio");
  assert.equal(kindOf("application/pdf", "a.pdf"), "document");
  assert.equal(kindOf("application/octet-stream", "notes.docx"), "document");
  assert.equal(kindOf("text/csv", "t.csv"), "sheet");
  assert.equal(kindOf("application/octet-stream", "deck.pptx"), "deck");
  assert.equal(kindOf("application/zip", "a.zip"), "other");
});

test("adding keeps the bytes and a row, and clips the summary", async () => {
  await withLibrary(async ({ library, appFiles }) => {
    const item = library.add({ buffer: Buffer.from("hello"), name: "note.txt", mime: "text/plain", source: "upload", channel: "general", summary: "x".repeat(900) });
    assert.equal(item.kind, "document");
    assert.equal(item.source, "upload");
    assert.equal(item.summary.length, 600);
    assert.equal(item.size, 5);
    assert.equal(item.createdAt, T);
    assert.equal(appFiles.get(item.fileId).name, "note.txt");
    assert.equal(library.add({ buffer: Buffer.alloc(0), name: "e", mime: "text/plain", source: "upload" }), null);
    assert.equal(library.add({ buffer: Buffer.from("x"), name: "e", mime: "text/plain", source: "stolen" }), null);
  });
});

test("listing filters by group, pages by id and counts each group", async () => {
  await withLibrary(async ({ library, advance }) => {
    const add = (name, mime) => {
      advance(1000);
      return library.add({ buffer: Buffer.from(name), name, mime, source: "upload" });
    };
    add("a.png", "image/png");
    add("b.png", "image/png");
    add("c.pdf", "application/pdf");
    add("d.csv", "text/csv");
    add("e.zip", "application/zip");

    const all = library.list({ limit: 3 });
    assert.equal(all.items.length, 3);
    assert.equal(all.items[0].name, "e.zip", "newest first");
    assert.equal(all.hasMore, true);
    assert.deepEqual(all.counts, { all: 5, image: 2, document: 2, other: 1 });

    const next = library.list({ before: all.items.at(-1).id, limit: 3 });
    assert.equal(next.items.length, 2);
    assert.equal(next.hasMore, false);

    assert.deepEqual(library.list({ kind: "image" }).items.map((item) => item.name), ["b.png", "a.png"]);
    assert.deepEqual(library.list({ kind: "document" }).items.map((item) => item.name), ["d.csv", "c.pdf"]);
    assert.deepEqual(library.list({ kind: "other" }).items.map((item) => item.name), ["e.zip"]);
  });
});

test("deleting removes the row and the bytes", async () => {
  await withLibrary(async ({ library, appFiles }) => {
    const item = library.add({ buffer: Buffer.from("bye"), name: "bye.txt", mime: "text/plain", source: "upload" });
    assert.equal(library.remove(item.id), true);
    assert.equal(library.get(item.id), null);
    assert.equal(appFiles.get(item.fileId), null);
    assert.equal(library.remove(item.id), false);
    assert.equal(library.remove(999), false);
  });
});

test("what the library holds survives the two-week tidy, and what it does not hold is tidied", async () => {
  await withLibrary(async ({ library, appFiles, advance }) => {
    const kept = library.add({ buffer: Buffer.from("keep"), name: "keep.txt", mime: "text/plain", source: "upload" });
    const loose = appFiles.save({ name: "loose.txt", mime: "text/plain", buffer: Buffer.from("loose") });
    advance(15 * DAY);
    appFiles.save({ name: "new.txt", mime: "text/plain", buffer: Buffer.from("new") });
    assert.notEqual(appFiles.get(kept.fileId), null, "held by the library");
    assert.equal(appFiles.get(loose.id), null, "not held, so tidied");
  });
});

test("registering links a file that is already stored, without copying it", async () => {
  await withLibrary(async ({ library, appFiles }) => {
    const saved = appFiles.save({ name: "report.pdf", mime: "application/pdf", buffer: Buffer.from("%PDF") });
    const item = library.register({ fileId: saved.id, name: saved.name, mime: saved.mime, size: saved.size, source: "made", channel: "general" });
    assert.equal(item.source, "made");
    assert.equal(item.fileId, saved.id);
    assert.equal(library.register({ fileId: saved.id, name: saved.name, mime: saved.mime, size: saved.size, source: "made" }).id, item.id, "registering twice is one row");
    assert.equal(library.list({}).items.length, 1);
  });
});

test("a file she makes in a chat turn is registered as made", async () => {
  await withLibrary(async ({ db, appFiles, library }) => {
    const events = [];
    const chat = createAppChat({
      db,
      appFiles,
      library,
      collectFiles: async () => [{ name: "spectra.png", mime: "image/png", buffer: Buffer.from("png") }],
      runTurn: async () => ({ text: "Here you go.", actions: [{ name: "generate_image", result: { ok: true } }] }),
      applyStop: async () => null,
      emit: (event) => events.push(event),
      now: () => T,
    });
    await chat.send("general", "make me a picture");
    await chat.idle();
    const items = library.list({}).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].source, "made");
    assert.equal(items[0].kind, "image");
  });
});

test("the library routes list, filter and delete, and delete is audited by kind only", async () => {
  const { withAppApi } = await import("./helpers/appApi.js");
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-library-api-test-"));
  // The API is built before the test's database exists, so it gets a stand-in that is filled in below.
  let real = null;
  const standIn = { list: (...args) => real.list(...args), get: (...args) => real.get(...args), remove: (...args) => real.remove(...args) };
  try {
    await withAppApi(
      async ({ get, del, db }) => {
        let library;
        const appFiles = createAppFiles({ root: path.join(dir, "files"), now: () => T, keep: (id) => library?.holds(id) ?? false });
        library = real = createLibrary({ db, appFiles, now: () => T });
        const first = library.add({ buffer: Buffer.from("a"), name: "private-name.png", mime: "image/png", source: "upload" });
        library.add({ buffer: Buffer.from("b"), name: "b.pdf", mime: "application/pdf", source: "made" });

        const all = await (await get("/api/app/library")).json();
        assert.equal(all.items.length, 2);
        assert.deepEqual(all.counts, { all: 2, image: 1, document: 1, other: 0 });
        const images = await (await get("/api/app/library?kind=image")).json();
        assert.deepEqual(images.items.map((item) => item.name), ["private-name.png"]);
        assert.equal((await get("/api/app/library?kind=bogus")).status, 400);
        assert.equal((await get("/api/app/library?limit=0")).status, 400);

        const gone = await (await del(`/api/app/library/${first.id}`)).json();
        assert.deepEqual(gone, { ok: true, removed: true });
        assert.equal((await (await get("/api/app/library")).json()).items.length, 1);
        assert.deepEqual(await (await del(`/api/app/library/${first.id}`)).json(), { ok: true, removed: false });
        assert.equal((await del("/api/app/library/abc")).status, 400);

        const row = db.prepare("SELECT detail FROM audit_log WHERE event = 'library_deleted'").get();
        assert.deepEqual(JSON.parse(row.detail), { kind: "image", source: "app" });
        assert.equal(row.detail.includes("private-name"), false, "no file name in the log");
      },
      { api: { library: standIn } },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
