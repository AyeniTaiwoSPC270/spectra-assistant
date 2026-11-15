/**
 * Which channel he last talked to her on.
 *
 * Reminders and her own initiative follow that channel, so a reminder he set on
 * WhatsApp comes back on WhatsApp. The preference is a heuristic by design: it
 * records where he last spoke, not where he is looking. A preference from before
 * this boot, or for a channel that is not connected, is treated as no preference
 * rather than blindly honoured.
 */

export const OWNER_CHANNEL_KEY = "active:owner_channel";
const CHANNELS = new Set(["telegram", "whatsapp"]);

function other(channel) {
  return channel === "telegram" ? "whatsapp" : "telegram";
}

export function recordOwnerChannel(db, channel, now = Date.now()) {
  if (!db || !CHANNELS.has(channel)) return false;
  db.prepare("INSERT INTO state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    OWNER_CHANNEL_KEY,
    JSON.stringify({ channel, ts: Number(now) }),
  );
  return true;
}

export function readOwnerChannel(db) {
  try {
    const row = db.prepare("SELECT value FROM state WHERE key = ?").get(OWNER_CHANNEL_KEY);
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value);
    if (!CHANNELS.has(parsed?.channel)) return null;
    return { channel: parsed.channel, ts: Number(parsed.ts) || 0 };
  } catch {
    // A corrupt preference must not stop a reminder; it counts as no preference.
    return null;
  }
}

export function resolveProactiveChannel({
  db,
  primary = "telegram",
  isConnected = () => false,
  bootAt = 0,
  now = Date.now(),
} = {}) {
  const reason = (channel, why, preferred) => ({ channel, reason: why, preferred, at: Number(now) });
  const last = readOwnerChannel(db);

  if (last && last.ts >= Number(bootAt)) {
    if (isConnected(last.channel)) return reason(last.channel, "last_used", last.channel);
    if (isConnected(other(last.channel))) return reason(other(last.channel), "disconnected_fallback", last.channel);
    return reason(primary, "no_channel_connected", last.channel);
  }

  if (isConnected(primary)) return reason(primary, "no_preference", primary);
  if (isConnected(other(primary))) return reason(other(primary), "primary_disconnected", primary);
  return reason(primary, "no_channel_connected", primary);
}
