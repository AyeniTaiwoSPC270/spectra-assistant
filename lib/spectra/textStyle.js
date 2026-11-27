/**
 * Outgoing text is plain, because she texts like a person. The identity layer
 * asks for that; this is the enforcement, so a stray `**bold**` or `# heading`
 * never reaches the owner's chat. Fenced code is left exactly as written, and
 * emoji pass through — they are hers to use, and stripping them made a reply
 * read flat on a phone that renders them perfectly well.
 */

const FENCE = /(```[\s\S]*?```)/g;

function stripPlain(part) {
  return part
    // Leading indentation is left alone; a run of spaces inside a line closes.
    .replace(/(\S)[ \t]{2,}/g, "$1 ")
    .replace(/[ \t]+$/gm, "")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^([ \t]*)[-*+][ \t]+/gm, "$1")
    // A markdown table arrived in WhatsApp as pipes and dashes. The separator row goes,
    // and each remaining row reads as one line with the cells in order.
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*\n?/gm, "")
    .replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_line, cells) =>
      String(cells)
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(" — "),
    )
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
