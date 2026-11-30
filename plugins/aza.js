import config from "../config.js";

export default {
  name: "aza",
  description: "Send bank account details",
  category: "Owner",
  usage: ".aza",
  aliases: ["bank", "bankinfo", "bankdetails"],
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    const { bank, number, AccName } = config.aza;
    // Empty fields used to be sent as if they were the details. Say what is missing.
    if (!bank || !number || !AccName) {
      await sock.sendMessage(chatID, {
        text:
          "My bank details aren't set up yet. Ask the owner to set BANK_NAME, BANK_NUMBER and " +
          "BANK_ACCOUNT_NAME in config.env, then try .aza again.",
      });
      return;
    }
    const text =
      `╭━━━━━━━━━━━━━━━━━╮\n` +
      `┃  *BANK INFO*\n` +
      `┣━━━━━━━━━━━━━━━━\n` +
      `┃★Bank: *${bank}*\n` +
      `┃★Acc: *${number}*\n` +
      `┃★Name: *${AccName}*    \n` +
      `╰━━━━━━━━━━━━━━━━╯`;
    await sock.sendMessage(chatID, { text });
  },
};
