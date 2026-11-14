/**
 * Did the owner actually ask to hear something?
 *
 * The free model sometimes announces "now speaking it" without calling the
 * tool at all, so asking for audio is honoured in code rather than trusted to
 * the model. "Only when asked" stays true because this only matches an
 * explicit request.
 */
const PATTERNS = [
  /\bout\s+loud\b/i,
  /\baloud\b/i,
  /\bvoice\s+(note|message|reply)\b/i,
  /\bspeak\s+(it|this|that|the)\b/i,
  // The owner's own shorthand for the tool.
  /\bspeak\s*_?\s*reply\b/i,
  /\bsay\s+(it|that|this)\s+(out\s+loud|aloud)\b/i,
  /\blet\s+me\s+hear\b/i,
  /\bread\s+(it|that)\s+(to\s+me|out)\b/i,
];

export function requestedSpeech(text) {
  if (typeof text !== "string") return false;
  return PATTERNS.some((pattern) => pattern.test(text));
}
