import { runSpectraDirectCommand, sendWhatsAppText } from "../lib/spectra/index.js";
import { isOwnerDirectChat } from "../lib/spectra/ownerIdentity.js";

/**
 * Whether this call may run one of Spectra's own commands.
 *
 * The owner reaches her from his own phone number as well as the linked account's
 * self-chat, so the narrow self-chat test this used to apply made every subcommand
 * return silently. The same owner-DM test the /model path uses is the right one here.
 *
 * A command run through `mellow_command` arrives as a tool call from an owner turn,
 * where the message was already checked in the owner lane; it is marked so the plugin
 * does not refuse it for lacking a WhatsApp message of its own.
 */
export function isOwnerCommand(sock, mellow, message) {
  if (mellow?.ownerVerified === true) return mellow?.chatIDisGroup !== true;
  if (mellow?.chatIDisGroup) return false;
  return isOwnerDirectChat(sock, message || { key: { fromMe: mellow?.fromMe === true, remoteJid: mellow?.chatID } });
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
    if (!isOwnerCommand(sock, mellow, msg)) return;

    const command = args[0] || "help";
    const result = await runSpectraDirectCommand({
      command,
      args: args.slice(1),
      transport: "whatsapp",
    });
    await sendWhatsAppText(sock, mellow.chatID, result);
  },
};
