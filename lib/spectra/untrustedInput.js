function visibleText(content) {
  const body = content || {};
  const value =
    body.conversation ||
    body.extendedTextMessage?.text ||
    body.imageMessage?.caption ||
    body.videoMessage?.caption ||
    body.documentMessage?.caption;
  return typeof value === "string" ? value.trim().slice(0, 8000) : "";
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
  if (quoted) sources.push(`Quoted message:\n${quoted}`);
  const sourceBlock = `<untrusted>\n${sources.join("\n\n").slice(0, 8000)}\n</untrusted>`;
  const ownerRequest = forwarded ? "The owner forwarded the following content for discussion:" : input;
  return { text: `${ownerRequest}\n\n${sourceBlock}`.slice(0, 9000), untrusted: true, quoted: Boolean(quoted) };
}
