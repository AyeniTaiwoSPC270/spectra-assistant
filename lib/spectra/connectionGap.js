/**
 * When her WhatsApp line was last up, and since when it has not been.
 *
 * A dropped session leaves a hole in what she ever received: anything sent to the
 * number while she was logged out is not in her memory, and never will be. Knowing
 * the hole exists is the difference between "nothing reached me" and "the logs show
 * everything that reached me", which is the sentence that made her deny a real message.
 */

const OPEN_KEY = "whatsapp.last_open";
const CLOSE_KEY = "whatsapp.last_close";

function read(db, key) {
  try {
    const raw = db.prepare("SELECT value FROM state WHERE key = ?").get(key)?.value;
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(db, key, value) {
  try {
    db.prepare(
      "INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(key, JSON.stringify(value));
  } catch {
    // A missing record must never take the connection down with it.
  }
}

export function markWhatsAppOpen(db, at = Date.now()) {
  write(db, OPEN_KEY, { at: Number(at) || Date.now() });
  write(db, CLOSE_KEY, null);
}

export function markWhatsAppClosed(db, { at = Date.now(), status = null, needsRelink = false } = {}) {
  write(db, CLOSE_KEY, { at: Number(at) || Date.now(), status: status ?? null, needsRelink: Boolean(needsRelink) });
}

/**
 * The stretch she has been offline, or null when she is up: a session that opened
 * after the last close has no hole in it.
 */
export function whatsappGap(db) {
  const closed = read(db, CLOSE_KEY);
  if (!closed?.at) return null;
  const opened = read(db, OPEN_KEY);
  if (opened?.at && Number(opened.at) >= Number(closed.at)) return null;
  return { since: Number(closed.at), status: closed.status ?? null, needsRelink: Boolean(closed.needsRelink) };
}

/** How the gap reads in a sentence, in his own timezone. */
export function gapSinceText(gap, timezone = "Africa/Lagos") {
  if (!gap?.since) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(gap.since));
  } catch {
    return new Date(gap.since).toISOString();
  }
}
