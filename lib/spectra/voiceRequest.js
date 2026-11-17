/**
 * Did the owner actually ask to hear something?
 *
 * The free model sometimes announces "now speaking it" without calling the
 * tool at all, so asking for audio is honoured in code rather than trusted to
 * the model. "Only when asked" stays true because only a request counts: a
 * complaint about a voice note, a stop, or his words quoted back at her are
 * mentions, and mentions used to turn every reply into audio — including the
 * replies where he was telling her to stop.
 */

// He quotes her own message back at her; those words are history, not an order,
// and they were firing voice notes long after he asked for silence.
const QUOTED = /<untrusted>[\s\S]*?<\/untrusted>/gi;

const ASKS = [
  /\bsay\s+(it|that|this)\s+(out\s+loud|aloud)\b/i,
  /\bsend\s+(me\s+)?(a\s+)?voice\s*(note|message)\b/i,
  /\b(reply|answer|talk)\s+(with|in|using)\s+(a\s+|your\s+)?voice\b/i,
  /\bvoice\s*notes?\s+(only|from\s+now|till|until)\b/i,
  /\bout\s+loud\b/i,
  /\baloud\b/i,
  /\bspeak\s+(it|this|that|the\s+words)\b/i,
  /\bspeak\s*_?\s*reply\b/i,
  /\bin\s+your\s+own\s+voice\b/i,
  /\blet\s+me\s+hear\b/i,
  /\bread\s+(it|that|this)\s+(to\s+me|out|out\s+loud|aloud)\b/i,
];

// The opposite of a request: an order to stop, a complaint about notes already
// sent, or a question about them. None of these wants a new one.
const REFUSES =
  /\b(stop|quit|don'?t|do\s+not|no\s+more|never|enough|why|did\s+(you|u)|didn'?t|you\s+sent|i\s+didn'?t|still\s+sending|not\s+asking)\b/i;

export function requestedSpeech(text) {
  if (typeof text !== "string") return false;
  const said = text.replace(QUOTED, " ").trim();
  if (!said) return false;
  // One sentence at a time: "stop that. now say it out loud" is both, and the
  // request half is real even though the first half is not.
  return said.split(/[.!?\n]+/).some((sentence) => {
    const line = sentence.trim();
    if (!line || REFUSES.test(line)) return false;
    return ASKS.some((pattern) => pattern.test(line));
  });
}
