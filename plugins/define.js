export default {
  name: "define",
  description: "Look up a word's meaning",
  category: "Utility",
  usage: "define <word>",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    const word = args.join(" ").trim();
    if (!word) return sock.sendMessage(chatID, { text: "Usage: .define <word>." });

    try {
      const response = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
        signal: AbortSignal.timeout(9000),
      });
      if (response.status === 404) return sock.sendMessage(chatID, { text: `I couldn't find a dictionary entry for "*${word}*".` });
      if (!response.ok) throw new Error(`dictionary said ${response.status}`);
      const body = await response.json();
      const entry = Array.isArray(body) ? body[0] : null;
      if (!entry) throw new Error("no entry");
      const lines = [`*${entry.word}*${entry.phonetic ? ` ${entry.phonetic}` : ""}`];
      let added = 0;
      for (const meaning of entry.meanings || []) {
        const definition = meaning.definitions?.[0];
        if (!definition) continue;
        lines.push(`• _${meaning.partOfSpeech}_ — ${definition.definition}`);
        if (definition.example) lines.push(`  e.g. ${definition.example}`);
        added += 1;
        if (added >= 3) break;
      }
      if (!added) lines.push("No definition was available.");
      await sock.sendMessage(chatID, { text: lines.join("\n").slice(0, 3500) });
    } catch (error) {
      console.error("define error:", error);
      await sock.sendMessage(chatID, { text: "I couldn't reach the dictionary just now. Try again in a minute." });
    }
  },
};
