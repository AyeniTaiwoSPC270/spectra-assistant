export default {
  name: "shorten",
  description: "Shorten a long link",
  category: "Utility",
  usage: "shorten <url>",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID, quotedMessageText } = mellow;
    const candidate = String(args[0] || quotedMessageText || "").trim();
    let url;
    try {
      url = new URL(candidate);
    } catch {
      return sock.sendMessage(chatID, { text: "Usage: .shorten <http(s) link>." });
    }
    if (!/^https?:$/.test(url.protocol)) {
      return sock.sendMessage(chatID, { text: "Only http and https links can be shortened." });
    }

    try {
      const response = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(url.href)}`, {
        signal: AbortSignal.timeout(9000),
      });
      if (!response.ok) throw new Error(`shortener said ${response.status}`);
      const short = (await response.text()).trim();
      if (!/^https?:\/\//.test(short)) throw new Error("no short link came back");
      await sock.sendMessage(chatID, { text: short });
    } catch (error) {
      console.error("shorten error:", error);
      await sock.sendMessage(chatID, { text: "The link shortener isn't answering just now. Try again in a minute." });
    }
  },
};
