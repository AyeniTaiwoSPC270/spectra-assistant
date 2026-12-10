/**
 * The pinned primary channel: where everything she starts herself goes. Replies go back on the
 * channel the owner wrote from. If the pinned channel is down she uses the other connected channel
 * the owner last used and says so; with none connected she holds the message on the pinned one
 * (the owner outbox retries it).
 */

export const PRIMARY_KEY = "owner:primary_channel";
export const CHANNELS = ["telegram", "whatsapp", "app"];
const DEFAULT_CHANNEL = "telegram";

/** The pinned channel; until the owner pins one, the configured default (Telegram if there is none). */
export function getPrimaryChannel(db, fallback = DEFAULT_CHANNEL) {
  const value = db.prepare("SELECT value FROM state WHERE key = ?").get(PRIMARY_KEY)?.value;
  if (CHANNELS.includes(value)) return value;
  return CHANNELS.includes(fallback) ? fallback : DEFAULT_CHANNEL;
}

export function setPrimaryChannel(db, channel, { isConnected }) {
  if (!CHANNELS.includes(channel)) return { ok: false, code: "UNKNOWN_CHANNEL", message: "Choose telegram, whatsapp or app." };
  if (!isConnected(channel)) return { ok: false, code: "NOT_CONNECTED", message: `${channel} is not connected right now, so I won't pin it.` };
  db.prepare("INSERT INTO state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(PRIMARY_KEY, channel);
  return { ok: true, channel };
}

/** Where a message goes. `replyTo` is the channel the owner just wrote from, when this is an answer. */
export function resolveDestination({ primary, isConnected, lastUsed = null, replyTo = null }) {
  if (replyTo && CHANNELS.includes(replyTo)) return { channel: replyTo, fellBack: false };
  if (isConnected(primary)) return { channel: primary, fellBack: false };
  const others = CHANNELS.filter((channel) => channel !== primary && isConnected(channel));
  if (!others.length) return { channel: primary, fellBack: false, held: true };
  const chosen = others.includes(lastUsed) ? lastUsed : others[0];
  return { channel: chosen, fellBack: true, because: `${primary} is not connected` };
}

/** The words she says back after a change was asked for. */
export function primaryReply(result) {
  if (result.ok) return `Done. I will start things on ${result.channel} from now on. I still answer where you write from.`;
  return result.message;
}

const NAMES ={ telegram: "telegram", whatsapp: "whatsapp", app: "app" };

/** "/primary whatsapp" or a plain request to switch; null when it is not one. */
export function parsePrimaryRequest(text) {
  const body = String(text || "").trim().toLowerCase();
  const slash = /^\/primary\s+(telegram|whatsapp|app)\b/.exec(body);
  if (slash) return NAMES[slash[1]];
  const wantsChange =
    /\b(primary|main|default|preferred)\s+channel\b/.test(body) ||
    /\b(message|text|contact|reach|ping)\s+me\s+(on|via|through)\s+(the\s+)?(telegram|whatsapp|app)\b.*\b(from now on|instead|always)\b/.test(body) ||
    /\b(from now on|always)\b.*\b(message|text|contact|reach|ping)\s+me\s+(on|via|through)\b/.test(body);
  if (!wantsChange) return null;
  const named = /\b(telegram|whatsapp|app)\b/.exec(body);
  return named ? NAMES[named[1]] : null;
}
