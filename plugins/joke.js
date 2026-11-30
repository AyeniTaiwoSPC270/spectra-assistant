export default {
  name: "joke",
  description: "Tell a random joke",
  category: "Fun",
  usage: "joke",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    try {
      const response = await fetch("https://official-joke-api.appspot.com/random_joke", {
        signal: AbortSignal.timeout(9000),
      });
      if (!response.ok) throw new Error(`joke service said ${response.status}`);
      const joke = await response.json();
      if (!joke?.setup || !joke?.punchline) throw new Error("no joke came back");
      await sock.sendMessage(chatID, { text: `${joke.setup}\n\n${joke.punchline}` });
    } catch (error) {
      console.error("joke error:", error);
      await sock.sendMessage(chatID, { text: "The joke service is quiet right now. Try again in a minute." });
    }
  },
};
