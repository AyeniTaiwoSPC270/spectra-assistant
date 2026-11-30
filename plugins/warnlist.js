import { listWarns, isSenderAdmin } from "../lib/index.js";

export default {
  name: "warnlist",
  description: "List group members who have warnings",
  category: "Group",
  usage: "warnlist",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID, chatIDisGroup, senderID } = mellow;
    if (!chatIDisGroup) {
      return sock.sendMessage(chatID, { text: "This command only works in groups." });
    }
    const isAdmin = await isSenderAdmin(sock, senderID, chatID);
    if (!isAdmin && !msg.key.fromMe) {
      return sock.sendMessage(chatID, { text: "Admin only." });
    }
    const warns = await listWarns(chatID);
    if (!warns.length) {
      return sock.sendMessage(chatID, { text: "Nobody in this group has a warning." });
    }
    const lines = ["*Warnings in this group*"];
    for (const [jid, count] of warns.slice(0, 30)) {
      lines.push(`• @${String(jid).split("@")[0]} — ${count}`);
    }
    await sock.sendMessage(chatID, {
      text: lines.join("\n"),
      mentions: warns.slice(0, 30).map(([jid]) => jid),
    });
  },
};
