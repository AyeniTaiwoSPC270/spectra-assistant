/**
 * The last line before a group sees her words. Prompt isolation stops most leaks;
 * this catches the accidental ones — a pasted key, a home path, a private memory
 * that slipped in — and removes them rather than trusting the turn.
 */

const SECRET_PATTERNS = [
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi,
  /\b[A-Za-z0-9_]*(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD)\s*=\s*\S+/gi,
  /\b(?:password|passphrase|api key|secret key)\s*(?:is|:)\s*\S+/gi,
];

const PATH_PATTERNS = [
  /\b[A-Za-z]:\\[^\s"'<>]+/g,
  /(?:\/Users|\/home|\/root|\/var\/lib|\/etc)\/[^\s"'<>]+/g,
];

const REDACTED = "[removed]";

function privateLines(db) {
  if (!db) return [];
  try {
    return db
      .prepare(
        "SELECT content FROM memories WHERE kind = 'profile' OR length(content) >= 12 ORDER BY updated_at DESC LIMIT 60",
      )
      .all()
      .map((row) => String(row.content || "").trim())
      .filter((line) => line.length >= 12);
  } catch {
    return [];
  }
}

/**
 * His own contact details, as patterns that survive the ways a number gets written:
 * +234 802 906 1967, 08029061967, 0802-906-1967. The group rule "no personal details"
 * was a sentence in the prompt; for his number and email it is enforced here.
 */
function ownerContactPatterns(env) {
  const patterns = [];
  const numbers = String(env?.OWNER_WHATSAPP_NUMBERS || "")
    .split(",")
    .map((raw) => raw.replace(/[^0-9]/g, ""))
    .filter((digits) => digits.length >= 8);
  for (const digits of numbers) {
    // The national part is what every written form shares; ten digits covers NG, UK, US.
    const national = digits.slice(-10);
    const spaced = national.split("").join("[\\s.-]?");
    patterns.push(new RegExp(`(?:\\+?\\d{1,3}[\\s.-]?\\(?0?\\)?[\\s.-]?|\\b0?)${spaced}\\b`, "g"));
  }
  const emails = [env?.MAIL_FROM, env?.GMAIL_USER, env?.MAIL_IMAP_USER, env?.MAIL_SMTP_USER]
    .map((value) => String(value || "").trim())
    .filter((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
  for (const email of new Set(emails.map((value) => value.toLowerCase())))
    patterns.push(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"));
  return patterns;
}

/**
 * Returns the words a group may hear. `redacted` is a count only; the removed text
 * never reaches an audit row, a log or another prompt.
 */
export function filterGroupOutput(text, { db = null, env = process.env } = {}) {
  let value = typeof text === "string" ? text : "";
  let redacted = 0;
  for (const pattern of ownerContactPatterns(env)) {
    value = value.replace(pattern, () => {
      redacted += 1;
      return REDACTED;
    });
  }
  for (const pattern of SECRET_PATTERNS) {
    value = value.replace(pattern, () => {
      redacted += 1;
      return REDACTED;
    });
  }
  for (const pattern of PATH_PATTERNS) {
    value = value.replace(pattern, () => {
      redacted += 1;
      return REDACTED;
    });
  }
  for (const line of privateLines(db)) {
    if (!value.includes(line)) continue;
    value = value.split(line).join(REDACTED);
    redacted += 1;
  }
  return { text: value.trim(), redacted };
}
