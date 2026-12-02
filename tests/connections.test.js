import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  PROVIDERS,
  applyConnections,
  checkGithubSignIn,
  decryptSecret,
  encryptSecret,
  finishGoogleSignIn,
  listConnections,
  parseGoogleReturn,
  removeConnection,
  saveConnection,
  startGithubSignIn,
  startGoogleSignIn,
} from "../lib/spectra/connections.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";
import { createIntegrations } from "../lib/spectra/integrations.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-connections-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db, dir)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

const TOKEN = "ntn_FAKE_token_value_0123456789";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const key = createHash("sha256").update("a-test-key-of-some-length").digest();

test("a secret is encrypted, comes back only with the right key, and notices tampering", () => {
  const blob = encryptSecret({ token: TOKEN }, key);
  assert.doesNotMatch(Buffer.from(blob, "base64").toString("latin1"), /FAKE_token/);
  assert.deepEqual(decryptSecret(blob, key), { token: TOKEN });
  assert.throws(() => decryptSecret(blob, createHash("sha256").update("another key").digest()));
  const raw = Buffer.from(blob, "base64");
  raw[raw.length - 1] ^= 1;
  assert.throws(() => decryptSecret(raw.toString("base64"), key), "a changed byte is caught");
  assert.notEqual(encryptSecret({ token: TOKEN }, key), blob, "a fresh nonce each time");
});

test("a saved connection is ciphertext in the database, with its key in a separate file", async () => {
  await withDb(async (db, dir) => {
    assert.equal(saveConnection(db, "notion", { token: TOKEN }, { env: {} }).ok, true);
    const stored = db.prepare("SELECT secret, meta FROM connections WHERE provider = 'notion'").get();
    assert.doesNotMatch(stored.secret, /FAKE_token/);
    assert.doesNotMatch(Buffer.from(stored.secret, "base64").toString("latin1"), /FAKE_token/);
    assert.ok(existsSync(path.join(dir, "connector.key")), "the key lives beside the database, not in it");
    assert.doesNotMatch(readFileSync(path.join(dir, "connector.key"), "utf8"), /FAKE_token/);
    // The list says what is connected, never the secret.
    assert.deepEqual(listConnections(db).map((row) => [row.provider, Object.keys(row).includes("secret")]), [["notion", false]]);
    // The audit trail names the provider and nothing else.
    const audit = db.prepare("SELECT detail FROM audit_log WHERE event = 'connection_saved'").get();
    assert.deepEqual(JSON.parse(audit.detail), { provider: "notion" });
    assert.equal(removeConnection(db, "notion"), true);
    assert.equal(removeConnection(db, "notion"), false);
  });
});

test("a token that is blank, short, spaced or for an unknown account is refused", async () => {
  await withDb(async (db) => {
    for (const bad of ["", "short", "has a space in it", "x".repeat(5000)])
      assert.equal(saveConnection(db, "notion", { token: bad }, { env: {} }).code, "BAD_SECRET", bad.slice(0, 12));
    assert.equal(saveConnection(db, "myspace", { token: TOKEN }, { env: {} }).code, "UNKNOWN_PROVIDER");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM connections").get().n, 0);
  });
});

test("saved accounts switch on at start-up, and a key set in config.env always wins", async () => {
  await withDb(async (db) => {
    saveConnection(db, "notion", { token: TOKEN }, { env: {} });
    saveConnection(db, "todoist", { token: "todoist_token_value_12345" }, { env: {} });
    const env = { TODOIST_TOKEN: "set-by-hand-in-config-env" };
    assert.deepEqual(applyConnections(db, env), ["notion"]);
    assert.equal(env.NOTION_TOKEN, TOKEN);
    assert.equal(env.TODOIST_TOKEN, "set-by-hand-in-config-env", "an explicit setting is never overridden");
    // The integration comes up because of the stored token.
    assert.ok(createIntegrations({ env: { ...env } }).toolDefinitions.some((tool) => tool.function.name === "notion_search"));
    assert.ok(!createIntegrations({ env: {} }).toolDefinitions.some((tool) => tool.function.name === "notion_search"));
  });
});

test("a connection that cannot be decrypted is skipped, not fatal", async () => {
  await withDb(async (db) => {
    saveConnection(db, "notion", { token: TOKEN }, { env: { SPECTRA_CONNECTOR_KEY: "the-first-key-1234567890" } });
    const env = { SPECTRA_CONNECTOR_KEY: "a-different-key-1234567890" };
    assert.deepEqual(applyConnections(db, env), []);
    assert.equal(env.NOTION_TOKEN, undefined);
    db.prepare("UPDATE connections SET secret = 'not even base64 data!!' WHERE provider = 'notion'").run();
    assert.deepEqual(applyConnections(db, env), []);
  });
});

test("GitHub signs in by device code: pending, slow down, declined, expired and approved", async () => {
  const env = { GITHUB_OAUTH_CLIENT_ID: "Iv1.fakeclientid" };
  assert.equal((await startGithubSignIn({ env: {}, fetchImpl: async () => json({}) })).code, "NOT_CONFIGURED");
  const started = await startGithubSignIn({
    env,
    fetchImpl: async (url, init) => {
      assert.equal(String(url), "https://github.com/login/device/code");
      assert.match(String(init.body), /client_id=Iv1\.fakeclientid/);
      return json({ device_code: "dev123", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", interval: 5, expires_in: 900 });
    },
  });
  assert.equal(started.userCode, "ABCD-1234");
  const answer = (body) => checkGithubSignIn({ env, fetchImpl: async () => json(body), deviceCode: "dev123" });
  assert.equal((await answer({ error: "authorization_pending" })).pending, true);
  assert.equal((await answer({ error: "slow_down" })).pending, true);
  assert.match((await answer({ error: "access_denied" })).message, /declined/);
  assert.match((await answer({ error: "expired_token" })).message, /expired/);
  assert.deepEqual(await answer({ access_token: "gho_FAKE_access_token_123" }), { ok: true, token: "gho_FAKE_access_token_123" });
});

test("Google sign-in builds a PKCE address, reads the code back from the address bar, and trades it for a refresh token", async () => {
  assert.equal(startGoogleSignIn({ env: {} }).code, "NOT_CONFIGURED");
  const env = { GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "client-secret-value" };
  const started = startGoogleSignIn({ env });
  const url = new URL(started.url);
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("scope"), "https://www.googleapis.com/auth/calendar.readonly");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), createHash("sha256").update(started.verifier).digest("base64url"));
  assert.equal(url.searchParams.get("state"), started.state);

  assert.deepEqual(parseGoogleReturn(`http://127.0.0.1:8765/?state=${started.state}&code=4/0AbCdEfGhIjKl&scope=x`), { code: "4/0AbCdEfGhIjKl", state: started.state, error: null });
  assert.equal(parseGoogleReturn("4/0AbCdEfGhIjKl-mnop").code, "4/0AbCdEfGhIjKl-mnop");
  assert.equal(parseGoogleReturn("http://127.0.0.1:8765/?error=access_denied").error, "access_denied");
  assert.equal(parseGoogleReturn("what is this").code, null);

  const exchange = async (body, status = 200) => {
    let sent;
    const result = await finishGoogleSignIn({
      env, code: "4/0AbCd", verifier: started.verifier,
      fetchImpl: async (u, init) => ((sent = new URLSearchParams(String(init.body))), json(body, status)),
    });
    return { result, sent };
  };
  const good = await exchange({ refresh_token: "1//0gFAKErefresh", access_token: "ya29.x" });
  assert.deepEqual(good.result, { ok: true, refreshToken: "1//0gFAKErefresh" });
  assert.equal(good.sent.get("code_verifier"), started.verifier);
  assert.equal(good.sent.get("grant_type"), "authorization_code");
  assert.match((await exchange({ error: "invalid_grant" }, 400)).result.message, /already used or has expired/);
});

const talk = (db, command, args, extra = {}) =>
  handleDirectCommand({ command, args, db, now: Date.now(), timezone: "Africa/Lagos", transport: "telegram", ...extra });

test("/connect github walks the whole device flow in chat, and the token never appears in a reply", async () => {
  await withDb(async (db) => {
    const env = { GITHUB_OAUTH_CLIENT_ID: "Iv1.fakeclientid" };
    let polls = 0;
    const fetchImpl = async (url) => {
      if (String(url).endsWith("/device/code")) return json({ device_code: "dev123", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", expires_in: 900 });
      polls += 1;
      return polls === 1 ? json({ error: "authorization_pending" }) : json({ access_token: "gho_FAKE_access_token_123" });
    };
    const opened = await talk(db, "connect", ["github"], { env, fetchImpl });
    assert.match(opened, /github\.com\/login\/device and enter the code ABCD-1234/);
    assert.match(await talk(db, "connect", ["github", "check"], { env, fetchImpl }), /Not approved on GitHub yet/);
    const done = await talk(db, "connect", ["github", "check"], { env, fetchImpl });
    assert.match(done, /GitHub is connected, and the key is kept encrypted\. Say \/restart/);
    assert.doesNotMatch(`${opened}${done}`, /gho_FAKE/);
    const env2 = {};
    assert.deepEqual(applyConnections(db, env2), ["github"]);
    assert.equal(env2.GITHUB_BOT_TOKEN, "gho_FAKE_access_token_123");
    assert.equal(await talk(db, "connect", ["github", "check"], { env, fetchImpl }), "There is no GitHub sign-in waiting. Start one with /connect github.");
  });
});

test("/connect google gives an address, rejects a stranger's code, and connects with the right one", async () => {
  await withDb(async (db) => {
    const env = { GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "client-secret-value" };
    const fetchImpl = async () => json({ refresh_token: "1//0gFAKErefresh" });
    const first = await talk(db, "connect", ["google"], { env, fetchImpl });
    const address = first.match(/https:\/\/accounts\.google\.com\S+/)[0];
    const state = new URL(address).searchParams.get("state");
    assert.match(await talk(db, "connect", ["google", `http://127.0.0.1:8765/?state=wrong&code=4/0AbCdEfGhIj`], { env, fetchImpl }), /different sign-in/);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM connections").get().n, 0);
    assert.match(await talk(db, "connect", ["google", `http://127.0.0.1:8765/?error=access_denied`], { env, fetchImpl }), /Nothing was connected/);
    const reply = await talk(db, "connect", ["google", `http://127.0.0.1:8765/?state=${state}&code=4/0AbCdEfGhIj`], { env, fetchImpl });
    assert.match(reply, /Google Calendar is connected/);
    assert.doesNotMatch(reply, /FAKErefresh/);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM state WHERE key = 'connect:google'").get().n, 0, "a code is single use");
    assert.match(await talk(db, "connect", ["google", "4/0AbCdEfGhIj"], { env, fetchImpl }), /no Google sign-in waiting/);
  });
});

test("a token provider is refused in chat, and the list and disconnect never show a secret", async () => {
  await withDb(async (db) => {
    for (const name of ["notion", "todoist"]) assert.match(await talk(db, "connect", [name, TOKEN]), /never take a token in chat/);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM connections").get().n, 0, "a token typed in chat was not stored");
    saveConnection(db, "notion", { token: TOKEN }, { env: {} });
    const list = await talk(db, "connections", []);
    assert.match(list, /Notion/);
    assert.doesNotMatch(list, /FAKE_token/);
    assert.match(await talk(db, "disconnect", ["notion"]), /Notion is disconnected/);
    assert.match(await talk(db, "disconnect", ["notion"]), /was not connected/);
    assert.match(await talk(db, "disconnect", ["nope"]), /Usage: \/disconnect/);
  });
});

test("/restart only works where a restart hook was given, and says so otherwise", async () => {
  await withDb(async (db) => {
    assert.match(await talk(db, "restart", []), /cannot restart myself/);
    let called = 0;
    assert.match(await talk(db, "restart", [], { restart: () => (called += 1) }), /Restarting now/);
    assert.equal(called, 1);
  });
});

// --- the dashboard API ---------------------------------------------------------------------

async function withApi(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-connections-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const api = createSpectraApi({
    db,
    env: { SPECTRA_WEB_NO_AUTH: "true", SPECTRA_WEB_ORIGIN: "http://localhost:5173" },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const csrf = (await (await fetch(`${base}/api/me`)).json()).csrfToken;
    await run({ base, db, csrf });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const put = (base, csrf, provider, body) =>
  fetch(`${base}/api/connections/${provider}`, {
    method: "PUT",
    headers: { "content-type": "application/json", ...(csrf ? { "x-spectra-csrf": csrf } : {}) },
    body: JSON.stringify(body),
  });

test("the dashboard takes a token, keeps it encrypted, and never reads it back", async () => {
  await withApi(async ({ base, db, csrf }) => {
    assert.equal((await put(base, null, "notion", { token: TOKEN })).status, 403, "a write needs the CSRF token");
    const saved = await put(base, csrf, "notion", { token: TOKEN });
    assert.equal(saved.status, 200);
    const body = await saved.json();
    assert.equal(body.restartNeeded, true);
    assert.doesNotMatch(JSON.stringify(body), /FAKE_token/);
    const stored = db.prepare("SELECT secret FROM connections WHERE provider = 'notion'").get();
    assert.doesNotMatch(stored.secret, /FAKE_token/);

    const listed = await (await fetch(`${base}/api/connections`)).json();
    assert.deepEqual(listed.items.map((item) => item.provider), ["notion"]);
    assert.doesNotMatch(JSON.stringify(listed), /FAKE_token|secret/i);
    assert.deepEqual(listed.providers.map((p) => [p.id, p.tokenEntry]), Object.keys(PROVIDERS).map((id) => [id, Object.keys(PROVIDERS[id].env).includes("token")]));

    assert.equal((await put(base, csrf, "google", { token: TOKEN })).status, 400, "Google signs in from chat, not with a pasted token");
    assert.equal((await put(base, csrf, "notion", { token: "short" })).status, 400);
    assert.equal((await put(base, csrf, "notion", { token: TOKEN, extra: 1 })).status, 400);

    assert.equal((await fetch(`${base}/api/connections/notion`, { method: "DELETE" })).status, 403);
    const removed = await fetch(`${base}/api/connections/notion`, { method: "DELETE", headers: { "x-spectra-csrf": csrf } });
    assert.equal((await removed.json()).removed, true);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM connections").get().n, 0);
  });
});
