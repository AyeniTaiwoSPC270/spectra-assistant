import { isSenderAdmin } from "../lib/index.js";
import normaliseJidToPN from "../lib/normaliseJidToPN.js";

export default {
  name: "add",
  description: "Add a user to the group",
  category: "Group",
  usage: ".add <number>",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID, chatIDisGroup, ctxInfo } = mellow;

    if (!chatIDisGroup) {
      return sock.sendMessage(chatID, {
        text: "This command only works in groups.",
      });
    }

    const senderJid = msg.key.participant || msg.key.remoteJid;
    const isAdmin = await isSenderAdmin(sock, senderJid, chatID);

    if (!isAdmin && !msg.key.fromMe) {
      return sock.sendMessage(chatID, { text: "Admin only." });
    }

    // The number he typed wins. A reply to somebody is the fallback, and it is resolved
    // to a phone form because a LID is not an address the add call understands.
    const entered = String(args[0] || "").replace(/\D/g, "");
    let targetJid = "";
    if (entered.length >= 7) {
      targetJid = `${entered}@s.whatsapp.net`;
    } else if (ctxInfo?.participant) {
      const phone = await normaliseJidToPN(sock, ctxInfo.participant);
      if (phone) targetJid = `${phone}@s.whatsapp.net`;
    }

    if (!targetJid) {
      return sock.sendMessage(chatID, {
        text: "Reply to the person with .add, or use .add <number>.",
      });
    }

    try {
      const res = await sock.groupParticipantsUpdate(chatID, [targetJid], "add");
      const status = Number(res?.[0]?.status ?? 0);
      if (status === 200) {
        await sock.sendMessage(chatID, { text: "Added them to the group." });
      } else {
        // WhatsApp says no for a handful of different reasons; a bare "failed" sent
        // people looking for a bot bug that was really a privacy setting.
        const reason =
          status === 403
            ? "their privacy settings don't allow being added to groups"
            : status === 409
              ? "they are already in this group"
              : status === 408
                ? "they need to join through a group invite link"
                : "WhatsApp refused it";
        await sock.sendMessage(chatID, {
          text: `Couldn't add that number — ${reason}${status ? ` (status ${status})` : ""}.`,
        });
      }
    } catch (e) {
      console.error("add error:", e);
      await sock.sendMessage(chatID, {
        text: `Couldn't add that number — WhatsApp refused it: ${String(e?.message || e).slice(0, 120)}.`,
      });
    }
  },
};
