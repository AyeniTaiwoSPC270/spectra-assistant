import { checkForUpdates } from "../lib/update.js";
import { print } from "../lib/log.js";

export default {
  name: "update",
  description: "Check for updates (manual installation only)",
  category: "Bot",
  usage: "update (check for updates); updates are installed manually",
  ownerOnly: true,
  execute: async (sock, msg, args) => {
    try {
      if (args[0] === "now") {
        return await sock.sendMessage(msg.key.remoteJid, {
          text: "Automatic updates are disabled. Review and install updates manually from a trusted repository.",
        });
      }
      const { commitLength, commits, available } = await checkForUpdates();
      if (available) {
        print("warning", "An update may be available; no files were changed.");
        return await sock.sendMessage(msg.key.remoteJid, {
          text: `Missing ${commitLength} updates\n${commits}\n\nNo update was installed.`,
        });
      }
      return await sock.sendMessage(msg.key.remoteJid, { text: "No updates found" });
    } catch (error) {
      print("error", `Error checking for updates: ${error.message}`);
      return await sock.sendMessage(msg.key.remoteJid, {
        text: "Could not check for updates. No files were changed.",
      });
    }
  },
};
