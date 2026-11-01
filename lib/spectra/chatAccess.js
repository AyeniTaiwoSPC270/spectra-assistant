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

export function recordAllowedChatMessage(db, message, now = Date.now()) {
  const key = message?.key;
  const jid = key?.remoteJid;
  if (!jid || key.fromMe === true || jid === "status@broadcast" || message.message?.protocolMessage) return false;
  const permission = db.prepare("SELECT can_read FROM chat_access WHERE jid = ?").get(jid);
  if (!permission?.can_read) return false;
  const text = visibleText(message);
  if (!text) return false;
  db.prepare("INSERT INTO chat_log(jid, sender, sender_name, text, ts, msg_id) VALUES (?, ?, ?, ?, ?, ?)").run(
    jid,
    key.participant || null,
    typeof message.pushName === "string" ? message.pushName.slice(0, 200) : null,
    text,
    Number(now),
    typeof key.id === "string" ? key.id.slice(0, 256) : null,
  );
  return true;
}
