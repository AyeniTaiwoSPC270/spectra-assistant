/**
 * Who counts as the owner on WhatsApp.
 *
 * One account is linked to the bot, but the owner may talk to it from any phone he
 * owns, and once WhatsApp addresses chats by LID a JID is no longer a stable thing to
 * compare. Everything here therefore reduces a JID to digits first: "234...:3@lid"
 * and "234...@s.whatsapp.net" are the same person.
 *
 * The allowlist is `OWNER_WHATSAPP_NUMBERS`, comma-separated digits, optionally with
 * a leading plus. The linked account is always the owner of itself, so an empty list
 * still means "the self-chat works".
 */

export function phonePart(jid) {
  if (typeof jid !== "string" || !jid) return null;
  const digits = jid.split("@")[0].split(":")[0].replace(/[^0-9]/g, "");
  return digits || null;
}

/** The linked account's own numbers: the phone form and, once WhatsApp assigns one, the LID. */
export function selfPhones(sock) {
  const phones = new Set();
  for (const own of [sock?.user?.id, sock?.user?.lid]) {
    const phone = phonePart(own);
    if (phone) phones.add(phone);
  }
  return phones;
}

// His WhatsApp privacy ids (LIDs). In many groups a message names its sender only by LID,
// and the phone form beside it is not always supplied, so she took him for a member and
// refused his orders. A LID is learned the first time WhatsApp pairs it with his number,
// and kept, so the next message that arrives without the phone is still his.
const learnedLids = new Set();
let lidStore = null;

/** Where learned LIDs are kept across restarts: { load(): string[], save(list: string[]) }. */
export function configureOwnerLidStore(store) {
  lidStore = store || null;
  try {
    for (const lid of lidStore?.load?.() || []) {
      const digits = phonePart(String(lid));
      if (digits) learnedLids.add(digits);
    }
  } catch {
    // A store that cannot be read only means the ids are learned again.
  }
}

function learnOwnerLid(jid) {
  if (typeof jid !== "string" || !jid.endsWith("@lid")) return;
  const digits = phonePart(jid);
  if (!digits || learnedLids.has(digits)) return;
  learnedLids.add(digits);
  try {
    lidStore?.save?.([...learnedLids]);
  } catch {
    // Kept in memory for this run at least.
  }
}

export function knownOwnerLids() {
  return new Set(learnedLids);
}

/** Forget what was learned. For tests. */
export function resetOwnerLids() {
  learnedLids.clear();
  lidStore = null;
}

/** The numbers allowed to command her, linked account included. */
export function ownerPhones(sock, env = process.env) {
  const phones = selfPhones(sock);
  for (const raw of String(env.OWNER_WHATSAPP_NUMBERS || "").split(",")) {
    const phone = phonePart(raw.trim());
    if (phone) phones.add(phone);
  }
  for (const lid of learnedLids) phones.add(lid);
  return phones;
}

export function isGroupJid(jid) {
  return typeof jid === "string" && jid.endsWith("@g.us");
}

/**
 * The owner talking to himself: her own number's self-chat, which is how the linked
 * account is meant to be used. `remoteJidAlt` carries the phone form of a LID chat.
 *
 * Only her own account counts here. The allowlist is for phones that message her from
 * outside, so a chat with one of those numbers is not a self-chat just because it is on
 * the list — otherwise anything he sends from her phone to his other number would be
 * read as him talking to himself.
 */
export function isOwnerSelfChat(sock, message) {
  const key = message?.key;
  if (key?.fromMe !== true) return false;
  const remoteJid = key.remoteJid;
  if (typeof remoteJid !== "string" || isGroupJid(remoteJid) || remoteJid === "status@broadcast") return false;
  const phones = selfPhones(sock);
  return [remoteJid, key.remoteJidAlt].some((jid) => {
    const phone = phonePart(jid);
    return Boolean(phone && phones.has(phone));
  });
}

/**
 * The owner messaging from another one of his own numbers.
 *
 * WhatsApp may address a private chat by LID, in which case `remoteJid` holds the
 * privacy identifier and the phone number only appears in `remoteJidAlt`. Both forms
 * have to be tried: a LID is not a number anyone put on the allowlist.
 */
export function isOwnerSender(sock, message, env = process.env) {
  const key = message?.key;
  if (!key || key.remoteJid === "status@broadcast") return false;
  // Messages she sent, or that were typed on her own phone, are not an inbound owner turn.
  if (key.fromMe === true) return false;
  // In a group only the participant names a sender; without one there is nobody to trust.
  if (isGroupJid(key.remoteJid) && !key.participant) return false;
  // Baileys has named the phone form of a LID sender three different ways across
  // versions; whichever one carries it, it has to be tried.
  const candidates = key.participant
    ? [key.participant, key.participantAlt, key.participantPn]
    : [key.remoteJid, key.remoteJidAlt, key.remoteJidPn];
  // When a message carries both his phone and his LID, the LID is his from now on.
  const configured = new Set([...selfPhones(sock)]);
  for (const raw of String(env.OWNER_WHATSAPP_NUMBERS || "").split(",")) {
    const phone = phonePart(raw.trim());
    if (phone) configured.add(phone);
  }
  if (candidates.map(phonePart).some((phone) => phone && configured.has(phone))) candidates.forEach(learnOwnerLid);
  const phones = ownerPhones(sock, env);
  const sender = candidates.map(phonePart).find((phone) => phone && phones.has(phone));
  if (!sender) return false;
  // A private chat addressed to her own number is her self-chat, which has its own
  // lane. Without a participant naming someone else, that identity is not a sender.
  if (!key.participant && selfPhones(sock).has(phonePart(key.remoteJid))) return false;
  return true;
}

/**
 * The owner speaking inside a group. Same identity test as a DM, but the group itself
 * proves nothing: only the participant (or the phone form beside it) names him.
 */
export function isOwnerGroupMessage(sock, message, env = process.env) {
  if (!isGroupJid(message?.key?.remoteJid)) return false;
  return isOwnerSender(sock, message, env);
}

/**
 * A private WhatsApp chat the owner may command her from.
 *
 * The command path needs one test that covers every way he reaches her in a DM: his
 * own self-chat, his allowlisted phone, and a direct chat WhatsApp addresses by LID,
 * where the phone form lives only in `remoteJidAlt`. Comparing `remoteJid` with her own
 * numbers alone was not enough — none of those forms have to match it.
 */
export function isOwnerDirectChat(sock, message, env = process.env) {
  const jid = message?.key?.remoteJid;
  if (typeof jid !== "string" || !jid || isGroupJid(jid) || jid === "status@broadcast") return false;
  return isOwnerSelfChat(sock, message) || isOwnerSender(sock, message, env) || selfPhones(sock).has(phonePart(jid));
}

/**
 * Whether a group message is meant for her. She keeps quiet in groups unless named:
 * mentioned, replied to, or addressed by name, so she never talks over a conversation
 * she was not invited into.
 */
const ASKING_ABOUT_IT = /\?|\b(what|why|how|when|where|who|which|wetin|mean|means|meaning|explain)\b/i;

/**
 * His reply to somebody else's message, asking about it.
 *
 * She stays quiet in a group unless she is named, and a reply to one of her own
 * messages already counts as naming her. But "what did it say" over a message he
 * tagged was aimed at her too, and dropping it left her telling him he tagged
 * nothing — the message was never delivered to her in the first place.
 */
export function asksAboutTaggedMessage(message, text = "") {
  const body = String(text || "").trim();
  if (!body) return false;
  const message_ = message?.message || {};
  const context =
    message_.extendedTextMessage?.contextInfo ||
    message_.imageMessage?.contextInfo ||
    message_.videoMessage?.contextInfo ||
    message_.documentMessage?.contextInfo ||
    message_.audioMessage?.contextInfo ||
    null;
  if (!context || (!context.quotedMessage && !context.stanzaId)) return false;
  return ASKING_ABOUT_IT.test(body);
}

// Her name, as a call and not as a topic. "Spectra, leave" and "ok spectra do this" call
// her; "no argue with Spectra", "another L for spectra bot" and "Spectra is dumb" talk
// about her, and answering them put her in arguments nobody had asked her into. The
// owner's handle (Specstar) and the bare "spec" are not her name.
const NAME = /\bspectra\b/gi;
const NAME_AT_START = /^\W*(?:(?:hey|hi|yo|ok(?:ay)?|oya|abeg|please|pls|so|well|then|now)[\s,]+)*@?spectra\b/i;
const TOPIC_BEFORE =
  /\b(with|for|about|of|to|from|against|than|like|that|the|ur|your|you're|his|her|their|this|dis|at|vs|and|or|if|on|by|without|call|called|calling|named|name|is)\s+@?$/i;
const TOPIC_AFTER = /^\s*(?:bot\b|is\b|was\b|has\b|had\b|na\b|dey\b|wey\b|'s|’s)/i;

function namesHer(body) {
  const start = NAME_AT_START.exec(body);
  if (start && !TOPIC_AFTER.test(body.slice(start[0].length))) return true;
  for (const match of body.matchAll(NAME)) {
    const before = body.slice(0, match.index);
    const after = body.slice(match.index + match[0].length);
    if (TOPIC_BEFORE.test(before) || TOPIC_AFTER.test(after)) continue;
    return true;
  }
  return false;
}

function contextOf(message_) {
  return (
    message_.extendedTextMessage?.contextInfo ||
    message_.imageMessage?.contextInfo ||
    message_.videoMessage?.contextInfo ||
    message_.documentMessage?.contextInfo ||
    message_.audioMessage?.contextInfo ||
    {}
  );
}

/** Who a group message is aimed at: her by tag, by name, by reply, or somebody else. */
function addressing(sock, message, text) {
  const message_ = message?.message || {};
  const body = String(text || message_.conversation || message_.extendedTextMessage?.text || "");
  const context = contextOf(message_);
  // Only her own account. His numbers being on the allowlist made every reply to one of
  // his messages in a group read as a reply to her, so she answered strangers who were
  // talking to him — the group equivalent of picking up a phone that was not ringing.
  const own = selfPhones(sock);
  const tags = (context.mentionedJid || []).map((jid) => phonePart(jid)).filter(Boolean);
  const tagged = tags.some((phone) => own.has(phone));
  const othersTagged = tags.some((phone) => !own.has(phone));
  const replied = Boolean(context.participant && phonePart(context.participant) && own.has(phonePart(context.participant)));
  return { tagged, othersTagged, replied, named: namesHer(body) };
}

export function addressedToHer(sock, message, text = "") {
  const { tagged, othersTagged, replied, named } = addressing(sock, message, text);
  if (tagged || named) return true;
  // A reply to her that tags somebody else is that somebody's business, not hers.
  return replied && !othersTagged;
}

/**
 * The strong form: they typed her name or tagged her, rather than only replying to a
 * message of hers. In a group this is the difference between being invited in and
 * carrying on a conversation she was never part of.
 */
export function namedOrMentioned(sock, message, text = "") {
  const { tagged, named } = addressing(sock, message, text);
  return tagged || named;
}
