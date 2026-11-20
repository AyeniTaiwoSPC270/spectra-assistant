/**
 * Reading the arguments a model wrote for a tool call.
 *
 * A model that pastes a page of HTML into a tool call often emits it as one long JSON
 * string with real newlines inside it, or leaves a comma before a closing brace. Both
 * are invalid JSON and used to lose the whole turn — the request never ran, so a design
 * she could have drawn simply did not exist. The repair below only touches text inside
 * string literals and trailing commas, so a value that was already valid parses exactly
 * as before.
 */

export function parseToolArguments(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(escapeControlCharsInStrings(text).replace(/,\s*([}\]])/g, "$1"));
  }
}

function escapeControlCharsInStrings(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (const character of text) {
    if (inString) {
      if (escaped) {
        out += character;
        escaped = false;
        continue;
      }
      if (character === "\\") {
        out += character;
        escaped = true;
        continue;
      }
      if (character === '"') {
        inString = false;
        out += character;
        continue;
      }
      if (character === "\n") {
        out += "\\n";
        continue;
      }
      if (character === "\r") {
        out += "\\r";
        continue;
      }
      if (character === "\t") {
        out += "\\t";
        continue;
      }
      if (character < " ") {
        out += `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
        continue;
      }
      out += character;
      continue;
    }
    if (character === '"') inString = true;
    out += character;
  }
  return out;
}
