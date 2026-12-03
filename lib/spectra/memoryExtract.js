import { z } from "zod";
import { isVolatileFact, remember, updateProfile } from "./memory.js";

/**
 * Automatic memory extraction.
 *
 * She only ever wrote a memory when she chose to call the save tool, so everything he
 * said in ordinary conversation was gone once it fell out of the last thirty lines.
 * This reads back his own recent messages, asks a cheap model for the durable facts in
 * them, and saves those through the same dedupe path as a hand-saved memory.
 *
 * Only his words are read. Quoted and forwarded content is wrapped in <untrusted>
 * before it reaches the database, so it is cut out here before a model sees it: a page
 * he pasted must never become something she believes he said.
 */

const MAX_CONTENT = 400;

export const extractionSchema = z.object({
  memories: z
    .array(
      z
        .object({
          content: z.string().trim().min(1).max(MAX_CONTENT),
          tags: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
        })
        .strict(),
    )
    .max(20),
  // Only the few things that belong in the always-on sketch of him. Most runs return
  // none, and the profile has its own size cap.
  profile: z.array(z.string().trim().min(1).max(200)).max(3).optional(),
});

const EXTRACTION_PROMPT = [
  "You extract durable facts about the owner from his own messages.",
  "Return JSON only: {\"memories\":[{\"content\":\"...\",\"tags\":[\"...\"]}]}.",
  "Keep only facts, preferences, decisions, plans and deadlines he stated about himself, his work, his people or his projects, written as one short standalone sentence in the third person (\"He ...\").",
  "Leave out small talk, one-off requests, questions, jokes, temporary moods, and anything that expires on its own (a status for today, a price checked now).",
  "Never include government ids, card or account numbers, passwords, keys, tokens or other credentials.",
  "Also return \"profile\": an array of at most three facts that belong in an always-on sketch of him: who he is, what he is building now, or a standing preference. Omit it when nothing qualifies.",
  "If nothing durable was said, return {\"memories\":[]}.",
].join("\n");

// Obvious secrets are refused here rather than stored and retrieved later. These are
// conservative on purpose: a false positive costs one fact, a false negative leaks an
// identity number into every prompt that retrieves it.
const SECRET_PATTERNS = [
  /\b(?:\d[ -]?){13,19}\b/, // card numbers, with or without separators
  /\b(?:nin|bvn|ssn|national id|passport(?: number)?|licen[cs]e number)\b[^.\n]{0,20}\b[A-Z0-9-]{5,}\b/i,
  /\b(?:password|pass(?:code|word)|pin|api[_ -]?key|secret|token|cvv|seed phrase)\b\s*(?:is|:|=)?\s*\S+/i,
  /\b(?:account|acct)\s*(?:number|no\.?|#)?\s*[:=]?\s*\d{6,}\b/i,
  /\b(?:0x)?[a-f0-9]{40,}\b/i, // private keys and long hex secrets
];

/** True when a candidate fact contains something that must never be stored. */
export function looksSensitive(text) {
  const value = String(text || "");
  return SECRET_PATTERNS.some((pattern) => pattern.test(value));
}

/**
 * The owner's own words from one stored turn, with every quoted, forwarded or fetched
 * block removed. What sits inside <untrusted> is data he pointed at, not something he
 * said, and it is exactly what a memory-poisoning attempt would aim at.
 */
export function ownerOnlyText(text) {
  const value = String(text || "");
  const cut = value.indexOf("<untrusted>");
  const own = (cut === -1 ? value : value.slice(0, cut)).trim();
  // A forwarded turn opens with a line that is not his own statement either.
  if (/^The owner forwarded the following content/i.test(own)) return "";
  if (!own || /^<\/?untrusted>/i.test(own)) return "";
  return own.slice(0, 2000);
}

function readState(db, key) {
  const row = db.prepare("SELECT value FROM state WHERE key = ?").get(key);
  const value = Number(row?.value);
  return Number.isFinite(value) ? value : 0;
}

function writeState(db, key, value) {
  db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, String(value));
}

function auditExtraction(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(
      Number(now),
      event,
      // Counts only. The facts themselves are already in the memories table; copying
      // them here would put his life into a second log that never forgets.
      JSON.stringify(detail),
    );
  } catch {
    // An audit row is useful, never essential.
  }
}

/**
 * Build the batched extractor for one runtime. State lives in the `state` table so a
 * restart does not re-read the same conversation, and the whole run is a background
 * promise whose failure is logged and forgotten.
 */
export function createMemoryExtractor({
  db,
  provider,
  env = process.env,
  now = Date.now,
  logger = () => {},
} = {}) {
  const every = Math.max(1, Math.min(50, Number(env.SPECTRA_MEMORY_EXTRACT_EVERY) || 6));
  const idleMs = Math.max(1, Number(env.SPECTRA_MEMORY_EXTRACT_IDLE_MIN) || 10) * 60_000;
  const cap = Math.max(1, Math.min(20, Number(env.SPECTRA_MEMORY_EXTRACT_MAX) || 8));
  const LAST_ID = "memory:extract:last_id";
  const CHANNEL_LAST_ID = "memory:extract:last_channel_id";
  const LAST_RUN = "memory:extract:last_run";
  const BAD_REPLIES = "memory:extract:bad_replies";
  const LAST_FAILED = "memory:extract:last_failed";
  const FAILURE_BACKOFF_MS = 10 * 60_000;
  let running = false;

  function pending() {
    const chat = db
      .prepare("SELECT id, text, ts FROM conversations WHERE id > ? AND role = 'user' ORDER BY id ASC LIMIT 100")
      .all(readState(db, LAST_ID))
      .map((row) => ({ ...row, source: "chat" }));
    let channel = [];
    try {
      channel = db
        .prepare("SELECT id, text, ts FROM channel_messages WHERE id > ? AND role = 'user' ORDER BY id ASC LIMIT 100")
        .all(readState(db, CHANNEL_LAST_ID))
        .map((row) => ({ ...row, source: "channel" }));
    } catch {
      // A database older than the app's channels has none.
    }
    // Oldest first across both, capped together. Each cursor then moves to the newest row of its
    // own kind that was read, so a row the cap cut off is read next time, never skipped.
    return [...chat, ...channel].sort((a, b) => a.ts - b.ts || a.id - b.id).slice(0, 100);
  }

  function advance(rows) {
    const newest = (source) => rows.filter((row) => row.source === source).reduce((max, row) => Math.max(max, row.id), 0);
    if (newest("chat")) writeState(db, LAST_ID, newest("chat"));
    if (newest("channel")) writeState(db, CHANNEL_LAST_ID, newest("channel"));
  }

  async function run(rows) {
    const messages = rows.map((row) => ownerOnlyText(row.text)).filter(Boolean);
    if (!messages.length) {
      advance(rows);
      writeState(db, LAST_RUN, now());
      return { ran: false, saved: 0, duplicate: 0, proposed: 0 };
    }
    const response = await provider.generate({
      task: "summarize",
      lane: "owner",
      tools: [],
      responseSchema: extractionSchema,
      maxTokens: 1200,
      temperature: 0.2,
      messages: [
        { role: "system", content: EXTRACTION_PROMPT },
        {
          role: "user",
          content: `His own messages, oldest first:\n${messages.map((text) => `- ${text}`).join("\n")}`,
        },
      ],
    });
    let parsed;
    try {
      parsed = extractionSchema.parse(JSON.parse(String(response?.text || "")));
      writeState(db, BAD_REPLIES, 0);
    } catch {
      // An unreadable answer used to count as "nothing worth keeping" and moved past the
      // batch, so his messages were never read again. It earns one more reading; a
      // second bad answer for the same batch is given up on, on the record, rather than
      // retried forever.
      const bad = readState(db, BAD_REPLIES) + 1;
      if (bad < 2) {
        writeState(db, BAD_REPLIES, bad);
        writeState(db, LAST_RUN, now());
        auditExtraction(db, now(), "memory_extract_unreadable", { messages: messages.length, attempt: bad });
        return { ran: false, saved: 0, duplicate: 0, proposed: 0, retry: true };
      }
      writeState(db, BAD_REPLIES, 0);
      auditExtraction(db, now(), "memory_extract_gave_up", { messages: messages.length, attempts: bad });
      parsed = { memories: [] };
    }
    const candidates = parsed.memories;
    let saved = 0;
    let duplicate = 0;
    let skipped = 0;
    let profile = 0;
    for (const fact of parsed?.profile || []) {
      if (looksSensitive(fact)) continue;
      const added = updateProfile(db, fact, now());
      if (added.ok && !added.duplicate) profile += 1;
    }
    for (const candidate of candidates) {
      if (saved >= cap) break;
      if (!candidate.content || looksSensitive(candidate.content)) {
        skipped += 1;
        continue;
      }
      const tags = [...(candidate.tags || [])];
      if (isVolatileFact(candidate.content) && !tags.some((tag) => String(tag).toLowerCase() === "volatile"))
        tags.push("volatile");
      const memory = remember(db, candidate.content, tags, now(), { source: "auto" });
      if (memory.duplicate) duplicate += 1;
      else saved += 1;
    }
    advance(rows);
    writeState(db, LAST_RUN, now());
    auditExtraction(db, now(), "memories_extracted", {
      messages: messages.length,
      proposed: candidates.length,
      saved,
      duplicates: duplicate,
      skipped,
      profile,
      capped: saved >= cap,
    });
    return { ran: true, saved, duplicate, proposed: candidates.length, skipped, profile };
  }

  /**
   * Called after an owner turn. Runs only when enough of his messages have piled up or
   * he has been away long enough for the batch to be worth a model call.
   */
  async function maybeRun() {
    if (running || !db || !provider) return { skipped: "busy" };
    // A model that just failed is left alone for a while instead of being asked again
    // after every one of his messages.
    if (now() - readState(db, LAST_FAILED) < FAILURE_BACKOFF_MS) return { skipped: "backoff" };
    const rows = pending();
    if (!rows.length) return { skipped: "nothing" };
    const lastOwnerAt = Number(rows[rows.length - 1].ts) || 0;
    const idle = now() - lastOwnerAt >= idleMs;
    if (rows.length < every && !idle) return { skipped: "waiting" };
    running = true;
    try {
      return await run(rows);
    } catch (error) {
      // Keep last_id where it was so the same facts are tried once more later, but
      // mark this moment so a broken model is not asked on every single turn.
      writeState(db, LAST_RUN, now());
      writeState(db, LAST_FAILED, now());
      auditExtraction(db, now(), "memory_extract_failed", {
        reason: String(error?.code || error?.message || error).slice(0, 120),
        messages: rows.length,
      });
      logger(`memory extraction failed: ${error?.code || error?.name || "error"}`);
      return { failed: true };
    } finally {
      running = false;
    }
  }

  function status() {
    return {
      lastId: readState(db, LAST_ID),
      lastChannelId: readState(db, CHANNEL_LAST_ID),
      lastRun: readState(db, LAST_RUN),
      every,
      idleMs,
      cap,
    };
  }

  return { maybeRun, run, status, pending };
}
