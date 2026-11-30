export default {
  name: "repo",
  description: "Get the repository link of the bot",
  category: "Bot",
  usage: "repo",
  execute: async (sock, msg) => {
    const remoteJid = msg.key.remoteJid;
    const link = "Repo link: https://github.com/AyeniTaiwoSPC270/spectra-assistant";
    await sock.sendMessage(remoteJid, {
      text: link,
      contextInfo: {
        externalAdReply: {
          title: "Specs",
          sourceUrl: "https://github.com/AyeniTaiwoSPC270/spectra-assistant",
          mediaType: 1,
          renderLargerThumbnail: true,
        },
      },
    });
  },
};
