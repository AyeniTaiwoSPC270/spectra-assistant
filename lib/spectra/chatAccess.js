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

export function recordAllowedChatMessage(db, message, now = Date.now()) {
  const key = message?.key;
  const jid = key?.remoteJid;
  if (!jid || key.fromMe === true || jid === "status@broadcast" || message.message?.protocolMessage) return false;
  const permission = db.prepare("SELECT can_read FROM chat_access WHERE jid = ?").get(jid);
  if (!permission?.can_read) return false;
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
