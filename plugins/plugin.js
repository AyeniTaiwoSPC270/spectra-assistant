export default {
  name: "plugin",
  description: "Remote plugin installation is disabled for security",
  usage: "plugin <url>",
  category: "Bot",
  aliases: ["install"],
  ownerOnly: true,
  execute: async (sock, msg, args, mellow = {}) => {
    await sock.sendMessage(mellow.chatID || msg.key.remoteJid, {
      text: "Remote plugin installation is disabled. Reviewed local plugins can still be loaded from plugins/eplugins/.",
    });
  },
};
