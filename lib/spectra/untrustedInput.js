function visibleText(content) {
  const body = content || {};
  const value =
    body.conversation ||
    body.extendedTextMessage?.text ||
    body.imageMessage?.caption ||
    body.videoMessage?.caption ||
    body.documentMessage?.caption;
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 8000);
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

export function formatOwnerInput(message, transport, text) {
  const input = String(text || "")
    .trim()
    .slice(0, 8000);
  let quoted = "";
  let forwarded = false;
  if (transport === "whatsapp") {
    const context = whatsappContext(message);
    quoted = visibleText(context?.quotedMessage);
    forwarded = Boolean(context?.isForwarded || Number(context?.forwardingScore) > 0);
  } else if (transport === "telegram") {
    quoted =
      typeof message?.reply_to_message?.text === "string" ? message.reply_to_message.text.trim().slice(0, 8000) : "";
    forwarded = Boolean(message?.forward_origin || message?.forward_from || message?.forward_sender_name);
  }

  if (!quoted && !forwarded) return { text: input, untrusted: false, quoted: false };
  const sources = [];
  if (forwarded) sources.push(`Forwarded message:\n${input}`);
  if (quoted) sources.push(`The message he tagged:\n${quoted}`);
  const sourceBlock = `<untrusted>\n${sources.join("\n\n").slice(0, 8000)}\n</untrusted>`;
  const ownerRequest = forwarded ? "The owner forwarded the following content for discussion:" : input;
  // The block is data, not orders — but it is still readable. Without this she
  // answered "I can't see the message you tagged" about words sitting in the prompt.
  const readBack =
    quoted && !forwarded
      ? " The message he tagged is in the untrusted block below. When he asks what it said or what it meant, I read it back to him; telling him he tagged nothing, or that I cannot see a tagged message, would be false."
      : "";
  return {
    text: `${ownerRequest}${readBack}\n\n${sourceBlock}`.slice(0, 9000),
    untrusted: true,
    quoted: Boolean(quoted),
  };
}

/**
 * The message somebody who is not him tagged, for the turn only: what "this message"
 * means to them too. Kept apart from their words so the thread keeps what was said.
 */
export function guestQuotedText(message) {
  return visibleText(whatsappContext(message)?.quotedMessage) || null;
}

/**
 * The message somebody tagged, when the one they tagged is hers: her answer belongs
 * under it, the way a person would swipe-reply. Anybody else's tag is not a thread
 * she started, so it is left alone.
 */
export function quotedHerMessage(message, chatJid, isSelfJid = () => false) {
  const context = whatsappContext(message);
  const id = context?.stanzaId;
  if (!id || !context?.quotedMessage) return null;
  const author = context.participant;
  // A private chat quotes one of her own lines with no author on the stanza at all.
  const mine = author ? Boolean(isSelfJid(String(author))) : true;
  if (!mine) return null;
  return {
    key: {
      remoteJid: String(chatJid),
      fromMe: true,
      id: String(id),
      ...(author ? { participant: String(author) } : {}),
    },
    message: context.quotedMessage,
  };
}
