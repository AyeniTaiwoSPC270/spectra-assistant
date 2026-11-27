/**
 * A link she gives him must be a link she was actually given. Models invent
 * plausible URLs, and "here is the source" pointing at a page that does not exist
 * is worse than no source at all.
 *
 * The allowed set is everything already present in the turn's own messages: the
 * search results she saw, and any link he sent. Anything else in her reply was
 * made up in the writing, and is removed.
 */

const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/gi;

function trimUrl(value) {
  return String(value)
    .replace(/[.,;:!?]+$/, "")
    .replace(/\)+$/, "");
}

/** Every URL in a body of text, normalised without trailing punctuation. */
export function urlsIn(text) {
  const found = new Set();
  for (const match of String(text || "").matchAll(URL_PATTERN)) {
    const clean = trimUrl(match[0]);
    if (clean) found.add(clean);
  }
  return found;
}

/** The links this turn was allowed to use, from its own messages. */
export function allowedUrls(messages) {
  const allowed = new Set();
  for (const message of Array.isArray(messages) ? messages : []) {
    const content = typeof message?.content === "string" ? message.content : "";
    for (const url of urlsIn(content)) allowed.add(url);
  }
  return allowed;
}

/**
 * Remove links she did not see, keeping the sentence around them.
 * Returns the cleaned text and what was dropped, so the audit can say so.
 */
export function removeFabricatedLinks(reply, allowed) {
  const text = String(reply || "");
  const dropped = [];
  const cleaned = text.replace(URL_PATTERN, (match) => {
    const clean = trimUrl(match);
    if (!clean || allowed.has(clean)) return match;
    dropped.push(clean);
    return "";
  });
  if (!dropped.length) return { text, dropped };
  const tidied = cleaned
    .split("\n")
    .map((line) =>
      line
        .replace(/\(\s*\)/g, "")
        .replace(/\b(source|sources|link|links)\s*:\s*$/i, "")
        .replace(/[ \t]{2,}/g, " ")
        .trimEnd(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: tidied || "I don't have a link I can stand behind for that.", dropped };
}
