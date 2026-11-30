const LANGUAGES = {
  english: "en",
  en: "en",
  french: "fr",
  fr: "fr",
  spanish: "es",
  es: "es",
  portuguese: "pt",
  pt: "pt",
  german: "de",
  de: "de",
  italian: "it",
  it: "it",
  arabic: "ar",
  ar: "ar",
  yoruba: "yo",
  yo: "yo",
  igbo: "ig",
  ig: "ig",
  hausa: "ha",
  ha: "ha",
  swahili: "sw",
  sw: "sw",
  chinese: "zh-CN",
  zh: "zh-CN",
  japanese: "ja",
  ja: "ja",
  korean: "ko",
  ko: "ko",
  hindi: "hi",
  hi: "hi",
  russian: "ru",
  ru: "ru",
  dutch: "nl",
  nl: "nl",
  turkish: "tr",
  tr: "tr",
};

export default {
  name: "translate",
  description: "Translate text into another language",
  category: "Utility",
  usage: "translate <language> <text>, or reply to a message with .translate <language>",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID, quotedMessageText } = mellow;
    const asked = String(args[0] || "").toLowerCase();
    const target = LANGUAGES[asked];
    const words = args.slice(1).join(" ").trim();
    const text = words || String(quotedMessageText || "").trim();

    if (!target) {
      return sock.sendMessage(chatID, {
        text: "Usage: .translate <language> <text>. Languages: English, French, Spanish, Portuguese, German, Italian, Arabic, Yoruba, Igbo, Hausa, Swahili, Chinese, Japanese, Korean, Hindi, Russian, Dutch, Turkish.",
      });
    }
    if (!text) {
      return sock.sendMessage(chatID, {
        text: "Give me the text to translate, or reply to a message with .translate <language>.",
      });
    }

    try {
      const response = await fetch(
        `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(text.slice(0, 4000))}`,
        { signal: AbortSignal.timeout(9000) },
      );
      if (!response.ok) throw new Error(`translator said ${response.status}`);
      const body = await response.json();
      const translated = Array.isArray(body?.[0])
        ? body[0].map((part) => (Array.isArray(part) ? part[0] : "")).join("").trim()
        : "";
      if (!translated) throw new Error("empty translation");
      const source = body?.[2] || "auto";
      await sock.sendMessage(chatID, { text: `${translated}\n\n_${source} → ${target}_` });
    } catch (error) {
      console.error("translate error:", error);
      await sock.sendMessage(chatID, { text: "I couldn't translate that just now. Try again in a minute." });
    }
  },
};
