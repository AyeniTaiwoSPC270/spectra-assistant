export default {
  name: "fact",
  description: "Share a random fact",
  category: "Fun",
  usage: "fact",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    try {
      const response = await fetch("https://uselessfacts.jsph.pl/api/v2/facts/random?language=en", {
        signal: AbortSignal.timeout(9000),
      });
      if (!response.ok) throw new Error(`fact service said ${response.status}`);
      const body = await response.json();
      if (!body?.text) throw new Error("no fact came back");
      await sock.sendMessage(chatID, { text: String(body.text).trim() });
    } catch (error) {
      console.error("fact error:", error);
      await sock.sendMessage(chatID, { text: "I couldn't fetch a fact just now. Try again in a minute." });
    }
  },
};
