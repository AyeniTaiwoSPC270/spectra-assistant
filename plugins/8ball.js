const ANSWERS = [
  "It is certain.",
  "Without a doubt.",
  "Yes — definitely.",
  "You can count on it.",
  "Most likely.",
  "Outlook good.",
  "Yes.",
  "Signs point to yes.",
  "Reply hazy, try again.",
  "Ask again later.",
  "Better not tell you now.",
  "Cannot predict now.",
  "Don't count on it.",
  "My reply is no.",
  "My sources say no.",
  "Outlook not so good.",
  "Very doubtful.",
];

export default {
  name: "8ball",
  description: "Ask the magic 8-ball a question",
  category: "Fun",
  usage: "8ball <question>",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    const question = args.join(" ").trim();
    if (!question) return sock.sendMessage(chatID, { text: "Usage: .8ball <your question>." });
    const answer = ANSWERS[Math.floor(Math.random() * ANSWERS.length)];
    await sock.sendMessage(chatID, { text: `🎱 ${answer}` });
  },
};
