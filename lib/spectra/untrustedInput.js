function visibleText(content) {
  const body = content || {};
  const value =
    body.conversation ||
    body.extendedTextMessage?.text ||
    body.imageMessage?.caption ||
    body.videoMessage?.caption ||
    body.documentMessage?.caption;
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 20_000);
  // A tagged picture or voice note is still a tagged message. Returning nothing here
  // made "what is this" arrive with no message under it at all.
  if (body.imageMessage) return "[image]";
  if (body.audioMessage) return body.audioMessage.ptt ? "[voice note]" : "[audio]";
  if (body.videoMessage) return "[video]";
  if (body.documentMessage) return "[document]";
  if (body.stickerMessage) return "[sticker]";
  return "";
}

function whatsappContext(message) {
  const body = message?.message || {};
  return (
    body.extendedTextMessage?.contextInfo ||
    body.imageMessage?.contextInfo ||
    body.videoMessage?.contextInfo ||
    body.documentMessage?.contextInfo ||
    body.audioMessage?.contextInfo ||
    null
  );
}

export function formatOwnerInput(message, transport, text, { isSelfJid = () => false, sentIn = null } = {}) {
  // Long code and long messages are the point of some of his requests. Eight thousand
  // characters cut a page of HTML off before she ever saw the half that mattered.
  const input = String(text || "")
    .trim()
    .slice(0, 20_000);
  let quoted = "";
  let forwarded = false;
  if (transport === "whatsapp") {
    const context = whatsappContext(message);
    quoted = visibleText(context?.quotedMessage);
    forwarded = Boolean(context?.isForwarded || Number(context?.forwardingScore) > 0);
  } else if (transport === "telegram") {
    quoted =
      typeof message?.reply_to_message?.text === "string" ? message.reply_to_message.text.trim().slice(0, 20_000) : "";
    forwarded = Boolean(message?.forward_origin || message?.forward_from || message?.forward_sender_name);
  }

  if (!quoted && !forwarded) return { text: input, untrusted: false, quoted: false };
  // Whose line it was is part of the message. Without it she read her own words back
  // as somebody else's and told him she never said them.
  const mine = quoted && quotedIsMine(message, isSelfJid);
  // Swiping "yes" on her own question is how he answers her. Her words are already in the
  // thread as hers, so they are shown as hers, not fenced off as outside text: fencing them
  // turned his yes into "blocked by outside content" and switched off the yes/go-ahead
  // handling that runs before the model.
  if (mine && !forwarded)
    return {
      text: `${input}\n\n[The message he tagged, which I sent${sentIn ? ` in ${sentIn}` : ""}:\n${quoted.slice(0, 4_000)}]`.slice(0, 42_000),
      untrusted: false,
      quoted: true,
      quotedMine: true,
    };
  const sources = [];
  if (forwarded) sources.push(`Forwarded message:\n${input}`);
  // Where she said it, when her own record of the allowed groups can tell her. The
  // owner thread holds none of her group words, so "not in this thread" was her proof
  // that she never said a line she had in fact sent.
  if (quoted)
    sources.push(
      `${mine ? `The message he tagged, which I sent${sentIn ? ` in ${sentIn}` : ""}:` : "The message he tagged:"}\n${quoted}`,
    );
  const sourceBlock = `<untrusted>\n${sources.join("\n\n").slice(0, 20_000)}\n</untrusted>`;
  const ownerRequest = forwarded ? "The owner forwarded the following content for discussion:" : input;
  // His words and the block, nothing else. My instructions used to be glued on here,
  // so his request arrived with my own rules reading as something he said — and a model
  // that took them for his opinion argued back at him instead of reading the block.
  return {
    text: `${ownerRequest}\n\n${sourceBlock}`.slice(0, 42_000),
    untrusted: true,
    quoted: Boolean(quoted),
    quotedMine: Boolean(mine),
  };
}

/**
 * The message somebody who is not him tagged, for the turn only: what "this message"
 * means to them too. Kept apart from their words so the thread keeps what was said.
 */
export function guestQuotedText(message) {
  return visibleText(whatsappContext(message)?.quotedMessage) || null;
}

/** Whether the message he tagged is a voice note, whose words have to be fetched. */
export function taggedVoiceNote(message) {
  return Boolean(whatsappContext(message)?.quotedMessage?.audioMessage);
}

/** Whether the message somebody tagged was one of hers. */
export function quotedIsMine(message, isSelfJid = () => false) {
  const author = whatsappContext(message)?.participant;
  return Boolean(author) && Boolean(isSelfJid(String(author)));
}

/**
 * The stanza of theirs that tagged her, so her answer threads under what they sent.
 * Quoting her own line instead — the one they pointed at — made WhatsApp show her
 * answering herself. A tag on anybody else's message is not aimed at her at all, so
 * it is left alone.
 */
export function taggingMessage(message, isSelfJid = () => false) {
  const context = whatsappContext(message);
  if (!context?.stanzaId || !context?.quotedMessage) return null;
  const author = context.participant;
  // A private chat quotes one of her own lines with no author on the stanza at all.
  const mine = author ? Boolean(isSelfJid(String(author))) : true;
  if (!mine || !message?.key?.id) return null;
  // Their own key, unchanged: rebuilding it lost the LID form of the chat and the
  // quote landed under the wrong message.
  return { key: message.key, message: message.message };
}
