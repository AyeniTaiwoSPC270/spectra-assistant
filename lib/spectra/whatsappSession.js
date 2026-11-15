import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Where the linked device's credentials live.
 *
 * Both the runtime and the pairing script read it from here so they can never
 * disagree about the folder — a mismatch would pair into one place and boot
 * looking in another, which fails as a silent half-start.
 */
export function whatsappSessionDir(env = process.env) {
  return String(env.WHATSAPP_SESSION_DIR || "").trim() || "session";
}

export function whatsappCredsPath(env = process.env) {
  return path.join(whatsappSessionDir(env), "creds.json");
}

export function hasWhatsAppSession({ env = process.env, exists = existsSync } = {}) {
  return Boolean(exists(whatsappCredsPath(env)));
}
