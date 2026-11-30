import { isOwnerCommand } from "./spectra.js";

export default {
  name: "tagall",
  description: "Tag every member of the group",
  aliases: ["mentionall", "everyone"],
  category: "Group",
  usage: "tagall [message]",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID, chatIDisGroup } = mellow;
    if (!chatIDisGroup) {
      return sock.sendMessage(chatID, { text: "This command only works in groups." });
    }
    // Tagging the whole group is noisy, so only his own word may do it.
    if (!isOwnerCommand(sock, mellow, msg)) return;
    const metadata = await sock.groupMetadata(chatID);
    const members = (metadata.participants || []).map((participant) => participant.id).filter(Boolean);
    if (!members.length) return;
    const note = args.join(" ").trim();
    const text = [note || "Everyone:", ...members.map((member) => `@${member.split("@")[0]}`)].join("\n");
    await sock.sendMessage(chatID, { text, mentions: members });
  },
};
