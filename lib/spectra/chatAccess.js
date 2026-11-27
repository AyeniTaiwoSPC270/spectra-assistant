import { guestStatus } from "./guestAccess.js";
import {
  bodyOf,
  markGroupMessageDeleted,
  messageMeta,
  recordGroupOutbound,
  recordGroupSignal,
  upsertGroupMember,
} from "./groupStore.js";

/**
 * Her own words in an enabled chat. Two lanes answer in the same group, and a guest
 * who quotes her back has to find that line in the thread she reads, or she denies
 * having said it.
 */
export function recordChatSpoken(
  db,
  { chatJid, text, name = "Spectra", kind = "reply", modelBacked = false, memberJid = null } = {},
  now = Date.now(),
) {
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
  if (String(chatJid).endsWith("@g.us"))
    recordGroupOutbound(db, { chatJid, memberJid, kind, modelBacked }, now);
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
  if (!jid || key.fromMe === true || jid === "status@broadcast") return false;
  if (!chatReadable(db, jid)) return false;
  const body = bodyOf(message) || {};
  const msgId = typeof key.id === "string" ? key.id.slice(0, 256) : null;
  const actorName = typeof message.pushName === "string" ? message.pushName.slice(0, 200) : null;
  const inGroup = String(jid).endsWith("@g.us");

  // A reaction is a signal, not a chat line. It used to be dropped because it has
  // no words; keeping it as a reaction is what lets the room's mood be read without
  // copying anybody's message.
  if (body.reactionMessage) {
    if (!inGroup) return false;
    const reaction = body.reactionMessage;
    recordGroupSignal(db, {
      chatJid: jid,
      msgId,
      actorJid: key.participant || null,
      actorName,
      kind: "reaction",
      emoji: reaction.text || null,
      targetMsgId: reaction.key?.id ? String(reaction.key.id).slice(0, 256) : null,
    }, now);
    return false;
  }

  // A revoke is a tombstone on the line it deletes, plus the signal that it happened.
  if (body.protocolMessage) {
    if (!inGroup) return false;
    const protocol = body.protocolMessage;
    const target = protocol.key?.id ? String(protocol.key.id).slice(0, 256) : null;
    const isDelete = Number(protocol.type) === 0 || /revoke/i.test(String(protocol.type || ""));
    recordGroupSignal(db, {
      chatJid: jid,
      msgId,
      actorJid: key.participant || null,
      actorName,
      kind: isDelete ? "delete" : "system",
      targetMsgId: target,
      detail: isDelete ? null : String(protocol.type || "protocol").slice(0, 80),
    }, now);
    if (isDelete && target) markGroupMessageDeleted(db, jid, target, now);
    return false;
  }

  const meta = messageMeta(message);
  if (!meta.text) return false;
  // The same message can reach her twice: once before a lane decides what to do with
  // it, and once from the lane itself. A repeated line in the thread is worse than a
  // missing one, because "what did they say" then reads back as if it were said twice.
  if (msgId && db.prepare("SELECT 1 FROM chat_log WHERE msg_id = ? LIMIT 1").get(msgId)) return false;
  db.prepare(
    `INSERT INTO chat_log(jid, sender, sender_name, text, ts, msg_id, quoted_msg_id, quoted_author_jid,
       quoted_author_name, quoted_text, mentions, forwarded, kind, media_text, media_meta, edited_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    jid,
    key.participant || null,
    actorName,
    meta.text,
    Number(now),
    msgId,
    meta.quotedMsgId,
    meta.quotedAuthorJid,
    null,
    meta.quotedText,
    meta.mentions,
    meta.forwarded ? 1 : 0,
    meta.kind,
    meta.mediaText,
    meta.mediaMeta,
    meta.editedAt,
  );
  if (inGroup && key.participant) {
    upsertGroupMember(db, {
      chatJid: jid,
      memberJid: key.participant,
      altJid: key.participantAlt || null,
      name: actorName,
      countMessage: true,
    }, now);
    if (meta.forwarded)
      recordGroupSignal(db, {
        chatJid: jid,
        msgId,
        actorJid: key.participant,
        actorName,
        kind: "forward",
      }, now);
  }
  return true;
}

/** A media description or transcript lands on the message it belongs to. */
export function setGroupMediaText(db, { chatJid, msgId, mediaText } = {}, now = Date.now()) {
  if (!db || !chatJid || !msgId) return false;
  try {
    const result = db
      .prepare("UPDATE chat_log SET media_text = ?, kind = CASE WHEN kind = 'text' THEN 'media' ELSE kind END WHERE jid = ? AND msg_id = ?")
      .run(String(mediaText || "").slice(0, 8000), String(chatJid), String(msgId));
    if (result.changes) {
      recordGroupSignal(db, {
        chatJid,
        msgId: String(msgId),
        kind: "system",
        detail: "media_described",
      }, now);
    }
    return result.changes > 0;
  } catch {
    return false;
  }
}
