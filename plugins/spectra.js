import normaliseJidToPN from "../lib/normaliseJidToPN.js";
import { runSpectraDirectCommand, sendWhatsAppText } from "../lib/spectra/index.js";

function phonePart(jid) {
  return typeof jid === "string" ? jid.split(":")[0].split("@")[0] : null;
}

export async function isOwnerSelfChat(sock, mellow) {
  if (mellow.fromMe !== true || mellow.chatIDisGroup || !mellow.chatID || !sock.user?.id) return false;
  if (mellow.chatID === mellow.botID) return true;

  try {
    const ownerPhone = phonePart(sock.user.id);
    const chatPhone = await normaliseJidToPN(sock, mellow.chatID);
    return Boolean(ownerPhone && chatPhone && ownerPhone === chatPhone);
  } catch {
    return false;
  }
}

export default {
  name: "spectra",
  description: "Spectra direct commands (no AI call)",
  category: "Spectra",
  usage:
    "spectra <goals|wins|reminders|events|memories|forget|done|pending|approve|reject|status|chats|summarize|docs>",
  ownerOnly: true,
  execute: async (sock, msg, args, mellow = {}) => {
    // Quoted/forwarded command text is untrusted and cannot approve or mutate state.
    const context = mellow.ctxInfo || {};
    if (
      mellow.quotedMessage ||
      mellow.quotedMessageText?.trim() ||
      context.isForwarded ||
      Number(context.forwardingScore) > 0
    )
      return;
    // Mellow sudo is not Spectra's owner lane. Never answer this command in groups/other chats.
    if (!(await isOwnerSelfChat(sock, mellow))) return;

    const command = args[0] || "help";
    const result = await runSpectraDirectCommand({
      command,
      args: args.slice(1),
      transport: "whatsapp",
    });
    await sendWhatsAppText(sock, mellow.chatID, result);
  },
};
