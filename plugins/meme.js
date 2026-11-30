export default {
  name: "meme",
  description: "Send a random meme",
  category: "Fun",
  usage: "meme",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    try {
      // The public feed occasionally hands over a NSFW entry; skip those.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const response = await fetch("https://meme-api.com/gimme", { signal: AbortSignal.timeout(9000) });
        if (!response.ok) break;
        const meme = await response.json();
        if (!meme?.url || meme.nsfw) continue;
        await sock.sendMessage(chatID, {
          image: { url: meme.url },
          caption: meme.title || "Here's a meme.",
        });
        return;
      }
      throw new Error("no suitable meme");
    } catch (error) {
      console.error("meme error:", error);
      await sock.sendMessage(chatID, { text: "The meme feed isn't answering just now. Try again in a minute." });
    }
  },
};
