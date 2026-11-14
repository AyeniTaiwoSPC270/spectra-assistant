/**
 * Outgoing text is plain, because she texts like a person. The identity layer
 * asks for that; this is the enforcement, so a stray `**bold**` or `# heading`
 * never reaches the owner's chat. Fenced code is left exactly as written.
 */

const FENCE = /(```[\s\S]*?```)/g;

function stripPlain(part) {
  return part
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^([ \t]*)[-*+][ \t]+/gm, "$1")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(?<![\w*])([*_])(?=\S)([^\n*_]*?\S)\1(?![\w*])/g, "$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/`/g, "");
}

export function stripMarkdown(text) {
  const input = String(text ?? "");
  if (!input) return "";
  return input
    .split(FENCE)
    .map((part, index) => (index % 2 === 1 ? part : stripPlain(part)))
    .join("");
}
