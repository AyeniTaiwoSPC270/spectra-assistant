import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { hashPassphrase, verifyPassphrase } from "../lib/spectra/api/auth.js";

const ORIGIN = "http://localhost:5173";

async function withApi(run, { passphrase = "correct horse battery staple", env = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const passphraseHash = await hashPassphrase(passphrase);
  const api = createSpectraApi({
    db,
    env: { SPECTRA_WEB_PASSPHRASE_HASH: passphraseHash, SPECTRA_WEB_ORIGIN: ORIGIN, ...env },
    secureCookie: false,
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, db, server, passphrase, passphraseHash });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function login(base, passphrase = "correct horse battery staple") {
  return fetch(`${base}/api/login`, {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ passphrase }),
  });
}

test("passphrase hashes verify without storing or returning the passphrase", async () => {
  const hash = await hashPassphrase("a private passphrase");
  assert.match(hash, /^scrypt\$/);
  assert.equal(await verifyPassphrase("a private passphrase", hash), true);
  assert.equal(await verifyPassphrase("wrong", hash), false);
  assert.equal(await verifyPassphrase("anything", "malformed"), false);
});

test("login, HttpOnly session, CSRF protection, CORS, CRUD, and logout work", async () => {
  await withApi(async ({ base, db }) => {
    const response = await login(base);
    assert.equal(response.status, 200);
    const loginBody = await response.json();
    assert.equal(loginBody.authenticated, true);
    assert.equal(typeof loginBody.csrfToken, "string");
    const cookie = response.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.doesNotMatch(cookie, /Secure/);
    const sessionCookie = cookie.split(";")[0];

    const me = await fetch(`${base}/api/me`, { headers: { Origin: ORIGIN, Cookie: sessionCookie } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).csrfToken, loginBody.csrfToken);

    const deniedWrite = await fetch(`${base}/api/goals`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: sessionCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Ship Spectra" }),
    });
    assert.equal(deniedWrite.status, 403);
    assert.equal((await deniedWrite.json()).error.code, "CSRF_REQUIRED");

    const created = await fetch(`${base}/api/goals`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: sessionCookie,
        "Content-Type": "application/json",
        "X-Spectra-CSRF": loginBody.csrfToken,
      },
      body: JSON.stringify({ title: "Ship Spectra" }),
    });
    assert.equal(created.status, 201);
    const goalId = (await created.json()).id;
    assert.equal(db.prepare("SELECT title FROM goals WHERE id = ?").get(goalId).title, "Ship Spectra");

    const invalidWrite = await fetch(`${base}/api/goals`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: sessionCookie,
        "Content-Type": "application/json",
        "X-Spectra-CSRF": loginBody.csrfToken,
      },
      body: JSON.stringify({ title: "", injected: true }),
    });
    assert.equal(invalidWrite.status, 400);
    assert.equal((await invalidWrite.json()).error.code, "INVALID_REQUEST");

    const wrongOrigin = await fetch(`${base}/api/status`, {
      headers: { Origin: "https://attacker.invalid", Cookie: sessionCookie },
    });
    assert.equal(wrongOrigin.status, 403);

    const logout = await fetch(`${base}/api/logout`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: sessionCookie, "X-Spectra-CSRF": loginBody.csrfToken },
    });
    assert.equal(logout.status, 200);
    const unauthorized = await fetch(`${base}/api/me`, { headers: { Origin: ORIGIN, Cookie: sessionCookie } });
    assert.equal(unauthorized.status, 401);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'login_success'").get().n, 1);
  });
});

test("login attempts are limited by IP and lockouts are audited", async () => {
  await withApi(async ({ base, db }) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await login(base, "wrong passphrase");
      assert.equal(response.status, 401);
    }
    const locked = await login(base, "correct horse battery staple");
    assert.equal(locked.status, 429);
    assert.equal((await locked.json()).error.code, "RATE_LIMITED");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'login_lockout'").get().n, 1);
  });
});

test("authenticated SSE receives ready and mutation events", async () => {
  await withApi(async ({ base }) => {
    const loginResponse = await login(base);
    const cookie = loginResponse.headers.get("set-cookie").split(";")[0];
    const loginBody = await loginResponse.json();
    const controller = new AbortController();
    const response = await fetch(`${base}/api/events`, {
      headers: { Origin: ORIGIN, Cookie: cookie },
      signal: controller.signal,
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/event-stream/);
    const reader = response.body.getReader();
    const first = await reader.read();
    assert.match(new TextDecoder().decode(first.value), /event: ready/);

    const created = await fetch(`${base}/api/memories`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-Spectra-CSRF": loginBody.csrfToken,
      },
      body: JSON.stringify({ content: "Keep UI events live" }),
    });
    assert.equal(created.status, 201);
    const next = await reader.read();
    assert.match(new TextDecoder().decode(next.value), /event: memory/);
    controller.abort();
    await reader.cancel().catch(() => {});
  });
});

test("provider routes are editable without revealing keys and approvals remain inert", async () => {
  await withApi(
    async ({ base, db }) => {
      const loginResponse = await login(base);
      const cookie = loginResponse.headers.get("set-cookie").split(";")[0];
      const { csrfToken } = await loginResponse.json();
      const headers = {
        Origin: ORIGIN,
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-Spectra-CSRF": csrfToken,
      };
      const routeResponse = await fetch(`${base}/api/provider-routes`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ chat: ["test/mock-model"] }),
      });
      assert.equal(routeResponse.status, 200);
      assert.deepEqual((await routeResponse.json()).routes.chat, ["test/mock-model"]);

      const status = await fetch(`${base}/api/provider-status`, { headers: { Origin: ORIGIN, Cookie: cookie } });
      const statusBody = await status.json();
      assert.equal(statusBody.openrouterKeySet, true);
      assert.equal(JSON.stringify(statusBody).includes("must-not-be-returned"), false);

      const timestamp = Date.now();
      const pendingId = Number(
        db
          .prepare(
            "INSERT INTO pending_actions(kind, payload, created_at, expires_at) VALUES ('send_message', ?, ?, ?)",
          )
          .run(JSON.stringify({ recipient: "Test contact", text: "Exact draft" }), timestamp, timestamp + 60_000)
          .lastInsertRowid,
      );
      const approval = await fetch(`${base}/api/pending-actions/${pendingId}/approve`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      });
      assert.equal(approval.status, 409);
      assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(pendingId).status, "pending");
    },
    { env: { OPENROUTER_API_KEY: "must-not-be-returned" } },
  );
});
