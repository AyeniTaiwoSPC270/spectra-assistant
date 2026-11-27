import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { createMessagingService } from "../lib/spectra/messaging.js";
import { hashPassphrase, verifyPassphrase } from "../lib/spectra/api/auth.js";

const ORIGIN = "http://localhost:5173";

async function withApi(
  run,
  { passphrase = "correct horse battery staple", env = {}, mellow = {}, runtime = null } = {},
) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const passphraseHash = await hashPassphrase(passphrase);
  const api = createSpectraApi({
    db,
    env: { SPECTRA_WEB_PASSPHRASE_HASH: passphraseHash, SPECTRA_WEB_ORIGIN: ORIGIN, ...env },
    secureCookie: false,
    mellow,
    runtime,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, db, server, passphrase, passphraseHash, audioRoot: path.join(dir, "audio") });
  } finally {
    server.closeAllConnections?.();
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

test("the page may fetch its own files from the server that served it", async () => {
  // Chrome sends Origin even for a module script it asks the same server for. Refusing
  // that left the dashboard a blank screen with 403s in the console.
  await withApi(async ({ base }) => {
    const ownOrigin = new URL(base).origin;
    const response = await fetch(`${base}/api/me`, { headers: { Origin: ownOrigin } });
    // Past the origin gate: without a session this is 401, never 403.
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("access-control-allow-origin"), ownOrigin);
    // A different origin is still turned away.
    const foreign = await fetch(`${base}/api/me`, { headers: { Origin: "https://elsewhere.invalid" } });
    assert.equal(foreign.status, 403);
  });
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

test("provider routes are editable without revealing keys and approvals fail closed without a runtime", async () => {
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
      assert.equal(approval.status, 503);
      assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(pendingId).status, "pending");
    },
    { env: { OPENROUTER_API_KEY: "must-not-be-returned" } },
  );
});

test("document downloads serve the latest Markdown version as a safe attachment", async () => {
  await withApi(async ({ base, db }) => {
    const timestamp = Date.now();
    const documentId = Number(
      db
        .prepare("INSERT INTO documents(title, created_at, updated_at) VALUES (?, ?, ?)")
        .run("Plan / Q4", timestamp, timestamp).lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO document_versions(document_id, version, markdown, note, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run(documentId, 1, "# First draft", null, timestamp);
    db.prepare(
      "INSERT INTO document_versions(document_id, version, markdown, note, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run(documentId, 2, "# Latest draft", "Revision", timestamp + 1);
    const loginResponse = await login(base);
    const cookie = loginResponse.headers.get("set-cookie").split(";")[0];
    const response = await fetch(`${base}/api/docs/${documentId}/download`, {
      headers: { Origin: ORIGIN, Cookie: cookie },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/markdown/);
    assert.match(response.headers.get("content-disposition"), /attachment/);
    assert.equal(await response.text(), "# Latest draft");
    const priorVersion = await fetch(`${base}/api/docs/${documentId}/versions/1/download?format=md`, {
      headers: { Origin: ORIGIN, Cookie: cookie },
    });
    assert.equal(await priorVersion.text(), "# First draft");
    const unavailablePdf = await fetch(`${base}/api/docs/${documentId}/versions/2/download?format=pdf`, {
      headers: { Origin: ORIGIN, Cookie: cookie },
    });
    assert.equal(unavailablePdf.status, 501);
    assert.equal((await unavailablePdf.json()).error.code, "FORMAT_NOT_AVAILABLE");
  });
});

test("Mellow settings validate and persist feature, sudo, and group command changes", async () => {
  const state = { sudoUsers: [], permissions: {}, status: { enabled: false, view: true, like: false, dl: false } };
  const mellow = {
    loadSudoUsers: async () => [...state.sudoUsers],
    saveSudoUsers: async (users) => (state.sudoUsers = [...users]),
    getAllPermissions: () => structuredClone(state.permissions),
    replaceAllPermissions: async (permissions) => (state.permissions = structuredClone(permissions)),
    loadStatusConfig: async () => ({ ...state.status }),
    setStatusConfig: async (status) => (state.status = { ...status }),
    getCommands: () => [
      { name: "help", ownerOnly: false },
      { name: "owner", ownerOnly: true },
    ],
  };
  await withApi(
    async ({ base }) => {
      const loginResponse = await login(base);
      const cookie = loginResponse.headers.get("set-cookie").split(";")[0];
      const { csrfToken } = await loginResponse.json();
      const headers = {
        Origin: ORIGIN,
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-Spectra-CSRF": csrfToken,
      };
      const initial = await fetch(`${base}/api/mellow/settings`, { headers: { Origin: ORIGIN, Cookie: cookie } });
      assert.deepEqual((await initial.json()).settings.features, {
        reactions: false,
        alwaysOnline: false,
        activePresence: false,
        readReceipts: false,
        autoStatus: false,
      });
      const invalidCommand = await fetch(`${base}/api/mellow/settings`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          sudoUsers: [],
          groupPermissions: [{ jid: "1234567890-1234567890@g.us", commands: ["owner"] }],
          features: {
            autoStatus: true,
            reactions: false,
            alwaysOnline: true,
            activePresence: true,
            readReceipts: true,
          },
        }),
      });
      assert.equal(invalidCommand.status, 400);
      assert.deepEqual(state.permissions, {});

      const response = await fetch(`${base}/api/mellow/settings`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          sudoUsers: ["12345678901"],
          groupPermissions: [{ jid: "1234567890-1234567890@g.us", commands: ["help"] }],
          features: {
            autoStatus: true,
            reactions: false,
            alwaysOnline: true,
            activePresence: true,
            readReceipts: true,
          },
        }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(state.sudoUsers, ["12345678901@s.whatsapp.net"]);
      assert.deepEqual(state.permissions["1234567890-1234567890@g.us"], ["help"]);
      assert.equal(state.status.enabled, true);
      const saved = await fetch(`${base}/api/mellow/settings`, { headers: { Origin: ORIGIN, Cookie: cookie } });
      const body = await saved.json();
      assert.deepEqual(body.settings.features, {
        reactions: false,
        alwaysOnline: true,
        activePresence: true,
        readReceipts: true,
        autoStatus: true,
      });
    },
    { env: {}, mellow },
  );
});

test("web approval sends only an explicitly allowed draft once and audits metadata", async () => {
  const runtime = { events: new EventEmitter(), approvals: null };
  const sent = [];
  await withApi(
    async ({ base, db }) => {
      const jid = "12345678901@s.whatsapp.net";
      db.prepare(
        "INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, 0, 1, 14, ?)",
      ).run(jid, "Allowed recipient", Date.now());
      const actionId = Number(
        db
          .prepare(
            "INSERT INTO pending_actions(kind, payload, created_at, expires_at) VALUES ('send_message', ?, ?, ?)",
          )
          .run(
            JSON.stringify({ recipientJid: jid, recipient: "Allowed recipient", text: "I will be late." }),
            Date.now(),
            Date.now() + 60_000,
          ).lastInsertRowid,
      );
      runtime.approvals = createMessagingService({
        db,
        events: runtime.events,
        env: {},
        whatsapp: {
          isConnected: () => true,
          async sendText(to, text) {
            sent.push({ to, text });
            return { key: { id: "mock-message-id" } };
          },
        },
      });
      const loginResponse = await login(base);
      const cookie = loginResponse.headers.get("set-cookie").split(";")[0];
      const { csrfToken } = await loginResponse.json();
      const headers = {
        Origin: ORIGIN,
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-Spectra-CSRF": csrfToken,
      };
      const response = await fetch(`${base}/api/pending-actions/${actionId}/approve`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).status, "sent");
      assert.deepEqual(sent, [{ to: jid, text: "I will be late." }]);
      const repeated = await fetch(`${base}/api/pending-actions/${actionId}/approve`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      });
      assert.equal(repeated.status, 409);
      assert.equal((await repeated.json()).error.code, "ALREADY_DECIDED");
      assert.equal(sent.length, 1);
      assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(actionId).status, "sent");
      const auditRows = db.prepare("SELECT event, detail FROM audit_log ORDER BY id").all();
      assert.deepEqual(
        auditRows.map((row) => row.event),
        ["login_success", "action_approved", "action_sent"],
      );
      assert.equal(
        auditRows.some((row) => row.detail.includes("I will be late")),
        false,
      );
    },
    { runtime },
  );
});

test("document create, revision, and version exports work behind owner auth and CSRF", async () => {
  let documentGeneration = 0;
  const runtime = {
    provider: {
      async generate({ task }) {
        assert.equal(task, "docs");
        documentGeneration += 1;
        return { text: documentGeneration === 1 ? "# Draft\n\nInitial content." : "# Revised\n\nUpdated content." };
      },
    },
  };
  await withApi(
    async ({ base }) => {
      const loggedIn = await login(base);
      const { csrfToken } = await loggedIn.json();
      const cookie = loggedIn.headers.get("set-cookie").split(";")[0];
      const headers = {
        Origin: ORIGIN,
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-Spectra-CSRF": csrfToken,
      };

      const created = await fetch(`${base}/api/docs`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title: "Project brief", brief: "Summarize the project plan." }),
      });
      assert.equal(created.status, 201);
      const { id, version } = await created.json();
      assert.equal(version, 1);

      const revised = await fetch(`${base}/api/docs/${id}/revise`, {
        method: "POST",
        headers,
        body: JSON.stringify({ instruction: "Update the document." }),
      });
      assert.equal(revised.status, 201);
      assert.equal((await revised.json()).version, 2);

      const markdown = await fetch(`${base}/api/docs/${id}/download?format=md`, {
        headers: { Origin: ORIGIN, Cookie: cookie },
      });
      assert.equal(markdown.status, 200);
      assert.match(await markdown.text(), /Updated content/);
      assert.match(markdown.headers.get("content-disposition"), /Project-brief-v2\.md/);

      const historicalDocx = await fetch(`${base}/api/docs/${id}/versions/1/download?format=docx`, {
        headers: { Origin: ORIGIN, Cookie: cookie },
      });
      assert.equal(historicalDocx.status, 200);
      assert.match(
        historicalDocx.headers.get("content-type"),
        /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/,
      );
      const bytes = Buffer.from(await historicalDocx.arrayBuffer());
      assert.equal(bytes.subarray(0, 2).toString(), "PK");

      const pdfCreated = await fetch(`${base}/api/docs`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title: "PDF brief", brief: "Create a PDF export.", format: "pdf" }),
      });
      assert.equal(pdfCreated.status, 201);
      const pdfId = (await pdfCreated.json()).id;
      const pdfResponse = await fetch(`${base}/api/docs/${pdfId}/download?format=pdf`, {
        headers: { Origin: ORIGIN, Cookie: cookie },
      });
      assert.equal(pdfResponse.status, 200);
      assert.match(pdfResponse.headers.get("content-type"), /application\/pdf/);
      assert.equal(
        Buffer.from(await pdfResponse.arrayBuffer())
          .subarray(0, 5)
          .toString(),
        "%PDF-",
      );
    },
    { runtime },
  );
});

test("generated audio is served only to an authenticated owner session", async () => {
  await withApi(async ({ base, audioRoot }) => {
    const filename = "123e4567-e89b-42d3-a456-426614174000.mp3";
    mkdirSync(audioRoot, { recursive: true });
    writeFileSync(path.join(audioRoot, filename), Buffer.from("test-audio"));
    const denied = await fetch(`${base}/api/audio/${filename}`, { headers: { Origin: ORIGIN } });
    assert.equal(denied.status, 401);
    const loggedIn = await login(base);
    const cookie = loggedIn.headers.get("set-cookie").split(";")[0];
    const response = await fetch(`${base}/api/audio/${filename}`, {
      headers: { Origin: ORIGIN, Cookie: cookie },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(await response.text(), "test-audio");
  });
});

test("autonomy routes require auth, validate input and never return secrets", async () => {
  await withApi(async ({ base, db }) => {
    for (const route of ["/api/runs", "/api/run-actions", "/api/routines", "/api/watchers", "/api/router-stats"]) {
      const response = await fetch(`${base}${route}`, { headers: { Origin: ORIGIN } });
      assert.equal(response.status, 401, `${route} requires a session`);
    }

    const loginResponse = await login(base);
    const cookie = loginResponse.headers.get("set-cookie").split(";")[0];
    const { csrfToken } = await loginResponse.json();
    const write = (route, body) =>
      fetch(`${base}${route}`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: cookie,
          "Content-Type": "application/json",
          "X-Spectra-CSRF": csrfToken,
        },
        body: JSON.stringify(body),
      });

    const noGrants = await write("/api/runs", { goal: "Do it", autonomy: "pre_approved" });
    assert.equal(noGrants.status, 400);
    assert.equal((await noGrants.json()).error.code, "AUTONOMY_NO_GRANTS");

    const created = await write("/api/runs", {
      goal: "Post the launch note",
      autonomy: "pre_approved",
      max_minutes: 5,
      grants: [{ action_class: "send_message", max_actions: 1 }],
    });
    assert.equal(created.status, 201);
    const runId = (await created.json()).id;
    assert.equal(db.prepare("SELECT autonomy FROM runs WHERE id = ?").get(runId).autonomy, "pre_approved");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM run_grants WHERE run_id = ?").get(runId).n, 1);

    const detail = await fetch(`${base}/api/runs/${runId}`, { headers: { Origin: ORIGIN, Cookie: cookie } });
    assert.equal(detail.status, 200);
    const detailBody = await detail.json();
    assert.equal(detailBody.grants.length, 1);
    assert.equal(detailBody.run.budget_json.includes("SECRET"), false);

    const routine = await write("/api/routines", {
      name: "Monday check",
      steps: [{ title: "Check", instruction: "Check the figures." }],
    });
    assert.equal(routine.status, 201);
    const routineId = (await routine.json()).id;
    assert.equal(db.prepare("SELECT status FROM routines WHERE id = ?").get(routineId).status, "pending");
    const approvedRoutine = await write(`/api/routines/${routineId}/approve`, {});
    assert.equal(approvedRoutine.status, 200);

    const badRoutine = await write("/api/routines", { name: "x", steps: [] });
    assert.equal(badRoutine.status, 400);

    const badWatcher = await write("/api/watchers", { kind: "web", target: "javascript:alert(1)" });
    assert.equal(badWatcher.status, 400);
    const watcher = await write("/api/watchers", { kind: "web", target: "https://example.test/page", condition: "open" });
    assert.equal(watcher.status, 201);

    const stats = await fetch(`${base}/api/router-stats`, { headers: { Origin: ORIGIN, Cookie: cookie } });
    assert.equal(stats.status, 200);
    assert.equal((await stats.json()).decisions, 0);
  });
});

test("the dashboard can set a group's level, review notes and purge it", async () => {
  await withApi(async ({ base, db }) => {
    const response = await login(base);
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const { csrfToken } = await response.json();
    const jid = "120363000000000099@g.us";
    db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, 'Crew', 1, 1, 30, 1)")
      .run(jid);
    db.prepare("INSERT INTO group_notes(chat_jid, note, kind, created_at) VALUES (?, 'Sam will call the pitch', 'commitment', 1)")
      .run(jid);

    const listed = await fetch(`${base}/api/groups`, { headers: { Origin: ORIGIN, Cookie: cookie } });
    const listBody = await listed.json();
    assert.equal(listBody.items.length, 1);
    assert.equal(listBody.items[0].level, "responsive");
    assert.equal(listBody.items[0].pendingNotes, 1);
    assert.equal(listBody.items[0].retentionDays, 30);

    const changed = await fetch(`${base}/api/groups/${encodeURIComponent(jid)}`, {
      method: "PUT",
      headers: { Origin: ORIGIN, Cookie: cookie, "X-Spectra-CSRF": csrfToken, "Content-Type": "application/json" },
      body: JSON.stringify({ level: "social", ambient: true, retentionDays: 7 }),
    });
    assert.equal(changed.status, 200);
    const changedBody = await changed.json();
    assert.equal(changedBody.level, "social");
    assert.equal(changedBody.ambient, true);
    assert.equal(changedBody.retentionDays, 7);

    const notes = await fetch(`${base}/api/groups/${encodeURIComponent(jid)}/notes`, {
      headers: { Origin: ORIGIN, Cookie: cookie },
    });
    const noteItems = (await notes.json()).items;
    assert.equal(noteItems.length, 1);
    const decided = await fetch(`${base}/api/groups/notes/${noteItems[0].id}/decision`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: cookie, "X-Spectra-CSRF": csrfToken, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "approved" }),
    });
    assert.equal(decided.status, 200);

    db.prepare("INSERT INTO chat_log(jid, sender, text, ts) VALUES (?, 'member', 'hello', 1)").run(jid);
    const purged = await fetch(`${base}/api/groups/${encodeURIComponent(jid)}/purge`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: cookie, "X-Spectra-CSRF": csrfToken, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(purged.status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chat_log WHERE jid = ?").get(jid).n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM group_notes WHERE chat_jid = ?").get(jid).n, 0);
  });
});
