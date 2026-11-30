const FALLBACK = [
  { q: "Do what you can, with what you have, where you are.", a: "Theodore Roosevelt" },
  { q: "The best way to predict the future is to invent it.", a: "Alan Kay" },
  { q: "It always seems impossible until it's done.", a: "Nelson Mandela" },
  { q: "Fall seven times, stand up eight.", a: "Japanese proverb" },
  { q: "Discipline is choosing between what you want now and what you want most.", a: "Abraham Lincoln" },
];

export default {
  name: "quote",
  description: "Share an inspiring quote",
  category: "Fun",
  usage: "quote",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    let quote = FALLBACK[Math.floor(Math.random() * FALLBACK.length)];
    try {
      const response = await fetch("https://zenquotes.io/api/random", { signal: AbortSignal.timeout(7000) });
      if (response.ok) {
        const body = await response.json();
        if (body?.[0]?.q && body?.[0]?.a) quote = body[0];
      }
    } catch {
      // The offline list is the answer when the service is unreachable.
    }
    await sock.sendMessage(chatID, { text: `"${quote.q}"\n\n— ${quote.a}` });
  },
};
