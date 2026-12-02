import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Accounts she is signed in to, kept encrypted in the database rather than as keys in a
 * config file. The secret never passes through a chat: tokens come in through the
 * authenticated dashboard API, GitHub through a device code, Google through the
 * desktop-app flow where only a one-time authorisation code is pasted back.
 *
 * Encryption is AES-256-GCM. The key is SPECTRA_CONNECTOR_KEY, or a file beside the
 * database created on first use (mode 600), so a copy of the database alone, or a backup
 * of it, does not hold usable tokens.
 */

export const PROVIDERS = {
  google: { label: "Google Calendar", env: { refresh_token: "GOOGLE_REFRESH_TOKEN" } },
  github: { label: "GitHub", env: { token: "GITHUB_BOT_TOKEN" } },
  notion: { label: "Notion", env: { token: "NOTION_TOKEN" } },
  todoist: { label: "Todoist", env: { token: "TODOIST_TOKEN" } },
};

const MAGIC = Buffer.from("SPC1");

function keyFor(db, env) {
  const given = String(env?.SPECTRA_CONNECTOR_KEY || "").trim();
  if (given.length >= 16) return createHash("sha256").update(given).digest();
  const dbPath = String(db?.name || "");
  if (!dbPath || dbPath === ":memory:") throw new Error("There is nowhere to keep the connector key");
  const file = path.join(path.dirname(path.resolve(dbPath)), "connector.key");
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  }
  return createHash("sha256").update(readFileSync(file, "utf8").trim()).digest();
}

export function encryptSecret(value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]).toString("base64");
}

export function decryptSecret(blob, key) {
  const raw = Buffer.from(String(blob), "base64");
  if (raw.length < MAGIC.length + 28 || !raw.subarray(0, 4).equals(MAGIC)) throw new Error("Not a connector secret");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(4, 16));
  decipher.setAuthTag(raw.subarray(16, 32));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]).toString("utf8"));
}

function audit(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(Number(now), event, JSON.stringify(detail));
  } catch {
    // The connection row is the record that matters.
  }
}

export function saveConnection(db, provider, secret, { env = process.env, now = Date.now(), meta = null } = {}) {
  if (!PROVIDERS[provider]) return { ok: false, code: "UNKNOWN_PROVIDER", message: `I can connect ${Object.keys(PROVIDERS).join(", ")}.` };
  const wanted = Object.keys(PROVIDERS[provider].env);
  const clean = {};
  for (const field of wanted) {
    const value = typeof secret?.[field] === "string" ? secret[field].trim() : "";
    if (value.length < 8 || value.length > 4000 || /\s/.test(value))
      return { ok: false, code: "BAD_SECRET", message: `That ${field.replace("_", " ")} does not look right.` };
    clean[field] = value;
  }
  const blob = encryptSecret(clean, keyFor(db, env));
  db.prepare(
    `INSERT INTO connections(provider, secret, meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET secret = excluded.secret, meta = excluded.meta, updated_at = excluded.updated_at`,
  ).run(provider, blob, meta ? JSON.stringify(meta) : null, Number(now), Number(now));
  audit(db, now, "connection_saved", { provider });
  return { ok: true, provider, label: PROVIDERS[provider].label };
}

export function removeConnection(db, provider, { now = Date.now() } = {}) {
  const removed = db.prepare("DELETE FROM connections WHERE provider = ?").run(String(provider)).changes === 1;
  if (removed) audit(db, now, "connection_removed", { provider });
  return removed;
}

/** What is connected, never the secret. */
export function listConnections(db) {
  return db
    .prepare("SELECT provider, created_at, updated_at FROM connections ORDER BY provider")
    .all()
    .filter((row) => PROVIDERS[row.provider])
    .map((row) => ({ provider: row.provider, label: PROVIDERS[row.provider].label, connectedAt: row.created_at, updatedAt: row.updated_at }));
}

/**
 * Put saved secrets where the integrations already look for them, at start-up. A key
 * set in config.env still wins: an explicit setting is never overridden by a stored one.
 * Returns the providers it switched on.
 */
export function applyConnections(db, env = process.env) {
  const applied = [];
  let rows;
  try {
    rows = db.prepare("SELECT provider, secret FROM connections").all();
  } catch {
    // An older database without the table simply has nothing saved.
    return applied;
  }
  for (const row of rows) {
    const spec = PROVIDERS[row.provider];
    if (!spec) continue;
    let secret;
    try {
      secret = decryptSecret(row.secret, keyFor(db, env));
    } catch {
      continue;
    }
    for (const [field, name] of Object.entries(spec.env)) {
      if (secret[field] && !String(env[name] || "").trim()) {
        env[name] = secret[field];
        if (!applied.includes(row.provider)) applied.push(row.provider);
      }
    }
  }
  return applied;
}

// --- Sign-in flows ---------------------------------------------------------------------

const form = (fields) => new URLSearchParams(fields).toString();
const FORM = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };

async function postForm(fetchImpl, url, fields) {
  const response = await fetchImpl(url, { method: "POST", headers: FORM, body: form(fields), signal: AbortSignal.timeout(20_000) });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // A non-JSON answer is handled as a failure by the caller.
  }
  return { status: response.status, json };
}

/** GitHub's device flow: no redirect and no secret, so it works from a server. */
export async function startGithubSignIn({ env = process.env, fetchImpl = fetch } = {}) {
  const clientId = String(env.GITHUB_OAUTH_CLIENT_ID || "").trim();
  if (!clientId)
    return { ok: false, code: "NOT_CONFIGURED", message: "GitHub sign-in needs a GitHub OAuth app (GITHUB_OAUTH_CLIENT_ID, device flow switched on). docs/INTEGRATIONS_SETUP.md says how." };
  const { status, json } = await postForm(fetchImpl, "https://github.com/login/device/code", { client_id: clientId, scope: "repo" });
  if (status !== 200 || !json?.device_code)
    return { ok: false, code: "SIGN_IN_FAILED", message: "GitHub did not start the sign-in." };
  return {
    ok: true,
    deviceCode: json.device_code,
    userCode: json.user_code,
    verificationUri: json.verification_uri,
    interval: Number(json.interval) || 5,
    expiresAt: Date.now() + (Number(json.expires_in) || 900) * 1000,
  };
}

/** One poll. "pending" is a normal answer: he has not finished approving yet. */
export async function checkGithubSignIn({ env = process.env, fetchImpl = fetch, deviceCode }) {
  const clientId = String(env.GITHUB_OAUTH_CLIENT_ID || "").trim();
  const { json } = await postForm(fetchImpl, "https://github.com/login/oauth/access_token", {
    client_id: clientId,
    device_code: deviceCode,
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
  });
  if (json?.access_token) return { ok: true, token: json.access_token };
  const code = String(json?.error || "");
  if (code === "authorization_pending" || code === "slow_down") return { ok: false, pending: true, code };
  if (code === "expired_token") return { ok: false, code, message: "That code expired. Start again with /connect github." };
  if (code === "access_denied") return { ok: false, code, message: "It was declined on GitHub, so nothing was connected." };
  return { ok: false, code: code || "SIGN_IN_FAILED", message: "GitHub did not give a token." };
}

const GOOGLE_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const GOOGLE_REDIRECT = "http://127.0.0.1:8765/";
const base64url = (buffer) => buffer.toString("base64url");

/** Google's desktop-app flow: an address to open now, and a one-time code to bring back. */
export function startGoogleSignIn({ env = process.env } = {}) {
  const clientId = String(env.GOOGLE_CLIENT_ID || "").trim();
  if (!clientId || !String(env.GOOGLE_CLIENT_SECRET || "").trim())
    return { ok: false, code: "NOT_CONFIGURED", message: "Google sign-in needs your own OAuth client (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, type Desktop app). docs/INTEGRATIONS_SETUP.md says how." };
  const verifier = base64url(randomBytes(32));
  const state = base64url(randomBytes(12));
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: GOOGLE_REDIRECT,
    response_type: "code",
    scope: GOOGLE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: base64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
  }).toString();
  return { ok: true, url: url.toString(), verifier, state };
}

/** Accepts the whole address the browser ended on, or just the code from it. */
export function parseGoogleReturn(text) {
  const raw = String(text || "").trim();
  try {
    const url = new URL(raw);
    return { code: url.searchParams.get("code"), state: url.searchParams.get("state"), error: url.searchParams.get("error") };
  } catch {
    return { code: /^[\w./-]{10,}$/.test(raw) ? raw : null, state: null, error: null };
  }
}

export async function finishGoogleSignIn({ env = process.env, fetchImpl = fetch, code, verifier }) {
  const { status, json } = await postForm(fetchImpl, "https://oauth2.googleapis.com/token", {
    client_id: String(env.GOOGLE_CLIENT_ID || ""),
    client_secret: String(env.GOOGLE_CLIENT_SECRET || ""),
    code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: GOOGLE_REDIRECT,
  });
  if (status === 200 && json?.refresh_token) return { ok: true, refreshToken: json.refresh_token };
  if (json?.error === "invalid_grant") return { ok: false, code: "invalid_grant", message: "That code was already used or has expired. Start again with /connect google." };
  return { ok: false, code: json?.error || "SIGN_IN_FAILED", message: "Google did not give back a sign-in." };
}
