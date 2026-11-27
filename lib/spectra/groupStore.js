import { phonePart, isGroupJid } from "./ownerIdentity.js";

/** WhatsApp wraps media, disappearing messages, edits and captions in layers. */
export function bodyOf(message) {
  let body = message?.message;
  for (let depth = 0; depth < 4 && body; depth += 1) {
    const inner =
      body.ephemeralMessage?.message ||
      body.viewOnceMessage?.message ||
      body.viewOnceMessageV2?.message ||
      body.documentWithCaptionMessage?.message ||
      body.editedMessage?.message;
    if (!inner) break;
    body = inner;
  }
  return body;
}

export function visibleText(body) {
  const content = body || {};
  const text =
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption;
  if (typeof text === "string" && text.trim()) return text.trim().slice(0, 8000);
  if (content.imageMessage) return "[image]";
  if (content.audioMessage) return content.audioMessage.ptt ? "[voice note]" : "[audio]";
  if (content.videoMessage) return "[video]";
  if (content.documentMessage) return "[document]";
  if (content.stickerMessage) return "[sticker]";
  return "";
}

export function kindOf(body) {
  if (body?.imageMessage) return "image";
  if (body?.audioMessage) return body.audioMessage.ptt ? "voice" : "audio";
  if (body?.videoMessage) return "video";
  if (body?.stickerMessage) return "sticker";
  if (body?.documentMessage) return "document";
  return "text";
}

function contextOf(body) {
  return (
    body?.extendedTextMessage?.contextInfo ||
    body?.imageMessage?.contextInfo ||
    body?.videoMessage?.contextInfo ||
    body?.documentMessage?.contextInfo ||
    body?.audioMessage?.contextInfo ||
    body?.stickerMessage?.contextInfo ||
    null
  );
}

function quotedTextOf(quoted) {
  if (!quoted) return null;
  const body = quoted;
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
  return null;
}

/** Everything in the stanza that is not the words, kept as metadata. */
export function messageMeta(message) {
  const body = bodyOf(message) || {};
  const context = contextOf(body);
  const quoted = context?.quotedMessage || null;
  const media = body.imageMessage || body.videoMessage || body.audioMessage || body.documentMessage || body.stickerMessage;
  const kind = kindOf(body);
  return {
    text: visibleText(body),
    kind,
    quotedMsgId: context?.stanzaId ? String(context.stanzaId).slice(0, 256) : null,
    quotedAuthorJid: context?.participant ? String(context.participant).slice(0, 200) : null,
    quotedText: quotedTextOf(quoted),
    mentions: Array.isArray(context?.mentionedJid) && context.mentionedJid.length
      ? JSON.stringify(context.mentionedJid.slice(0, 50).map((jid) => String(jid).slice(0, 200)))
      : null,
    forwarded: Boolean(context?.isForwarded || Number(context?.forwardingScore) > 0),
    editedAt: message?.message?.editedMessage ? Number(message?.message?.editedMessage?.messageTimestamp || 0) * 1000 || null : null,
    mediaText: null,
    mediaMeta: media
      ? JSON.stringify({
          mimetype: media.mimetype || null,
          seconds: Number(media.seconds) || null,
          fileLength: Number(media.fileLength) || null,
          fileName: typeof media.fileName === "string" ? media.fileName.slice(0, 200) : null,
          ptt: typeof media.ptt === "boolean" ? media.ptt : null,
        })
      : null,
  };
}

function mergeNames(existing, name) {
  let names;
  try {
    names = JSON.parse(existing?.names || "[]");
  } catch {
    names = [];
  }
  if (typeof name === "string" && name.trim() && !names.includes(name.trim())) names.push(name.trim().slice(0, 200));
  return JSON.stringify(names.slice(-12));
}

/** Add or refresh one group member without ever treating a LID's digits as a phone. */
export function upsertGroupMember(
  db,
  { chatJid, memberJid, altJid = null, name = null, role = null, countMessage = false } = {},
  now = Date.now(),
) {
  if (!db || !isGroupJid(chatJid) || typeof memberJid !== "string" || !memberJid) return false;
  const phoneJid = (() => {
    for (const candidate of [altJid, memberJid]) {
      if (typeof candidate !== "string" || candidate.endsWith("@lid")) continue;
      const digits = phonePart(candidate);
      if (digits) return `${digits}@s.whatsapp.net`;
    }
    return null;
  })();
  try {
    const existing = db
      .prepare("SELECT * FROM group_members WHERE chat_jid = ? AND member_jid = ?")
      .get(chatJid, memberJid);
    db.prepare(
      `INSERT INTO group_members(chat_jid, member_jid, member_alt_jid, phone_jid, display_name, names,
         first_seen, last_seen, message_count, last_spoke_at, role)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(chat_jid, member_jid) DO UPDATE SET
         member_alt_jid = COALESCE(excluded.member_alt_jid, group_members.member_alt_jid),
         phone_jid = COALESCE(excluded.phone_jid, group_members.phone_jid),
         display_name = COALESCE(excluded.display_name, group_members.display_name),
         names = excluded.names,
         last_seen = excluded.last_seen,
         message_count = group_members.message_count + ?,
         last_spoke_at = excluded.last_spoke_at,
         role = CASE WHEN group_members.role = 'left' AND excluded.role <> 'left'
           THEN excluded.role ELSE COALESCE(excluded.role, group_members.role) END`,
    ).run(
      chatJid,
      memberJid,
      altJid,
      phoneJid,
      typeof name === "string" ? name.trim().slice(0, 200) || null : null,
      mergeNames(existing, name),
      Number(now),
      Number(now),
      countMessage ? 1 : 0,
      countMessage ? Number(now) : null,
      role || (existing?.role === "left" ? "member" : existing?.role || "member"),
      countMessage ? 1 : 0,
    );
    return true;
  } catch {
    return false;
  }
}

/** Replace the roster from WhatsApp metadata, marking only absent people as left. */
export function syncGroupRoster(db, chatJid, metadata, now = Date.now()) {
  if (!db || !isGroupJid(chatJid) || !Array.isArray(metadata?.participants)) return 0;
  let changed = 0;
  const seen = new Set();
  try {
    const write = db.transaction(() => {
      for (const participant of metadata.participants) {
        const id = typeof participant?.id === "string" ? participant.id : null;
        if (!id) continue;
        seen.add(id);
        const alt = typeof participant.phoneNumber === "string" ? participant.phoneNumber : typeof participant.lid === "string" ? participant.lid : null;
        const name = participant.name || participant.notify || participant.verifiedName || null;
        if (upsertGroupMember(db, {
          chatJid,
          memberJid: id,
          altJid: alt,
          name,
          role: participant.admin ? "admin" : "member",
        }, now)) changed += 1;
      }
      if (seen.size) {
        for (const row of db.prepare("SELECT member_jid FROM group_members WHERE chat_jid = ? AND role <> 'left'").all(chatJid)) {
          if (!seen.has(row.member_jid))
            db.prepare("UPDATE group_members SET role = 'left', last_seen = ? WHERE chat_jid = ? AND member_jid = ?").run(
              Number(now),
              chatJid,
              row.member_jid,
            );
        }
      }
    });
    write();
    return changed;
  } catch {
    return 0;
  }
}

export function recordGroupSignal(
  db,
  { chatJid, msgId = null, actorJid = null, actorName = null, kind, emoji = null, targetMsgId = null, detail = null } = {},
  now = Date.now(),
) {
  if (!db || !isGroupJid(chatJid) || !["reaction", "edit", "delete", "system", "forward"].includes(kind)) return false;
  try {
    db.prepare(
      `INSERT INTO group_signals(chat_jid, msg_id, actor_jid, actor_name, kind, emoji, target_msg_id, detail, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      chatJid,
      msgId,
      actorJid,
      actorName,
      kind,
      emoji ? String(emoji).slice(0, 16) : null,
      targetMsgId,
      detail ? String(detail).slice(0, 1000) : null,
      Number(now),
    );
    return true;
  } catch {
    return false;
  }
}

/** A deleted message stays in the log as a tombstone, never as a live line. */
export function markGroupMessageDeleted(db, chatJid, msgId, now = Date.now()) {
  if (!db || !isGroupJid(chatJid) || !msgId) return false;
  try {
    const result = db
      .prepare("UPDATE chat_log SET deleted_at = ?, text = '[deleted message]' WHERE jid = ? AND msg_id = ? AND deleted_at IS NULL")
      .run(Number(now), chatJid, String(msgId));
    return result.changes > 0;
  } catch {
    return false;
  }
}

export function optoutFor(db, chatJid, memberJid) {
  if (!db || !isGroupJid(chatJid) || !memberJid) return null;
  try {
    return (
      db
        .prepare("SELECT * FROM group_optouts WHERE chat_jid = ? AND member_jid = ?")
        .get(chatJid, String(memberJid)) || null
    );
  } catch {
    return null;
  }
}

export function setGroupOptout(db, { chatJid, memberJid, stopReplies = false, noMemory = false } = {}, now = Date.now()) {
  if (!db || !isGroupJid(chatJid) || !memberJid) return false;
  try {
    db.prepare(
      `INSERT INTO group_optouts(chat_jid, member_jid, stop_replies, no_memory, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(chat_jid, member_jid) DO UPDATE SET
         stop_replies = excluded.stop_replies, no_memory = excluded.no_memory, updated_at = excluded.updated_at`,
    ).run(chatJid, String(memberJid), stopReplies ? 1 : 0, noMemory ? 1 : 0, Number(now), Number(now));
    return true;
  } catch {
    return false;
  }
}

export function forgetGroupMember(db, { chatJid, memberJid } = {}) {
  if (!db || !isGroupJid(chatJid) || !memberJid) return { facts: 0, turns: 0 };
  try {
    const facts = db.prepare("DELETE FROM people_facts WHERE chat_jid = ? AND jid = ?").run(chatJid, String(memberJid)).changes;
    const turns = db.prepare("DELETE FROM guest_log WHERE chat_jid = ? AND jid = ?").run(chatJid, String(memberJid)).changes;
    return { facts, turns };
  } catch {
    return { facts: 0, turns: 0 };
  }
}

export function recordGroupOutbound(
  db,
  { chatJid, memberJid = null, msgId = null, kind = "reply", modelBacked = false } = {},
  now = Date.now(),
) {
  if (!db || !isGroupJid(chatJid) || !["reply", "reaction", "unsolicited_reply", "cooldown"].includes(kind)) return false;
  try {
    db.prepare(
      "INSERT INTO group_outbound(chat_jid, member_jid, msg_id, kind, model_backed, ts) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(chatJid, memberJid ? String(memberJid) : null, msgId ? String(msgId).slice(0, 256) : null, kind, modelBacked ? 1 : 0, Number(now));
    return true;
  } catch {
    return false;
  }
}

export function countGroupOutbound(db, { chatJid, memberJid = null, kinds = null, since = 0 } = {}) {
  if (!db || !isGroupJid(chatJid)) return 0;
  const clauses = ["chat_jid = ?", "ts >= ?"];
  const values = [chatJid, Number(since) || 0];
  if (memberJid) {
    clauses.push("member_jid = ?");
    values.push(String(memberJid));
  }
  if (Array.isArray(kinds) && kinds.length) {
    clauses.push(`kind IN (${kinds.map(() => "?").join(",")})`);
    values.push(...kinds);
  }
  try {
    return Number(db.prepare(`SELECT COUNT(*) AS n FROM group_outbound WHERE ${clauses.join(" AND ")}`).get(...values)?.n) || 0;
  } catch {
    return 0;
  }
}

export function groupMemberFor(db, chatJid, jid) {
  if (!db || !isGroupJid(chatJid) || !jid) return null;
  try {
    return (
      db
        .prepare(
          `SELECT * FROM group_members WHERE chat_jid = ?
             AND (member_jid = ? OR member_alt_jid = ? OR phone_jid = ?) LIMIT 1`,
        )
        .get(chatJid, String(jid), String(jid), `${phonePart(jid) || ""}@s.whatsapp.net`) || null
    );
  } catch {
    return null;
  }
}

export function groupRoster(db, { chatJid, limit = 50 } = {}) {
  if (!db || !isGroupJid(chatJid)) return [];
  try {
    return db
      .prepare(
        `SELECT member_jid, phone_jid, display_name, role, last_seen
           FROM group_members WHERE chat_jid = ? AND role <> 'left'
           ORDER BY role = 'admin' DESC, display_name COLLATE NOCASE, member_jid LIMIT ?`,
      )
      .all(chatJid, Math.max(1, Math.min(200, Number(limit) || 50)));
  } catch {
    return [];
  }
}

/** The names she can use naturally; phone numbers stay out of a spoken roster. */
export function groupRosterNames(db, chatJid) {
  return groupRoster(db, { chatJid, limit: 80 })
    .map((row) => row.display_name)
    .filter(Boolean)
    .filter((name, index, all) => all.indexOf(name) === index);
}
