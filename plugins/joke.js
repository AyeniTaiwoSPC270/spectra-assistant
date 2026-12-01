export default {
  name: "joke",
  description: "Tell a random joke",
  category: "Fun",
  usage: "joke",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    // The setup/punchline API has been answering 503 for days, so a second
    // service is tried before the command gives up.
    let text = null;
    try {
      const response = await fetch("https://official-joke-api.appspot.com/random_joke", {
        signal: AbortSignal.timeout(9000),
      });
      if (!response.ok) throw new Error(`joke service said ${response.status}`);
      const joke = await response.json();
      if (!joke?.setup || !joke?.punchline) throw new Error("no joke came back");
      text = `${joke.setup}\n\n${joke.punchline}`;
    } catch (error) {
      console.error("joke error:", error);
    }

    if (!text) {
      try {
        const response = await fetch("https://icanhazdadjoke.com/", {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(9000),
        });
        if (!response.ok) throw new Error(`joke service said ${response.status}`);
        const joke = await response.json();
        if (!joke?.joke) throw new Error("no joke came back");
        text = joke.joke;
      } catch (error) {
        console.error("joke fallback error:", error);
      }
    }

    await sock.sendMessage(chatID, {
      text: text || "Both joke services are quiet right now. Try again in a minute.",
    });
  },
};
