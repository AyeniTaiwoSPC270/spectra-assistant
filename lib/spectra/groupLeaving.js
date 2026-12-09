import { phonePart, selfPhones } from "./ownerIdentity.js";

/**
 * Leaving a group, being removed from one, and being told to be quiet in one.
 *
 * She used to answer "leave this group" six times with "I don't have a leave button",
 * and a group she had been removed from stayed switched on forever. Leaving is his word
 * alone; nobody else's words reach this code.
 */

const LEAVE_VERB = "(?:leave|exit|quit|comot|commot|get out|go out|move out)";
const GROUP_WORD = /\b(group|groups|gc|chat|here|this place)\b/;
const NEGATED = /\b(don'?t|do not|dont|never|not|no)\b[^.\n]{0,15}\b(leave|exit|quit|comot|commot)\b/;
const FILLER = "(?:(?:ok(?:ay)?|oya|abeg|please|pls|now|so|just|spectra|baba|bot|u|you)[\\s,]+)*";
const IMPERATIVE = new RegExp(`^\\W*${FILLER}${LEAVE_VERB}\\b`);
const SECOND_PERSON = new RegExp(`\\b(spectra|baba|bot|u|you)\\b[^.\\n]{0,40}\\b${LEAVE_VERB}\\b`);
const BARE = new RegExp(`^\\W*${FILLER}${LEAVE_VERB}\\s*(?:now|na|abeg|joor|please|pls)?\\W*$`);

function plain(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** True when he is telling her, not somebody else, to leave the group he is in. */
export function leaveGroupIntent(text) {
  const said = plain(text);
  if (!said || NEGATED.test(said)) return false;
  if (/\bleave me\b|\bmean(s|ing)?\b/.test(said)) return false;
  if (BARE.test(said)) return true;
  if (!GROUP_WORD.test(said)) return false;
  return IMPERATIVE.test(said) || SECOND_PERSON.test(said);
}

/** True when he is telling her to stop talking in the group he is in. */
export function quietGroupIntent(text) {
  const said = plain(text);
  if (!said) return false;
  if (/\b(stay|keep|be)\s+(quiet|silent)\b/.test(said)) return true;
  if (/^\W*silence\b/.test(said)) return true;
  return /\b(don'?t|do not|dont|stop|never)\b[^.\n]{0,20}\b(say|talk|speak|reply|respond|answer|type|chat)\b[^.\n]{0,30}\b(group|here|again|anything)\b/.test(
    said,
  );
}

function audit(db, event, detail, now) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(
      now,
      event,
      JSON.stringify(detail),
    );
  } catch {
    // The record is best-effort; the switch itself already happened.
  }
}

/**
 * Switch a group off because she is no longer in it. Returns the group when something
 * changed and null when it was already off, so the owner is told exactly once.
 */
export function markGroupLeft(db, chatJid, { reason = "left", now = Date.now() } = {}) {
  const row = db.prepare("SELECT label, can_read, can_send FROM chat_access WHERE jid = ?").get(chatJid);
  if (!row || (!row.can_read && !row.can_send)) return null;
  db.prepare("UPDATE chat_access SET can_read = 0, can_send = 0, updated_at = ? WHERE jid = ?").run(now, chatJid);
  db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(`group_left:${chatJid}`, String(now));
  audit(db, "group_left", { jid: chatJid, reason }, now);
  return { jid: chatJid, label: row.label || null };
}

/** Forget that she left, once he switches the group back on. */
export function clearGroupLeft(db, chatJid) {
  db.prepare("DELETE FROM state WHERE key = ?").run(`group_left:${chatJid}`);
}

/**
 * Compare the groups she has switched on with the groups WhatsApp says she is in. An
 * unreadable or empty list proves nothing, so it never marks a group as left.
 */
export function reconcileLeftGroups(db, participating, { now = Date.now() } = {}) {
  if (!Array.isArray(participating) || participating.length === 0) return [];
  const here = new Set(participating);
  const rows = db.prepare("SELECT jid FROM chat_access WHERE jid LIKE '%@g.us' AND (can_read = 1 OR can_send = 1)").all();
  const gone = [];
  for (const { jid } of rows) {
    if (here.has(jid)) continue;
    const left = markGroupLeft(db, jid, { reason: "not_in_group_list", now });
    if (left) gone.push(left);
  }
  return gone;
}

/** A participants update that removes her own account. */
export function selfRemovedFrom(sock, update) {
  if (update?.action !== "remove") return false;
  const own = selfPhones(sock);
  return (Array.isArray(update.participants) ? update.participants : []).some((entry) => {
    const jid = typeof entry === "string" ? entry : entry?.id || entry?.phoneNumber || entry?.lid || "";
    const phone = phonePart(String(jid));
    return Boolean(phone && own.has(phone));
  });
}
