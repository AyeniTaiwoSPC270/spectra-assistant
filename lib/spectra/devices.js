import { createHash, randomBytes, randomInt } from "node:crypto";

/**
 * Phones paired with her. Cookies and CSRF tokens belong to a browser; an app gets its own
 * long-lived token instead, which he can revoke one device at a time.
 *
 * Pairing: he types /pair in a chat he already controls, gets a one-time code, and types
 * it into the app, which trades it for a token. The code lives ten minutes, works once,
 * and ten wrong guesses lock pairing out for ten minutes and burn every outstanding code.
 * Only a hash of the token is stored, so the database cannot be used to sign in.
 */

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I, L, O, 0 or 1 to misread
const CODE_LENGTH = 8;
export const PAIR_TTL_MS = 10 * 60_000;
export const MAX_ACTIVE_CODES = 3;
export const MAX_FAILURES = 10;
export const MAX_DEVICES = 5;
const FAILURE_WINDOW_MS = 10 * 60_000;
const SEEN_EVERY_MS = 60_000;

const sha = (text) => createHash("sha256").update(text).digest("hex");
const normalise = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

function audit(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(Number(now), event, JSON.stringify(detail));
  } catch {
    // The device row is the record that matters.
  }
}

const read = (db, key) => {
  try {
    const row = db.prepare("SELECT value FROM state WHERE key = ?").get(key);
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
};
const write = (db, key, value) => db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, JSON.stringify(value));

function liveCodes(db, now) {
  const keys = db.prepare("SELECT key, value FROM state WHERE key LIKE 'pair:code:%'").all();
  const live = [];
  for (const row of keys) {
    let expiresAt = 0;
    try {
      expiresAt = Number(JSON.parse(row.value).expiresAt);
    } catch {
      // A broken row counts as expired.
    }
    if (expiresAt > Number(now)) live.push(row.key);
    else db.prepare("DELETE FROM state WHERE key = ?").run(row.key);
  }
  return live;
}

/** A code to type into the app, e.g. K7QF-93MZ. */
export function createPairingCode(db, now = Date.now()) {
  if (db.prepare("SELECT COUNT(*) n FROM devices WHERE revoked_at IS NULL").get().n >= MAX_DEVICES)
    return { ok: false, code: "TOO_MANY_DEVICES", message: `${MAX_DEVICES} phones are already paired. /unpair one first.` };
  const lock = read(db, "pair:locked");
  if (lock && Number(lock.until) > Number(now))
    return { ok: false, code: "PAIRING_LOCKED", message: "Pairing is locked after too many wrong codes. Try again in a few minutes." };
  const live = liveCodes(db, now);
  // The oldest outstanding code makes way, so a lost one cannot pile up.
  if (live.length >= MAX_ACTIVE_CODES) db.prepare("DELETE FROM state WHERE key = ?").run(live[0]);
  const raw = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  write(db, `pair:code:${sha(raw)}`, { expiresAt: Number(now) + PAIR_TTL_MS });
  audit(db, now, "pairing_code_made", {});
  return { ok: true, code: `${raw.slice(0, 4)}-${raw.slice(4)}`, expiresAt: Number(now) + PAIR_TTL_MS };
}

/** Trade a code for a token. A wrong guess is counted; ten in ten minutes lock it. */
export function redeemPairingCode(db, code, name, now = Date.now()) {
  const lock = read(db, "pair:locked");
  if (lock && Number(lock.until) > Number(now))
    return { ok: false, code: "PAIRING_LOCKED", message: "Pairing is locked after too many wrong codes. Try again in a few minutes." };
  const key = `pair:code:${sha(normalise(code))}`;
  const row = read(db, key);
  if (!row || Number(row.expiresAt) <= Number(now)) {
    const failures = read(db, "pair:failures");
    const fresh = failures && Number(now) - Number(failures.since) < FAILURE_WINDOW_MS;
    const state = { count: (fresh ? Number(failures.count) : 0) + 1, since: fresh ? Number(failures.since) : Number(now) };
    write(db, "pair:failures", state);
    if (state.count >= MAX_FAILURES) {
      db.prepare("DELETE FROM state WHERE key LIKE 'pair:code:%'").run();
      write(db, "pair:locked", { until: Number(now) + FAILURE_WINDOW_MS });
      db.prepare("DELETE FROM state WHERE key = 'pair:failures'").run();
      audit(db, now, "pairing_locked", {});
    }
    return { ok: false, code: "BAD_CODE", message: "That code is wrong or has expired. Type /pair for a new one." };
  }
  if (db.prepare("SELECT COUNT(*) n FROM devices WHERE revoked_at IS NULL").get().n >= MAX_DEVICES)
    return { ok: false, code: "TOO_MANY_DEVICES", message: "Too many phones are paired." };
  db.prepare("DELETE FROM state WHERE key = ?").run(key);
  const token = `spd_${randomBytes(32).toString("hex")}`;
  const label = String(name || "Android phone").replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0, 40) || "Android phone";
  const info = db
    .prepare("INSERT INTO devices(token_hash, name, created_at, last_seen_at) VALUES (?, ?, ?, ?)")
    .run(sha(token), label, Number(now), Number(now));
  audit(db, now, "device_paired", { id: Number(info.lastInsertRowid), name: label });
  return { ok: true, token, deviceId: Number(info.lastInsertRowid), name: label };
}

/** The device a bearer token belongs to, or null. A revoked token never works again. */
export function verifyDeviceToken(db, token, now = Date.now()) {
  if (!/^spd_[a-f0-9]{64}$/.test(String(token || ""))) return null;
  const row = db.prepare("SELECT id, name, last_seen_at FROM devices WHERE token_hash = ? AND revoked_at IS NULL").get(sha(token));
  if (!row) return null;
  if (Number(now) - Number(row.last_seen_at) > SEEN_EVERY_MS)
    db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(Number(now), row.id);
  return { id: row.id, name: row.name };
}

export function listDevices(db) {
  return db
    .prepare("SELECT id, name, created_at, last_seen_at FROM devices WHERE revoked_at IS NULL ORDER BY id")
    .all()
    .map((row) => ({ id: row.id, name: row.name, pairedAt: row.created_at, lastSeenAt: row.last_seen_at }));
}

export function revokeDevice(db, id, now = Date.now()) {
  const changed = db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(Number(now), Number(id)).changes === 1;
  if (changed) audit(db, now, "device_revoked", { id: Number(id) });
  return changed;
}
