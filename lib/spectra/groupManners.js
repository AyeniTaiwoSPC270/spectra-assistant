/**
 * Group manners.
 *
 * Answering when somebody tags her is the point of being in a group. Answering every
 * follow-up after that is not: a guest replying to one of her lines kept summoning her,
 * so a two-person exchange turned into her talking to herself in a room full of people.
 * The rule is dull on purpose — she may keep the thread going a few replies deep, and
 * after that the group gets her attention again only when somebody says her name.
 */

export const GROUP_REPLY_LIMIT = 3;
export const GROUP_REPLY_WINDOW_MS = 15 * 60_000;

/**
 * `called` is the strong form: her name in the text or a tag. That always wins, because
 * somebody asking for her by name is not a conversation she wandered into.
 */
export function groupQuietReason({ ownReplies = 0, called = false, limit = GROUP_REPLY_LIMIT } = {}) {
  if (called) return null;
  if (ownReplies >= limit) return "already_speaking";
  return null;
}

/**
 * A member asking her to leave them alone. It has to be explicit enough that "stop"
 * in the middle of a sentence is not read as an opt-out, and "forget me" also means
 * no new facts about that person.
 */
export function groupOptoutIntent(text) {
  const value = String(text || "").trim().toLowerCase();
  if (!value) return null;
  const forget = /^(please\s+)?(forget me|forget about me|forget everything about me|don't remember me|do not remember me)\b/.test(value);
  const stop = /^(please\s+)?(stop|leave me alone|don'?t (reply|answer|talk to me)|do not (reply|answer|talk to me)|stop (replying|answering|talking to me)|no more replies)\b/.test(value);
  if (!forget && !stop) return null;
  return { stopReplies: true, noMemory: forget };
}

/** How many times she has answered in this group inside the window. */
export function countOwnGroupReplies(db, chatJid, { now = Date.now(), windowMs = GROUP_REPLY_WINDOW_MS } = {}) {
  try {
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM guest_log WHERE chat_jid = ? AND role = 'spectra' AND ts >= ?")
      .get(String(chatJid), Number(now) - windowMs);
    return Number(row?.n) || 0;
  } catch {
    // A counting failure must not become a silence she cannot explain.
    return 0;
  }
}
