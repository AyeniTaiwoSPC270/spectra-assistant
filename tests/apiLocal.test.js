import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";

const ORIGIN = "http://localhost:5173";

// Local mode has no passphrase, so the helper only configures the origin and the
// no-auth flag. Everything else mirrors the authenticated helper in api.test.js.
async function withLocalApi(run, { env = {}, whatsapp = null, webRoot = null } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-local-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const api = createSpectraApi({
    db,
    env: { SPECTRA_WEB_NO_AUTH: "true", SPECTRA_WEB_ORIGIN: ORIGIN, ...env },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
    whatsapp,
    webRoot,
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, db, dir });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const csrfToken = async (base) => (await (await fetch(`${base}/api/me`)).json()).csrfToken;

function write(base, csrf, route, body, method = "POST") {
  return fetch(`${base}${route}`, {
    method,
    headers: { Origin: ORIGIN, "Content-Type": "application/json", "X-Spectra-CSRF": csrf },
    body: JSON.stringify(body),
  });
}

test("local mode opens the read API and still requires the CSRF header for writes", async () => {
  await withLocalApi(async ({ base, db }) => {
    const me = await fetch(`${base}/api/me`);
    assert.equal(me.status, 200);
    const session = await me.json();
    assert.equal(session.authenticated, true);
    assert.equal(session.authDisabled, true);
    assert.equal(session.expiresAt, null);
    assert.equal(typeof session.csrfToken, "string");

    const read = await fetch(`${base}/api/status`);
    assert.equal(read.status, 200);

    const denied = await fetch(`${base}/api/goals`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Ship Spectra" }),
    });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, "CSRF_REQUIRED");

    const created = await write(base, session.csrfToken, "/api/goals", { title: "Ship Spectra" });
    assert.equal(created.status, 201);
    assert.equal(db.prepare("SELECT title FROM goals").get().title, "Ship Spectra");

    // Without a passphrase the origin allowlist is the only thing stopping a
    // cross-site write, so it must still be enforced.
    const wrongOrigin = await fetch(`${base}/api/status`, { headers: { Origin: "https://attacker.invalid" } });
    assert.equal(wrongOrigin.status, 403);
  });
});

test("a mood check-in is stored as an owner message", async () => {
  await withLocalApi(async ({ base, db }) => {
    const csrf = await csrfToken(base);
    const response = await write(base, csrf, "/api/mood", { label: "focused", intensity: 0.8 });
    assert.equal(response.status, 201);
    const row = db.prepare("SELECT label, intensity, source FROM mood_log").get();
    assert.deepEqual(
      { label: row.label, intensity: row.intensity, source: row.source },
      { label: "focused", intensity: 0.8, source: "owner_message" },
    );

    const invalid = await write(base, csrf, "/api/mood", { label: "focused", intensity: 2 });
    assert.equal(invalid.status, 400);
    const list = await fetch(`${base}/api/mood`);
    assert.equal((await list.json()).items.length, 1);
  });
});

test("documents can be renamed and deleted with their versions", async () => {
  await withLocalApi(async ({ base, db, dir }) => {
    const csrf = await csrfToken(base);
    const timestamp = Date.now();
    const id = Number(
      db.prepare("INSERT INTO documents(title, created_at, updated_at) VALUES (?, ?, ?)").run("Draft", timestamp, timestamp)
        .lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO document_versions(document_id, version, markdown, created_at) VALUES (?, 1, ?, ?)",
    ).run(id, "# Draft", timestamp);
    mkdirSync(path.join(dir, "docs", String(id)), { recursive: true });
    writeFileSync(path.join(dir, "docs", String(id), "v1.md"), "# Draft");

    const renamed = await write(base, csrf, `/api/docs/${id}`, { title: "Final brief" }, "PATCH");
    assert.equal(renamed.status, 200);
    assert.equal(db.prepare("SELECT title FROM documents WHERE id = ?").get(id).title, "Final brief");

    const blank = await write(base, csrf, `/api/docs/${id}`, { title: "   " }, "PATCH");
    assert.equal(blank.status, 400);

    const deleted = await fetch(`${base}/api/docs/${id}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, "X-Spectra-CSRF": csrf },
    });
    assert.equal(deleted.status, 204);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM documents").get().count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM document_versions").get().count, 0);
  });
});

test("conversations filter by text and transport and page with beforeId", async () => {
  await withLocalApi(async ({ base, db }) => {
    const insert = db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, ?, ?)");
    const rows = [
      ["user", "hello there", "whatsapp", 1000],
      ["assistant", "general kenobi", "whatsapp", 2000],
      ["user", "web hello", "web", 3000],
      ["user", "telegram hello", "telegram", 4000],
    ];
    rows.forEach((row) => insert.run(...row));

    const search = await (await fetch(`${base}/api/conversations?q=hello`)).json();
    assert.equal(search.items.length, 3);
    assert.ok(search.items.every((item) => item.text.includes("hello")));

    const onlyWhatsApp = await (await fetch(`${base}/api/conversations?transport=whatsapp`)).json();
    assert.equal(onlyWhatsApp.items.length, 2);
    assert.ok(onlyWhatsApp.items.every((item) => item.transport === "whatsapp"));

    const firstPage = await (await fetch(`${base}/api/conversations?limit=3`)).json();
    assert.equal(firstPage.items.length, 3);
    assert.equal(firstPage.hasMore, true);
    const secondPage = await (
      await fetch(`${base}/api/conversations?limit=3&beforeId=${firstPage.items[0].id}`)
    ).json();
    assert.equal(secondPage.hasMore, false);
    assert.ok(secondPage.items.every((item) => item.id < firstPage.items[0].id));

    const badTransport = await fetch(`${base}/api/conversations?transport=carrier-pigeon`);
    assert.equal(badTransport.status, 400);
  });
});

test("the audit log filters by event substring and by actor", async () => {
  await withLocalApi(async ({ base }) => {
    const csrf = await csrfToken(base);
    await write(base, csrf, "/api/mood", { label: "calm", intensity: 0.5 });
    await write(base, csrf, "/api/memories", { content: "remember the milk" });

    const moods = await (await fetch(`${base}/api/audit-log?event=mood_logged`)).json();
    assert.equal(moods.items.length, 1);
    assert.equal(moods.items[0].event, "mood_logged");

    const mine = await (await fetch(`${base}/api/audit-log?actor=owner&limit=2`)).json();
    assert.equal(mine.items.length, 2);
    assert.ok(mine.items.every((item) => item.actor === "owner"));
    assert.equal(mine.hasMore, true);
  });
});

test("whatsapp routes report, pair, serve the QR image, and unlink through the adapter", async () => {
  const calls = [];
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const whatsapp = {
    snapshot: () => ({ connected: false, linking: false }),
    qr: async ({ sendQr }) => {
      calls.push("qr");
      await sendQr(png);
      return "Scan the code in WhatsApp.";
    },
    link: async (digits) => {
      calls.push(`link:${digits}`);
      return "Enter the pairing code.";
    },
    reconnect: async () => {
      calls.push("reconnect");
      return "Reconnecting.";
    },
    unlink: async () => {
      calls.push("unlink");
      return { ok: true, message: "Unlinked.", archived: "session-dead" };
    },
  };

  await withLocalApi(
    async ({ base, db }) => {
      const csrf = await csrfToken(base);
      const status = await (await fetch(`${base}/api/whatsapp`)).json();
      assert.equal(status.available, true);
      assert.deepEqual(status.status, { connected: false, linking: false });

      const paired = await write(base, csrf, "/api/whatsapp/pair/qr", {});
      assert.equal(paired.status, 200);
      assert.equal(calls.includes("qr"), true);

      const image = await fetch(`${base}/api/whatsapp/qr.png`);
      assert.equal(image.status, 200);
      assert.equal(image.headers.get("content-type"), "image/png");
      assert.equal(image.headers.get("cache-control"), "no-store");
      assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);

      const badPhone = await write(base, csrf, "/api/whatsapp/pair/code", { phone: "123" });
      assert.equal(badPhone.status, 400);

      const code = await write(base, csrf, "/api/whatsapp/pair/code", { phone: "+44 (7700) 900-123" });
      assert.equal(code.status, 200);
      assert.ok(calls.includes("link:447700900123"));

      const reconnected = await write(base, csrf, "/api/whatsapp/reconnect", {});
      assert.equal(reconnected.status, 200);

      const unlinked = await write(base, csrf, "/api/whatsapp/logout", {});
      assert.equal(unlinked.status, 200);
      assert.equal((await unlinked.json()).archived, "session-dead");
      const events = db.prepare("SELECT event FROM audit_log WHERE event LIKE 'whatsapp_%'").all().map((row) => row.event);
      assert.deepEqual(events.sort(), ["whatsapp_pairing_started", "whatsapp_pairing_started", "whatsapp_unlinked"]);

      const gone = await fetch(`${base}/api/whatsapp/qr.png`);
      assert.equal(gone.status, 404);
    },
    { whatsapp },
  );
});

test("whatsapp routes say so instead of pretending when control is not wired", async () => {
  await withLocalApi(async ({ base }) => {
    const csrf = await csrfToken(base);
    const status = await (await fetch(`${base}/api/whatsapp`)).json();
    assert.deepEqual(status, { available: false, status: { available: false } });
    const pairing = await write(base, csrf, "/api/whatsapp/pair/qr", {});
    assert.equal(pairing.status, 503);
    assert.equal((await pairing.json()).error.code, "WHATSAPP_CONTROL_UNAVAILABLE");
  });
});

test("the built dashboard is served with a client-route fallback and immutable assets", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-web-test-"));
  mkdirSync(path.join(dir, "assets"), { recursive: true });
  writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>Spectra</title>");
  writeFileSync(path.join(dir, "assets", "app.js"), "console.log(1);");
  try {
    await withLocalApi(
      async ({ base }) => {
        const root = await fetch(base);
        assert.equal(root.status, 200);
        assert.match(await root.text(), /<title>Spectra<\/title>/);
        const deepLink = await fetch(`${base}/brain`);
        assert.equal(deepLink.status, 200);
        assert.match(await deepLink.text(), /<title>Spectra<\/title>/);
        const asset = await fetch(`${base}/assets/app.js`);
        assert.equal(asset.status, 200);
        assert.match(asset.headers.get("cache-control"), /immutable/);
        const missingApi = await fetch(`${base}/api/nope`);
        assert.equal(missingApi.status, 404);
        assert.equal((await missingApi.json()).error.code, "NOT_FOUND");
      },
      { webRoot: dir },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("with sign-in turned off, the dashboard refuses to listen anywhere but this machine", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-local-bind-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const api = createSpectraApi({ db, env: { SPECTRA_WEB_NO_AUTH: "true" }, secureCookie: false, docsRoot: dir, audioRoot: dir });
  try {
    await assert.rejects(api.listen(0, "0.0.0.0"), (error) => error.code === "WEB_NO_AUTH_PUBLIC");
    const local = await api.listen(0, "127.0.0.1");
    await new Promise((resolve) => local.close(resolve));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
