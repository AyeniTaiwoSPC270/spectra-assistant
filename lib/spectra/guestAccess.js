/**
 * People she talks to who are not the owner.
 *
 * A group she has been enabled in is the only place a stranger reaches her, and
 * only by naming her. What she says to them is kept in its own store, keeps its
 * own thread per person, and never mixes with the owner's private conversation
 * or his memory. The one thing the owner keeps hold of is who she refuses.
 */

import { phonePart } from "./ownerIdentity.js";

/** The one flat line a refused person gets. Not polite, not an explanation. */
export const BLOCKED_REFUSAL = "Not answering you.";

/** A phone number, LID or JID all reduce to one WhatsApp address. */
export function guestJid(value) {
  if (typeof value !== "string" || !value) return null;
  const digits = phonePart(value);
  return digits && digits.length >= 7 ? `${digits}@s.whatsapp.net` : null;
}

/**
 * Who sent this message: the participant in a group, the chat itself in a private
 * message. WhatsApp sometimes only carries the phone form in the alt field.
 */
export function senderJidOf(message) {
  const key = message?.key;
  if (!key || key.fromMe === true) return null;
  const candidates = key.participant ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt];
  return candidates.map(guestJid).find(Boolean) || null;
}

function row(db, chatJid, jid) {
  const target = guestJid(jid);
  if (!db || !chatJid || !target) return null;
  try {
    return db.prepare("SELECT jid, chat_jid, label, status FROM guest_access WHERE chat_jid = ? AND jid = ?").get(
      chatJid,
      target,
    );
  } catch {
    return null;
  }
}

/**
 * What the owner decided about one person, wherever he said it.
 *
 * A call carries the caller and nothing else, and WhatsApp may key the chat by a LID
 * where the decision was recorded against the phone number — so a chat-scoped lookup
 * can miss somebody he has already allowed. Blocking anywhere still wins.
 */
export function guestStandingAnywhere(db, jid) {
  const target = guestJid(jid);
  if (!db || !target) return null;
  try {
    const rows = db.prepare("SELECT status FROM guest_access WHERE jid = ?").all(target);
    if (rows.some((entry) => entry.status === "blocked")) return "blocked";
    if (rows.some((entry) => entry.status === "allowed")) return "allowed";
    return rows.length ? "pending" : null;
  } catch {
    return null;
  }
}

/** No row means nobody has decided anything, which in a group means she answers. */
export function guestStatus(db, chatJid, jid) {
  return row(db, chatJid, jid)?.status ?? null;
}

export function isGuestBlocked(db, chatJid, jid) {
  return guestStatus(db, chatJid, jid) === "blocked";
}

/** The owner's decision about one person in one chat. Blocking here blocks only here. */
export function setGuestStatus(db, { chatJid, jid, status, label = null } = {}, now = Date.now()) {
  if (!chatJid) return { ok: false, code: "CHAT_REQUIRED" };
  if (!["allowed", "blocked", "pending"].includes(status)) return { ok: false, code: "INVALID_STATUS" };
  const target = guestJid(jid);
  if (!target) return { ok: false, code: "PERSON_REQUIRED" };
  const existing = row(db, chatJid, target);
  db.prepare(
    `INSERT INTO guest_access (jid, chat_jid, label, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(jid, chat_jid) DO UPDATE SET status = excluded.status,
       label = COALESCE(excluded.label, guest_access.label), updated_at = excluded.updated_at`,
  ).run(target, chatJid, label, status, now, now);
  return {
    ok: true,
    jid: target,
    chatJid,
    status,
    label: label || existing?.label || null,
    phone: phonePart(target),
    previous: existing?.status ?? null,
  };
}

/** Everyone he has decided about, blocked or allowed, with the group each decision applies to. */
export function listGuests(db, { chatJid = null, status = null } = {}) {
  if (!db) return [];
  const clauses = [];
  const values = [];
  if (chatJid) {
    clauses.push("guest_access.chat_jid = ?");
    values.push(chatJid);
  }
  if (status) {
    clauses.push("guest_access.status = ?");
    values.push(status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  try {
    const rows = db
      .prepare(
        `SELECT guest_access.jid, guest_access.chat_jid, guest_access.label, guest_access.status, chat_access.label AS chat_label
         FROM guest_access LEFT JOIN chat_access ON chat_access.jid = guest_access.chat_jid
         ${where} ORDER BY guest_access.updated_at DESC`,
      )
      .all(...values);
    return rows.map((entry) => ({ ...entry, phone: phonePart(entry.jid) }));
  } catch {
    return [];
  }
}

/** The chats where one person already has a decision. */
export function guestChatsFor(db, jid) {
  const target = guestJid(jid);
  if (!db || !target) return [];
  try {
    return db
      .prepare(
        `SELECT guest_access.chat_jid, guest_access.status, chat_access.label AS chat_label
         FROM guest_access LEFT JOIN chat_access ON chat_access.jid = guest_access.chat_jid
         WHERE guest_access.jid = ? ORDER BY guest_access.updated_at DESC`,
      )
      .all(target);
  } catch {
    return [];
  }
}

/**
 * What everybody but him has said to her lately, newest first: the message, who
 * said it, where, and how she stands with them. He owns the refusals, so he has to
 * be able to read the words that would earn one.
 */
export function recentGuestMessages(db, { chatJid = null, jid = null, limit = 20 } = {}) {
  if (!db) return [];
  const target = jid ? guestJid(jid) : null;
  const clauses = ["guest_log.role = 'guest'"];
  const values = [];
  if (chatJid) {
    clauses.push("guest_log.chat_jid = ?");
    values.push(chatJid);
  }
  if (target) {
    clauses.push("guest_log.jid = ?");
    values.push(target);
  }
  try {
    const rows = db
      .prepare(
        `SELECT guest_log.jid, guest_log.chat_jid, guest_log.text, guest_log.ts,
                guest_access.label AS decision_label, guest_access.status,
                chat_access.label AS chat_label,
                (SELECT sender_name FROM chat_log WHERE chat_log.jid = guest_log.chat_jid
                   AND chat_log.sender = guest_log.jid AND sender_name IS NOT NULL ORDER BY ts DESC LIMIT 1) AS chat_name,
                (SELECT name FROM guest_requests WHERE guest_requests.jid = guest_log.jid ORDER BY id DESC LIMIT 1) AS request_name
           FROM guest_log
           LEFT JOIN guest_access ON guest_access.jid = guest_log.jid AND guest_access.chat_jid = guest_log.chat_jid
           LEFT JOIN chat_access ON chat_access.jid = guest_log.chat_jid
          WHERE ${clauses.join(" AND ")}
          ORDER BY guest_log.ts DESC LIMIT ?`,
      )
      .all(...values, Math.max(1, Math.min(50, Number(limit) || 20)));
    return rows.map((entry) => ({ ...entry, phone: phonePart(entry.jid) }));
  } catch {
    return [];
  }
}

/** Her side of the exchange with one person, oldest first. */
export function rememberGuestTurn(db, { chatJid, jid, role, text, ts } = {}) {
  const target = guestJid(jid);
  const body = String(text || "").trim();
  if (!db || !chatJid || !target || !body || !["guest", "spectra"].includes(role)) return false;
  db.prepare("INSERT INTO guest_log (jid, chat_jid, role, text, ts) VALUES (?, ?, ?, ?, ?)").run(
    target,
    chatJid,
    role,
    body.slice(0, 8000),
    Number(ts) || Date.now(),
  );
  return true;
}

/**
 * Everything said either way with one person, across every chat, oldest first. This
 * is the answer to "what did you send him": her own words are in the same table as
 * his, so a send she made cannot go missing from her memory of it.
 */
export function threadWithPerson(db, { jid, limit = 20 } = {}) {
  const target = guestJid(jid);
  if (!db || !target) return [];
  return db
    .prepare("SELECT role, text, ts FROM guest_log WHERE jid = ? ORDER BY ts DESC, id DESC LIMIT ?")
    .all(target, Math.max(1, Math.min(50, Number(limit) || 20)))
    .reverse();
}

/** The last thing she sent this person, so a repeated call is not a second message. */
export function lastOutboundTurn(db, { jid } = {}) {
  const target = guestJid(jid);
  if (!db || !target) return null;
  const row = db
    .prepare(
      "SELECT text, ts FROM guest_log WHERE jid = ? AND role = 'spectra' ORDER BY ts DESC, id DESC LIMIT 1",
    )
    .get(target);
  return row || null;
}

export function guestThread(db, { chatJid, jid, limit = 8 } = {}) {
  const target = guestJid(jid);
  if (!db || !chatJid || !target) return [];
  return db
    .prepare("SELECT role, text FROM guest_log WHERE chat_jid = ? AND jid = ? ORDER BY ts DESC, id DESC LIMIT ?")
    .all(chatJid, target, limit)
    .reverse();
}

/**
 * The last messages in the chat, so she can follow what is actually being discussed.
 * A busy group can say more than twelve things between the moments she is named, and a
 * twelve-line memory was why she answered as though she had only seen the tag.
 */
export function recentChatThread(db, { chatJid, limit = 30 } = {}) {
  if (!db || !chatJid) return [];
  return db
    .prepare("SELECT sender_name, text, ts FROM chat_log WHERE jid = ? ORDER BY ts DESC, id DESC LIMIT ?")
    .all(chatJid, limit)
    .reverse()
    .map((entry) => ({
      name: entry.sender_name || null,
      text: String(entry.text || "").slice(0, 500),
      ts: Number(entry.ts) || null,
    }));
}

/**
 * A person the owner named, found in what the group has already said. Two different
 * people with the same first name are ambiguous on purpose: she asks rather than
 * refusing the wrong one.
 */
export function findGuestByName(db, { name, chatJid } = {}) {
  const needle = String(name || "")
    .trim()
    .toLowerCase();
  if (!db || !chatJid || !needle) return { ok: false, code: "NAME_REQUIRED" };
  let rows;
  try {
    rows = db
      .prepare(
        `SELECT sender, sender_name, MAX(ts) AS last_ts FROM chat_log
         WHERE jid = ? AND sender IS NOT NULL AND lower(sender_name) LIKE ?
         GROUP BY sender ORDER BY last_ts DESC LIMIT 5`,
      )
      .all(chatJid, `%${needle}%`);
  } catch {
    return { ok: false, code: "LOOKUP_FAILED" };
  }
  const matches = rows.map((entry) => ({ jid: guestJid(entry.sender), name: entry.sender_name || null })).filter((entry) => entry.jid);
  if (!matches.length) return { ok: false, code: "PERSON_UNKNOWN" };
  if (matches.length > 1) return { ok: false, code: "PERSON_AMBIGUOUS", matches };
  return { ok: true, jid: matches[0].jid, name: matches[0].name };
}

export function guestRequest(db, id) {
  if (!db) return null;
  return db.prepare("SELECT * FROM guest_requests WHERE id = ?").get(Number(id)) || null;
}

export function pendingGuestRequests(db) {
  if (!db) return [];
  return db
    .prepare("SELECT id, jid, chat_jid, name, text, draft, created_at FROM guest_requests WHERE status = 'pending' ORDER BY created_at")
    .all();
}

export function openGuestRequest(db, { jid, chatJid, name, text, draft }, now = Date.now()) {
  const target = guestJid(jid);
  if (!db || !target || !chatJid) return null;
  const existing = db
    .prepare("SELECT * FROM guest_requests WHERE jid = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1")
    .get(target);
  if (existing) return existing;
  const result = db
    .prepare(
      "INSERT INTO guest_requests (jid, chat_jid, name, text, draft, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)",
    )
    .run(target, chatJid, name || null, String(text || "").slice(0, 8000), String(draft || "").slice(0, 8000), now);
  return guestRequest(db, Number(result.lastInsertRowid));
}

/** Records the owner's decision; the answer itself is sent by the caller. */
export function decideGuestRequest(db, { id, status }, now = Date.now()) {
  if (!db) return { ok: false, code: "DB_REQUIRED" };
  if (!["allowed", "blocked"].includes(status)) return { ok: false, code: "INVALID_STATUS" };
  const pending = guestRequest(db, id);
  if (!pending) return { ok: false, code: "REQUEST_UNKNOWN" };
  if (pending.status !== "pending") return { ok: false, code: "REQUEST_DECIDED", status: pending.status };
  db.prepare("UPDATE guest_requests SET status = ?, decided_at = ? WHERE id = ?").run(status, now, pending.id);
  setGuestStatus(db, { chatJid: pending.chat_jid, jid: pending.jid, status, label: pending.name }, now);
  return { ok: true, id: pending.id, status, jid: pending.jid, chatJid: pending.chat_jid, draft: pending.draft };
}
