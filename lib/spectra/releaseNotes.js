import { remember } from "./memory.js";

/**
 * Self-knowledge on deploy. The note is built from the repository's own commit subjects and
 * the tool list, never from model output, so a hallucinated feature cannot reach her memory.
 */

const LAST_SHA_KEY = "release:last_sha";
const TOOLS_KEY = "release:tools";
const ANNOUNCE_KEY = "release:announce";

const STOPWORDS = new Set([
  "with", "that", "this", "when", "from", "into", "have", "their", "them", "than", "then", "will", "make", "keep",
  "keeps", "does", "doesn", "cannot", "unable", "able", "without", "losing", "needs", "need", "sites", "time", "exact",
  "turn", "tool", "tools", "file", "files", "owner", "work", "works", "using", "used", "also", "more", "only", "even",
]);
const LIMITATION = /\b(can'?t|cannot|can not|unable to|am not able to|don'?t have|do not have|doesn'?t have|not able to)\b/i;

function parseSubject(subject) {
  const match = /^(\w+)(?:\([^)]*\))?!?:\s*(.+)$/.exec(String(subject || "").trim());
  return match ? { type: match[1].toLowerCase(), text: match[2].trim() } : { type: "other", text: String(subject || "").trim() };
}

export function buildReleaseNote({ commits = [], toolsBefore = [], toolsAfter = [] } = {}) {
  const features = [];
  const fixes = [];
  for (const commit of commits) {
    const { type, text } = parseSubject(commit.subject);
    if (type === "feat") features.push({ sha: commit.sha, text });
    else if (type === "fix") fixes.push({ sha: commit.sha, text });
  }
  const before = new Set(toolsBefore);
  const after = new Set(toolsAfter);
  return {
    features,
    fixes,
    addedTools: [...after].filter((name) => !before.has(name)).sort(),
    removedTools: [...before].filter((name) => !after.has(name)).sort(),
  };
}

export function renderReleaseSummary(note) {
  const lines = [];
  if (note.features.length || note.addedTools.length) {
    lines.push("I can now:");
    for (const feature of note.features) lines.push(`- ${feature.text}`);
    if (note.addedTools.length) lines.push(`New tools: ${note.addedTools.join(", ")}`);
  }
  if (note.fixes.length) {
    lines.push("Fixed:");
    for (const fix of note.fixes) lines.push(`- ${fix.text}`);
  }
  return lines.join("\n");
}

function tokens(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .match(/[a-z]{4,}/g)
      ?.map((word) => word.replace(/s$/, ""))
      .filter((word) => !STOPWORDS.has(word)) ?? [],
  );
}

/**
 * Delete "I can't do X" memories that the note now answers: one word taken from a new tool's name,
 * or two shared words with a feature or fix. Each retirement is written to the audit log.
 */
export function retireStaleLimitations(db, note, now = Date.now()) {
  const toolWords = new Set(note.addedTools.flatMap((name) => [...tokens(name.replace(/_/g, " "))]));
  const topics = [...note.features, ...note.fixes].map((entry) => tokens(entry.text));
  const retired = [];
  const rows = db.prepare("SELECT id, content, tags FROM memories").all();
  for (const row of rows) {
    if (!LIMITATION.test(row.content)) continue;
    const words = tokens(row.content);
    const viaTool = [...words].some((word) => toolWords.has(word));
    const viaCommit = topics.some((topic) => [...words].filter((word) => topic.has(word)).length >= 2);
    if (!viaTool && !viaCommit) continue;
    db.prepare("DELETE FROM memories WHERE id = ?").run(row.id);
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', 'limitation_retired', ?)").run(
      Number(now),
      JSON.stringify({ id: row.id, content: row.content.slice(0, 200) }),
    );
    retired.push({ id: row.id, content: row.content });
  }
  return retired;
}

function readState(db, key) {
  return db.prepare("SELECT value FROM state WHERE key = ?").get(key)?.value ?? null;
}

function writeState(db, key, value) {
  db.prepare("INSERT INTO state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

/**
 * Apply one deploy: build the note, store it as trusted release notes, retire stale limitations
 * and return the message for the owner. The same head applied twice does nothing.
 */
export function applyRelease(db, { head, commits, toolsAfter }, now = Date.now()) {
  if (!head || readState(db, LAST_SHA_KEY) === head) return { applied: false, message: "", note: null, retired: [] };
  let toolsBefore = toolsAfter;
  try {
    const stored = JSON.parse(readState(db, TOOLS_KEY) || "null");
    if (Array.isArray(stored)) toolsBefore = stored;
  } catch {
    // An unreadable list means the first run: no tool counts as new.
  }
  const note = buildReleaseNote({ commits, toolsBefore, toolsAfter });
  const message = renderReleaseSummary(note);
  const retired = retireStaleLimitations(db, note, now);
  if (message) remember(db, `Release ${String(head).slice(0, 8)}:\n${message}`, ["release_note", "trusted"], now, { source: "auto" });
  writeState(db, LAST_SHA_KEY, head);
  writeState(db, TOOLS_KEY, JSON.stringify([...toolsAfter]));
  // The deploy script cannot send; it leaves the summary for the running assistant to announce once.
  if (message) writeState(db, ANNOUNCE_KEY, message);
  return { applied: true, message, note, retired };
}

/** Send the waiting summary through `send` (the pinned channel) and clear it only once it went. */
export async function announcePendingRelease(db, send) {
  const message = readState(db, ANNOUNCE_KEY);
  if (!message) return false;
  try {
    await send(message);
  } catch {
    return false;
  }
  db.prepare("DELETE FROM state WHERE key = ?").run(ANNOUNCE_KEY);
  return true;
}
