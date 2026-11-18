import { guestStatus } from "./guestAccess.js";

function visibleText(message) {
  const body = message?.message || {};
  const text =
    body.conversation ||
    body.extendedTextMessage?.text ||
    body.imageMessage?.caption ||
    body.videoMessage?.caption ||
    body.documentMessage?.caption;
  if (typeof text === "string" && text.trim()) return text.trim().slice(0, 8000);
  if (body.imageMessage) return "[image]";
  if (body.audioMessage) return body.audioMessage.ptt ? "[voice note]" : "[audio]";
  if (body.videoMessage) return "[video]";
  if (body.documentMessage) return "[document]";
  if (body.stickerMessage) return "[sticker]";
  return "";
}

/**
 * Her own words in an enabled chat. Two lanes answer in the same group, and a guest
 * who quotes her back has to find that line in the thread she reads, or she denies
 * having said it.
 */
export function recordChatSpoken(db, { chatJid, text, name = "Spectra" } = {}, now = Date.now()) {
  const body = String(text || "").trim();
  if (!db || !chatJid || !body) return false;
  const permission = db.prepare("SELECT can_read FROM chat_access WHERE jid = ?").get(chatJid);
  if (!permission?.can_read) return false;
  db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts, msg_id) VALUES (?, ?, ?, ?, ?, ?)").run(
    chatJid,
    null,
    name,
    body.slice(0, 8000),
    Number(now),
    null,
  );
  return true;
}

/**
 * The last message she sent in a chat, so "delete what you just said" has an id to
 * point at. Kept per chat in `state`: one row, overwritten, never growing.
 */
export function recordOwnMessage(db, { chatJid, msgId, text } = {}, now = Date.now()) {
  if (!db || !chatJid || !msgId) return false;
  try {
    db.prepare(
      "INSERT INTO state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(
      `own_message:${chatJid}`,
      JSON.stringify({ id: String(msgId), text: String(text || "").slice(0, 200), ts: Number(now) }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * The message is gone, so the pointer must go with it. Without this a second
 * "delete that" keeps answering yes to a revoke WhatsApp has nothing left to do.
 */
export function forgetOwnMessage(db, chatJid, msgId = null) {
  if (!db || !chatJid) return false;
  try {
    const key = `own_message:${chatJid}`;
    const value = db.prepare("SELECT value FROM state WHERE key = ?").get(key)?.value;
    if (!value) return false;
    if (msgId) {
      const held = JSON.parse(value)?.id;
      if (held && String(held) !== String(msgId)) return false;
    }
    db.prepare("DELETE FROM state WHERE key = ?").run(key);
    return true;
  } catch {
    return false;
  }
}

export function lastOwnMessage(db, chatJid) {
  try {
    const value = db.prepare("SELECT value FROM state WHERE key = ?").get(`own_message:${chatJid}`)?.value;
    if (!value) return null;
    const parsed = JSON.parse(value);
    return parsed?.id ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * A chat she may read: a group he switched on, or a private chat with somebody he has
 * already allowed. A group he never enabled stays unread, and so does a stranger who is
 * still waiting on his decision.
 */
function chatReadable(db, jid) {
  const permission = db.prepare("SELECT can_read FROM chat_access WHERE jid = ?").get(jid);
  if (permission?.can_read) return true;
  if (String(jid).endsWith("@g.us")) return false;
  return guestStatus(db, jid, jid) === "allowed";
}

export function recordAllowedChatMessage(db, message, now = Date.now()) {
  const key = message?.key;
  const jid = key?.remoteJid;
  if (!jid || key.fromMe === true || jid === "status@broadcast" || message.message?.protocolMessage) return false;
  if (!chatReadable(db, jid)) return false;
  const text = visibleText(message);
  if (!text) return false;
  // The same message can reach her twice: once before a lane decides what to do with
  // it, and once from the lane itself. A repeated line in the thread is worse than a
  // missing one, because "what did they say" then reads back as if it were said twice.
  const msgId = typeof key.id === "string" ? key.id.slice(0, 256) : null;
  if (msgId && db.prepare("SELECT 1 FROM chat_log WHERE msg_id = ? LIMIT 1").get(msgId)) return false;
  db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts, msg_id) VALUES (?, ?, ?, ?, ?, ?)").run(
    jid,
    key.participant || null,
    typeof message.pushName === "string" ? message.pushName.slice(0, 200) : null,
    text,
    Number(now),
    msgId,
  );
  return true;
}
