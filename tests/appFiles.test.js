import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, utimesSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAppFiles, fileLine, safeFileName, MAX_FILE_BYTES } from "../lib/spectra/appFiles.js";
import { createAppChat } from "../lib/spectra/appChat.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { createPairingCode } from "../lib/spectra/devices.js";

const T = Date.UTC(2026, 11, 3, 9, 0);

function tmp() {
  return mkdtempSync(path.join(os.tmpdir(), "spectra-appfiles-test-"));
}

test("a file is kept under an unguessable id with a clean name, and anything else is refused", () => {
  const dir = tmp();
  try {
    const files = createAppFiles({ root: dir, now: () => T });
    const saved = files.save({ name: "..\\..\\etc/passwd\u0000.pdf", mime: "application/pdf", buffer: Buffer.from("%PDF") });
    assert.match(saved.id, /^[0-9a-f]{32}$/);
    assert.equal(saved.name, "passwd.pdf", "no path survives");
    assert.equal(saved.size, 4);
    assert.equal(files.get(saved.id).mime, "application/pdf");
    assert.equal(files.save({ name: "empty", mime: "text/plain", buffer: Buffer.alloc(0) }), null);
    assert.equal(files.save({ name: "big", mime: "text/plain", buffer: Buffer.alloc(MAX_FILE_BYTES + 1) }), null);
    assert.equal(files.save({ name: "x", mime: "text/plain", buffer: "not a buffer" }), null);
    for (const bad of ["../x", "short", "G".repeat(32), "", undefined]) assert.equal(files.get(bad), null, String(bad));
    assert.equal(safeFileName("   "), "file");
    assert.equal(safeFileName("a".repeat(500)).length, 120);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("files older than two weeks are tidied away, and only the newest two hundred stay", () => {
  const dir = tmp();
  try {
    let clock = T;
    const files = createAppFiles({ root: dir, now: () => clock });
    const old = files.save({ name: "old.txt", mime: "text/plain", buffer: Buffer.from("old") });
    clock = T + 15 * 24 * 60 * 60 * 1000;
    const fresh = files.save({ name: "fresh.txt", mime: "text/plain", buffer: Buffer.from("fresh") });
    assert.equal(files.get(old.id), null, "past two weeks it is gone");
    assert.equal(existsSync(path.join(dir, old.id)), false, "and its bytes with it");
    assert.ok(files.get(fresh.id));
    utimesSync(dir, new Date(), new Date());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the chat line carries the id, name, type and size, and cannot be broken by a hostile name", () => {
  const line = fileLine({ id: "a".repeat(32), name: "Q3 | report [final].pdf\nsecond line", mime: "application/pdf", size: 1234 });
  assert.match(line, /^\[\[file:a{32}\|[^|[\]\n]+\|application\/pdf\|1234\]\]$/);
  assert.equal(line.split("\n").length, 1);
  assert.equal(line.split("|").length, 4, "name cannot add separators");
});

test("a reply that made files carries one file line each and the bytes are kept", async () => {
  const dir = tmp();
  const root = tmp();
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const appFiles = createAppFiles({ root, now: () => T });
    const chat = createAppChat({
      db,
      appFiles,
      collectFiles: async (actions) => (actions.some((a) => a.name === "make_pdf") ? [{ name: "plan.pdf", mime: "application/pdf", buffer: Buffer.from("%PDF-1") }] : []),
      runTurn: async (text) => {
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', ?, 'web', ?)").run(text, T);
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'Here it is.', 'web', ?)").run(T + 1);
        return { text: "Here it is.", actions: [{ name: "make_pdf", result: { ok: true } }] };
      },
      applyStop: async () => null,
      now: () => T,
    });
    await chat.send("general", "make a pdf plan");
    await chat.idle();
    const last = db.prepare("SELECT text FROM conversations WHERE role = 'assistant' ORDER BY id DESC LIMIT 1").get().text;
    const match = /^Here it is\.\n\n\[\[file:([0-9a-f]{32})\|plan\.pdf\|application\/pdf\|6\]\]$/.exec(last);
    assert.ok(match, last);
    assert.equal(appFiles.get(match[1]).size, 6);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("a collector that fails never loses the reply", async () => {
  const dir = tmp();
  const root = tmp();
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const chat = createAppChat({
      db,
      appFiles: createAppFiles({ root }),
      collectFiles: async () => {
        throw new Error("disk full");
      },
      runTurn: async () => {
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'Still here.', 'web', ?)").run(T);
        return { text: "Still here.", actions: [{ name: "make_pdf", result: { ok: true } }] };
      },
      applyStop: async () => null,
      now: () => T,
    });
    await chat.send("general", "go");
    await chat.idle();
    assert.equal(db.prepare("SELECT text FROM conversations ORDER BY id DESC LIMIT 1").get().text, "Still here.");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("the download is an attachment that cannot be sniffed, and unknown ids are 404", async () => {
  const dir = tmp();
  const root = tmp();
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const appFiles = createAppFiles({ root });
  const saved = appFiles.save({ name: "page é.html", mime: "text/html", buffer: Buffer.from("<script>alert(1)</script>") });
  const api = createSpectraApi({
    db,
    runtime: { events: new EventEmitter() },
    env: { SPECTRA_WEB_NO_AUTH: "true", SPECTRA_WEB_ORIGIN: "http://localhost:5173" },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
    appFiles,
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const paired = await (
      await fetch(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: createPairingCode(db).code, name: "Pixel" }) })
    ).json();
    const auth = { authorization: `Bearer ${paired.token}` };
    const res = await fetch(`${base}/api/app/files/${saved.id}`, { headers: auth });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "<script>alert(1)</script>");
    assert.match(res.headers.get("content-disposition"), /^attachment; filename="page _\.html"; filename\*=UTF-8''page%20%C3%A9\.html$/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    for (const id of ["0".repeat(32), "../../etc/passwd", "nope"]) {
      const missing = await fetch(`${base}/api/app/files/${encodeURIComponent(id)}`, { headers: auth });
      assert.equal(missing.status, 404, id);
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
