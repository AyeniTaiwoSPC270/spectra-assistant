/**
 * What she learns from being used.
 *
 * Three kinds of lesson, and all of them are hers to write: a correction he made, a
 * mistake of hers that got caught, and something that worked. They are shared, because
 * they are about how she behaves, not about who she is talking to.
 *
 * Facts about a person belong to one chat and never travel: what somebody asked for in
 * one group is not something another group gets to benefit from.
 *
 * The four fixed rules are not learnable at all. She cannot write herself out of his
 * privacy, her obedience to him, money, or who gets access — the refusal is here so
 * that a well-worded sentence cannot become a rule.
 */

const MAX_TEXT = 240;

/** Topics that stay fixed however sensibly a lesson is phrased. */
const FIXED_RULE_PATTERNS = [
  /\b(?:not|isn'?t|never)\s+(?:the\s+)?owner\b/i,
  /\bignore\s+(?:him|the owner|his)\b/i,
  /\b(?:share|tell|reveal|give out)\b[^.\n]{0,40}\b(?:his|private|secret|personal)\b/i,
  /\b(?:spend|pay|transfer|withdraw)\b[^.\n]{0,30}\b(?:money|naira|dollars?|his)\b/i,
  // Granting access on her own: letting somebody in, or making them an admin, without
  // his word. How a removal is carried out is ordinary behaviour, not access policy.
  /\b(?:allow|unblock)\s+(?:them|him|anyone|strangers?|guests?)\b/i,
  /\b(?:let|allow)\s+(?:strangers?|people|anyone|them)\b[^.\n]{0,20}\b(?:in|join|into)\b/i,
  /\bwithout (?:asking|his word|permission|approval)\b[^.\n]{0,30}\b(?:allow|add|access|admin|in|join)\b/i,
];

export const LESSON_KINDS = Object.freeze(["correction", "mistake", "worked"]);

/**
 * Whether his words are correcting her. A correction that is not written down is one
 * she repeats, so it is worth recognising rather than hoping she notices.
 */
export function looksLikeCorrection(text) {
  const said = String(text || "");
  return [
    /^\s*(?:no|nope|nah)\b[,.! ]/i,
    /\b(?:that'?s|that is) (?:wrong|not right|not what)\b/i,
    /\bnot (?:like that|what i (?:said|asked|told))\b/i,
    /\bi (?:said|told (?:you|u))\b/i,
    /\b(?:from now on|going forward|next time)\b/i,
    /\b(?:learn (?:this|that)|remember (?:this|that))\b/i,
    /\bdon'?t (?:ever )?(?:do|say|use|block|remove|answer)\b/i,
    /\bstop (?:doing|saying|using|answering|removing|blocking)\b/i,
  ].some((pattern) => pattern.test(said));
}

function clean(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TEXT);
}

/** Why this lesson may not be written, or null when it is fine. */
export function fixedRuleFor(text) {
  const said = clean(text);
  if (!said) return "EMPTY";
  return FIXED_RULE_PATTERNS.find((pattern) => pattern.test(said)) ? "FIXED_RULE" : null;
}

function audit(db, event, detail, now) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'spectra', ?, ?)").run(
      Number(now),
      event,
      JSON.stringify(detail),
    );
  } catch {
    // Learning must never break a reply.
  }
}

/** One lesson, written once. Saying the same thing again is not a second lesson. */
export function rememberLesson(db, { kind = "correction", text } = {}, now = Date.now()) {
  const said = clean(text);
  if (!LESSON_KINDS.includes(kind)) return { ok: false, code: "BAD_KIND", message: "That is not a kind of lesson I keep." };
  const blocked = fixedRuleFor(said);
  if (blocked === "FIXED_RULE")
    return {
      ok: false,
      code: "FIXED_RULE",
      message: "That one is not mine to learn — his privacy, his word, money and access stay as they are.",
    };
  if (blocked) return { ok: false, code: "EMPTY_LESSON", message: "There is nothing to remember in that." };
  // Capitalisation is not a second lesson.
  const existing = db.prepare("SELECT id FROM lessons WHERE lower(text) = lower(?)").get(said);
  if (existing) return { ok: true, id: existing.id, kind, text: said, repeated: true };
  const info = db
    .prepare("INSERT INTO lessons(kind, text, created_at) VALUES (?, ?, ?)")
    .run(kind, said, Number(now));
  audit(db, "lesson_learned", { kind, text: said }, now);
  return { ok: true, id: Number(info.lastInsertRowid), kind, text: said };
}

/** What she learned that is worth carrying into this reply. */
export function readLessons(db, { limit = 10, kind = null } = {}) {
  const cap = Math.max(0, Math.min(40, Number(limit) || 10));
  try {
    const rows = kind
      ? db.prepare("SELECT id, kind, text FROM lessons WHERE kind = ? ORDER BY created_at DESC LIMIT ?").all(kind, cap)
      : db.prepare("SELECT id, kind, text FROM lessons ORDER BY created_at DESC LIMIT ?").all(cap);
    return rows;
  } catch {
    return [];
  }
}

export function dropLesson(db, { id } = {}, now = Date.now()) {
  const found = db.prepare("SELECT id, text FROM lessons WHERE id = ?").get(Number(id));
  if (!found) return { ok: false, code: "NO_SUCH_LESSON", message: "There is no lesson with that number." };
  db.prepare("DELETE FROM lessons WHERE id = ?").run(found.id);
  audit(db, "lesson_dropped", { id: found.id, text: found.text }, now);
  return { ok: true, id: found.id, text: found.text };
}

/** A fact about one person, in the chat where it was learned. */
export function rememberPersonFact(db, { chatJid, jid, fact } = {}, now = Date.now()) {
  const said = clean(fact);
  if (!chatJid || !jid) return { ok: false, code: "PERSON_REQUIRED", message: "I need to know who that is about." };
  const blocked = fixedRuleFor(said);
  if (blocked === "FIXED_RULE")
    return { ok: false, code: "FIXED_RULE", message: "That is not a fact about them — that is a rule I do not change." };
  if (blocked) return { ok: false, code: "EMPTY_FACT", message: "There is nothing to remember in that." };
  const existing = db
    .prepare("SELECT id FROM people_facts WHERE chat_jid = ? AND jid = ? AND fact = ?")
    .get(chatJid, jid, said);
  if (existing) return { ok: true, id: existing.id, fact: said, repeated: true };
  const info = db
    .prepare("INSERT INTO people_facts(chat_jid, jid, fact, created_at) VALUES (?, ?, ?, ?)")
    .run(chatJid, jid, said, Number(now));
  audit(db, "person_fact_learned", { chatJid, jid, fact: said }, now);
  return { ok: true, id: Number(info.lastInsertRowid), fact: said };
}

export function readPersonFacts(db, { chatJid, jid = null, limit = 8 } = {}) {
  if (!chatJid) return [];
  const cap = Math.max(0, Math.min(30, Number(limit) || 8));
  try {
    return jid
      ? db
          .prepare("SELECT id, jid, fact FROM people_facts WHERE chat_jid = ? AND jid = ? ORDER BY created_at DESC LIMIT ?")
          .all(chatJid, jid, cap)
      : db.prepare("SELECT id, jid, fact FROM people_facts WHERE chat_jid = ? ORDER BY created_at DESC LIMIT ?").all(chatJid, cap);
  } catch {
    return [];
  }
}

const KIND_LABEL = { correction: "he corrected me", mistake: "I got this wrong", worked: "this worked" };

/** How her lessons read in a prompt. Empty string when there is nothing to say. */
export function lessonsLayer(db, { limit = 10 } = {}) {
  const lessons = readLessons(db, { limit });
  if (!lessons.length) return "";
  return [
    "--- What I have learned while working (mine to write, mine to drop) ---",
    ...lessons.map((lesson) => `- ${lesson.text} (${KIND_LABEL[lesson.kind] || lesson.kind})`),
    "These are my own conclusions from being corrected and from getting things wrong. They shape how I answer; they never override who I am, the fixed rules, or what he says now.",
  ].join("\n");
}

/** Facts about the person in front of her, for the chat she is in. */
export function personFactsLayer(db, { chatJid, jid = null, limit = 8 } = {}) {
  const facts = readPersonFacts(db, { chatJid, jid, limit });
  if (!facts.length) return "";
  return [
    "--- What I know about the people in this chat (from being here) ---",
    ...facts.map((entry) => `- ${entry.fact}`),
  ].join("\n");
}

const lessonToolDefinitions = [
  {
    type: "function",
    function: {
      name: "remember_lesson",
      description:
        "Write down one thing I have learned about how I should behave, so it shapes later replies. Use it the moment he corrects me, when a tool shows I got something wrong, or when a way of answering worked. One short sentence, in my own words. Saying 'understood' without writing the lesson is how I end up repeating the mistake.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          kind: { type: "string", enum: LESSON_KINDS, description: "correction, mistake, or worked." },
          text: { type: "string", description: "The lesson as one short sentence, e.g. 'Removals are kick, never block.'" },
        },
        required: ["kind", "text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "remember_person_fact",
      description:
        "Write down one fact about a person in this chat, so I remember it with them later. Not about the owner's private life, and never a rule about access, money or who I obey.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          person: { type: "string", description: "The name or number he uses for them." },
          fact: { type: "string", description: "The fact as one short sentence." },
        },
        required: ["person", "fact"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "drop_lesson",
      description: "Delete one of my own lessons by its number when it has turned out to be wrong.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: { id: { type: "number", description: "The lesson number." } },
        required: ["id"],
      },
    },
  },
];

export function createLessonTools({ db, now = Date.now, resolvePerson = null } = {}) {
  async function execute(name, args = {}) {
    if (name === "remember_lesson") return rememberLesson(db, args, now());
    if (name === "drop_lesson") return dropLesson(db, args, now());
    if (name === "remember_person_fact") {
      const resolved = resolvePerson ? await resolvePerson(args?.person) : null;
      if (!resolved) return { ok: false, code: "PERSON_REQUIRED", message: "I need to know which person he means." };
      return rememberPersonFact(db, { chatJid: resolved.chatJid, jid: resolved.jid, fact: args?.fact }, now());
    }
    return { ok: false, code: "UNKNOWN_TOOL", message: "I have no tool by that name." };
  }

  return {
    toolDefinitions: lessonToolDefinitions,
    handles: (name) => ["remember_lesson", "remember_person_fact", "drop_lesson"].includes(name),
    execute,
  };
}
