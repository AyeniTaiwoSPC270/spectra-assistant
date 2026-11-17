/**
 * Outgoing text is plain, because she texts like a person. The identity layer
 * asks for that; this is the enforcement, so a stray `**bold**` or `# heading`
 * never reaches the owner's chat. Fenced code is left exactly as written.
 */

const FENCE = /(```[\s\S]*?```)/g;
// Emoji are not part of how she writes. The identity layer asks for none; this is the
// enforcement, because leaving one in is how a reply starts reading like a feed post.
const EMOJI = /\p{Extended_Pictographic}|\u{FE0F}|\u{200D}|\u{20E3}/gu;

function stripPlain(part) {
  return part
    .replace(EMOJI, "")
    // Only the gap an emoji leaves closes; leading indentation is left alone.
    .replace(/(\S)[ \t]{2,}/g, "$1 ")
    .replace(/[ \t]+$/gm, "")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^([ \t]*)[-*+][ \t]+/gm, "$1")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(?<![\w*])([*_])(?=\S)([^\n*_]*?\S)\1(?![\w*])/g, "$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/`/g, "");
}

// Her history lines carry the hour they were said, so she can answer "what time did
// you reply". The model copies the shape of what it reads: a stamp leaked into a
// reply, was saved, and taught the next turn to repeat it, until one stamp became
// fourteen. The time belongs in her context, never in her words, and this is the
// enforcement rather than a request.
const STAMP =
  /\[\s*\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}:\d{2}\s*\](?:[ \t]+|(?![^\n]))/g;

export function stripStamps(text) {
  const input = String(text ?? "");
  if (!input) return "";
  return input.replace(STAMP, "").replace(/^[ \t]+/, "");
}

export function stripMarkdown(text) {
  const input = String(text ?? "");
  if (!input) return "";
  return input
    .split(FENCE)
    .map((part, index) => (index % 2 === 1 ? part : stripPlain(part)))
    .join("");
}
