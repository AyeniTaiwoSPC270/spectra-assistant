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

/** The numbers allowed to command her, linked account included. */
export function ownerPhones(sock, env = process.env) {
  const phones = new Set();
  for (const raw of String(env.OWNER_WHATSAPP_NUMBERS || "").split(",")) {
    const phone = phonePart(raw.trim());
    if (phone) phones.add(phone);
  }
  for (const own of [sock?.user?.id, sock?.user?.lid]) {
    const phone = phonePart(own);
    if (phone) phones.add(phone);
  }
  return phones;
}

export function isGroupJid(jid) {
  return typeof jid === "string" && jid.endsWith("@g.us");
}

/**
 * The owner talking to himself: her own number's self-chat, which is how the linked
 * account is meant to be used. `remoteJidAlt` carries the phone form of a LID chat.
 */
export function isOwnerSelfChat(sock, message) {
  const key = message?.key;
  if (key?.fromMe !== true) return false;
  const remoteJid = key.remoteJid;
  if (typeof remoteJid !== "string" || isGroupJid(remoteJid) || remoteJid === "status@broadcast") return false;
  const phones = ownerPhones(sock);
  return [remoteJid, key.remoteJidAlt].some((jid) => {
    const phone = phonePart(jid);
    return Boolean(phone && phones.has(phone));
  });
}

/** The owner messaging from another one of his own numbers. */
export function isOwnerSender(sock, message, env = process.env) {
  const key = message?.key;
  if (!key || key.remoteJid === "status@broadcast") return false;
  // In a group only the participant names a sender; without one there is nobody to trust.
  if (isGroupJid(key.remoteJid) && !key.participant) return false;
  const phones = ownerPhones(sock, env);
  const sender = phonePart(key.participant || key.remoteJid);
  if (!sender || !phones.has(sender)) return false;
  // A private chat addressed to her own number is her self-chat, which has its own
  // lane. Without a participant naming someone else, that identity is not a sender.
  const own = new Set([phonePart(sock?.user?.id), phonePart(sock?.user?.lid)].filter(Boolean));
  if (!key.participant && own.has(phonePart(key.remoteJid))) return false;
  return true;
}

/**
 * Whether a group message is meant for her. She keeps quiet in groups unless named:
 * mentioned, replied to, or addressed by name, so she never talks over a conversation
 * she was not invited into.
 */
export function addressedToHer(sock, message, text = "") {
  const message_ = message?.message || {};
  const body = String(text || message_.conversation || message_.extendedTextMessage?.text || "");
  const context = message_.extendedTextMessage?.contextInfo || message_.imageMessage?.contextInfo || {};
  const own = ownerPhones(sock);
  for (const jid of context.mentionedJid || []) {
    const phone = phonePart(jid);
    if (phone && own.has(phone)) return true;
  }
  if (context.participant && phonePart(context.participant) && own.has(phonePart(context.participant))) return true;
  return /\b(spec(tra)?|specstar)\b/i.test(body);
}
