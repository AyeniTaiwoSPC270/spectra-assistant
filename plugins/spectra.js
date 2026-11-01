import normaliseJidToPN from "../lib/normaliseJidToPN.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";
import { sendWhatsAppText } from "../lib/spectra/index.js";

let spectraDb;
function getSpectraDb() {
  if (!spectraDb) spectraDb = openSpectraDb();
  return spectraDb;
}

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
  usage: "spectra <goals|wins|reminders|events|memories|forget|done|pending|approve|reject|status|chats|docs>",
  ownerOnly: true,
  execute: async (sock, msg, args, mellow = {}) => {
    // Mellow sudo is not Spectra's owner lane. Never answer this command in groups/other chats.
    if (!(await isOwnerSelfChat(sock, mellow))) return;

    const command = args[0] || "help";
    const result = handleDirectCommand({
      command,
      args: args.slice(1),
      db: getSpectraDb(),
      now: Date.now(),
      timezone: process.env.TIMEZONE || "Africa/Lagos",
    });
    await sendWhatsAppText(sock, mellow.chatID, result);
  },
};
