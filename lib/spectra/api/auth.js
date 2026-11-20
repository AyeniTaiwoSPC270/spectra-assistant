import { createHash, createHmac, randomBytes, timingSafeEqual, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const SCRYPT_OPTIONS = { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < 1 || passphrase.length > 1024) {
    throw new TypeError("Passphrase must contain between 1 and 1024 characters");
  }
  const salt = randomBytes(SALT_BYTES);
  const key = await scrypt(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS);
  return `scrypt$${salt.toString("hex")}$${Buffer.from(key).toString("hex")}`;
}

export async function verifyPassphrase(passphrase, encodedHash) {
  if (typeof passphrase !== "string" || passphrase.length > 1024 || typeof encodedHash !== "string") return false;
  const match = /^scrypt\$([a-f\d]{32})\$([a-f\d]{128})$/i.exec(encodedHash);
  if (!match) return false;
  const salt = Buffer.from(match[1], "hex");
  const expected = Buffer.from(match[2], "hex");
  const actual = Buffer.from(await scrypt(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function hashSessionToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function csrfTokenForSession(token, secret) {
  return createHmac("sha256", secret).update(token).digest("base64url");
}

export function createSessionToken() {
  return randomBytes(32).toString("hex");
}

export function constantTimeStringEqual(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string") return false;
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Local mode: the owner said there is nothing to sign in to.
 *
 * This is read from an explicit environment flag rather than inferred from a missing
 * passphrase, so an operator who forgets to configure a hash gets an error instead of
 * an open dashboard. It only makes sense when the API is bound to loopback.
 */
export function webAuthDisabled(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env.SPECTRA_WEB_NO_AUTH || "").trim());
}

/** The web API is useful when either sign-in mode is actually configured. */
export function webApiEnabled(env = process.env) {
  return Boolean(String(env.SPECTRA_WEB_PASSPHRASE_HASH || "").trim()) || webAuthDisabled(env);
}
