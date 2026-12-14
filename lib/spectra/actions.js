import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { z } from "zod";
import { forgetMemory, remember, updateProfile } from "./memory.js";
import { resolveRecipient } from "./messaging.js";
import { EMOTION_LABELS } from "./emotion.js";
import { MOODS, setMood } from "./mood.js";
import { readPersona, savePersona, setNickname } from "./identity.js";
import { formatUsage, usageSnapshot } from "./usage.js";
import { formatModelUsage, modelUsageReport } from "./modelUsage.js";
import { addInstruction, clearInstructions } from "./instructions.js";
import { addBehaviourRule, clearBehaviourRules, confirmRule } from "./behaviour.js";
import { isGroupJid } from "./ownerIdentity.js";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const idSchema = z.number().int().positive();
const DOCS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs");

// The toolbook is the reference she reads when she is unsure which capability
// fits. Parsed entries are cached by mtime so a lookup costs one file read per
// edit, not one per question.
let toolbook = { mtimeMs: 0, entries: null };

function toolbookEntries() {
  const file = path.join(DOCS_DIR, "TOOLBOOK.md");
  let stat;
  try {
    stat = statSync(file);
  } catch {
    return null;
  }
  if (toolbook.entries && toolbook.mtimeMs === stat.mtimeMs) return toolbook.entries;

  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }

  const entries = [];
  let part = "";
  let section = "";
  let current = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const h2 = /^##\s+(.*)$/.exec(line);
    const h3 = /^###\s+(.*)$/.exec(line);
    const h4 = /^####\s+(.*)$/.exec(line);
    if (h2) {
      part = h2[1];
      section = "";
      current = null;
      continue;
    }
    if (h3) {
      section = h3[1];
      current = { part, section, heading: h3[1], body: [] };
      entries.push(current);
      continue;
    }
    if (h4) {
      current = { part, section, heading: h4[1], body: [] };
      entries.push(current);
      continue;
    }
    if (current) current.body.push(line);
  }

  const cleaned = entries
    .map((entry) => ({ ...entry, body: entry.body.join("\n").trim() }))
    .filter((entry) => entry.body || entry.heading.includes("`"));
  toolbook = { mtimeMs: stat.mtimeMs, entries: cleaned };
  return cleaned;
}

function searchToolbook(query) {
  const entries = toolbookEntries();
  if (!entries) return { ok: false, code: "TOOLBOOK_MISSING", message: "The toolbook is not on this machine, so I can't look anything up." };

  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return { ok: true, matches: [], text: "Give me a word to look up." };
  const words = needle.split(/[^a-z0-9_.]+/).filter((word) => word.length >= 2);

  const scored = entries.map((entry) => {
    const heading = entry.heading.toLowerCase();
    const body = entry.body.toLowerCase();
    let score = 0;
    if (heading.includes(needle)) score += 60;
    for (const word of words) {
      if (heading.includes(word)) score += 8;
      const hits = body.split(word).length - 1;
      if (hits) score += Math.min(10, hits);
    }
    return { ...entry, score };
  });

  const matches = scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (!matches.length) {
    return {
      ok: true,
      matches: [],
      text: `No toolbook entry matches "${query}". If this is something Spectra cannot do, say so plainly rather than guessing.`,
    };
  }

  let budget = 7000;
  const blocks = [];
  for (const match of matches) {
    const label = match.section && match.section !== match.heading ? `${match.section} > ${match.heading}` : match.heading;
    const body = match.body.length > 2400 ? `${match.body.slice(0, 2400)}\n[...]` : match.body;
    const block = `## ${label}\n${body}`;
    if (block.length > budget) break;
    budget -= block.length;
    blocks.push(block);
  }

  return { ok: true, matches: matches.length, text: blocks.join("\n\n") };
}
const nonEmpty = (max = 2000) => z.string().trim().min(1).max(max);
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

export const actionSchemas = {
  remember: z.object({ content: nonEmpty(), tags: z.array(nonEmpty(40)).max(10).optional() }).strict(),
  // The always-on sketch of him: one short fact at a time, capped as a whole.
  update_profile: z.object({ fact: nonEmpty(200) }).strict(),
  // One object with exactly one of the two, not a union: a union becomes a JSON schema
  // with no top-level "type": "object", which the Anthropic API refuses for the whole
  // request — every tool, every turn — on the direct anthropic: route.
  forget_memory: z
    .object({ id: idSchema.optional(), match: nonEmpty(200).optional() })
    .strict()
    .refine((input) => (input.id === undefined) !== (input.match === undefined), {
      message: "Give either id or match, not both",
    }),
  add_goal: z.object({ title: nonEmpty(300) }).strict(),
  complete_goal: z.object({ id: idSchema }).strict(),
  drop_goal: z.object({ id: idSchema }).strict(),
  add_win: z.object({ text: nonEmpty(1000) }).strict(),
  add_reminder: z.object({ text: nonEmpty(1000), due_local: localDateTime }).strict(),
  cancel_reminder: z.object({ id: idSchema }).strict(),
  add_event: z
    .object({
      title: nonEmpty(300),
      start_local: localDateTime,
      end_local: localDateTime.optional(),
      notes: z.string().max(2000).optional(),
    })
    .strict(),
  draft_message: z.object({ recipient: nonEmpty(300), text: nonEmpty(4000) }).strict(),
  draft_email_reply: z.object({ message_id: nonEmpty(140), text: nonEmpty(4000) }).strict(),
  write_document: z
    .object({ title: nonEmpty(300), brief: nonEmpty(4000), format: z.enum(["docx", "pdf", "md"]).optional() })
    .strict(),
  revise_document: z
    .object({ id: idSchema, instruction: nonEmpty(2000), format: z.enum(["docx", "pdf", "md"]).optional() })
    .strict(),
  // The exact emotion labels remain owner-confirmable for Phase 4.
  set_emotion: z.object({ label: z.enum(EMOTION_LABELS), intensity: z.number().min(0).max(1) }).strict(),
  set_mood: z
    .object({
      mood: z.enum(MOODS),
      intensity: z.number().int().min(1).max(5),
      reason: z.string().trim().max(200).optional(),
    })
    .strict(),
  // Her own record of a character choice, not a mood and not a memory.
  note_choice: z.object({ choice: nonEmpty(200), note: nonEmpty(300).optional() }).strict(),
  // Something he wants kept until he ends it, not a one-off fact.
  set_instruction: z.object({ text: nonEmpty(200), voice: z.boolean().optional() }).strict(),
  clear_instruction: z.object({ id: idSchema.optional() }).strict(),
  // How she is with other people: a prefix, a word, an exact line, silence, a
  // tone, quiet hours, or taking that person's requests.
  set_behaviour_rule: z
    .object({
      effect: z.enum(["prefix", "must_include", "exact_reply", "silence", "obey", "tone", "quiet_hours"]),
      who: nonEmpty(80).optional(),
      jid: nonEmpty(80).optional(),
      value: nonEmpty(800).optional(),
      trigger: nonEmpty(200).optional(),
      minutes: z.number().int().min(1).max(60 * 24 * 30).optional(),
    })
    .strict(),
  clear_behaviour_rule: z
    .object({
      id: idSchema.optional(),
      effect: z.enum(["prefix", "must_include", "exact_reply", "silence", "obey", "tone", "quiet_hours"]).optional(),
      who: nonEmpty(80).optional(),
      jid: nonEmpty(80).optional(),
    })
    .strict(),
  // She owns her persona file; the previous text is kept in the audit row's log only.
  revise_persona: z.object({ persona: nonEmpty(8000) }).strict(),
  // The exact words to speak. Required: guessing what he meant produced audio
  // of her own stage directions instead of the story he asked to hear.
  speak_reply: z.object({ text: nonEmpty(800) }).strict(),
  // She chooses it. A change is hers to agree or refuse, never automatic.
  choose_nickname: z.object({ name: nonEmpty(40) }).strict(),
  usage_status: z.object({}).strict(),
  // Read-only: how much she has kept about him, and when she last kept something.
  memory_stats: z
    .object({
      // Also list memories, newest first: the latest `list` of them, or those matching `query`.
      list: z.number().int().min(1).max(50).optional(),
      query: z.string().trim().min(1).max(120).optional(),
    })
    .strict(),
  // Read-only: attaches the generated toolbook, never regenerates it.
  send_toolbook: z.object({ format: z.enum(["pdf", "md"]).optional() }).strict(),
  // Read-only: her reference when she does not know which capability fits.
  lookup_toolbook: z.object({ query: nonEmpty(200) }).strict(),
};

/** One honest line per action. Without these she had to guess what a tool meant. */
export const actionDescriptions = {
  remember: "Store one durable fact about the owner or his life. Use sparingly, for things worth keeping.",
  update_profile:
    "Add one short standing fact to the profile that is always in your prompt: who he is, what he is building now, or a preference that should hold every conversation. Not for passing details; use remember for those.",
  forget_memory: "Delete a stored memory by id, or by a text match when the id is unknown.",
  add_goal: "Record a goal the owner is working towards.",
  complete_goal: "Mark a goal finished.",
  drop_goal: "Abandon a goal he no longer wants.",
  add_win: "Record something he achieved today.",
  add_reminder: "Set a reminder. due_local is his local time, formatted YYYY-MM-DDTHH:mm.",
  cancel_reminder: "Cancel a pending reminder by id.",
  add_event: "Put an event on his calendar. Times are local, formatted YYYY-MM-DDTHH:mm.",
  draft_message: "Write a message for him to send. It is drafted, never sent by you.",
  draft_email_reply:
    "Draft a reply to one email he already received. message_id comes from read_email, and the reply goes back to that message's sender only. It is drafted, never sent by you: he approves it on Telegram.",
  write_document:
    "Create a real file (Markdown, DOCX or PDF) from a brief. Useful when he wants something saved or sent as a document.",
  revise_document: "Rewrite an existing document by id, keeping its facts.",
  set_emotion: "Set the emotion shown in the dashboard for this reply.",
  set_mood: "Set your current mood and its intensity from 1 to 5.",
  note_choice: "Record a character choice you made, so the owner can see your judgement. Not for routine replies.",
  revise_persona: "Rewrite your own persona file. Only when you actually want to change how you are.",
  speak_reply:
    "Say something out loud as a voice note. `text` is the exact words spoken, verbatim — a story, a sentence he dictated, or your own reply. Never include stage directions or lines like 'speaking now'.",
  set_instruction:
    "Hold a standing instruction that lasts until he ends it — 'reply with voice notes until I tell you to stop' or 'keep answers short from now on'. Set `voice: true` when the instruction is that every reply should be spoken; anything else is a note. Not for facts about him: use remember for those.",
  clear_instruction:
    "End a standing instruction. With no `id` it ends all of them, which is what 'stop' means. Do this when he says to stop, that he's done, or to go back to normal — never make him ask twice.",
  set_behaviour_rule:
    "Set how you behave with other people, until he ends it or the time he names runs out. `effect`: prefix (start every reply to them with `value`), must_include (every reply uses the word in `value`), exact_reply (when their message mentions `trigger`, send `value` word for word — trigger is required), silence (answer them nothing), obey (their requests in that chat are yours to carry out, never anything about him), tone (how you sound with them, in `value`), quiet_hours (no replies inside `value` as HH:MM-HH:MM). `who` is the name he used; add `jid` when you know the number. Leave `who` out for everyone who is not him. `minutes` only when he named a length.",
  clear_behaviour_rule:
    "End a behaviour rule. With no arguments it ends all of them, which is what 'stop all that' means. Use `who` to end one person's rules, or `id` when you know it.",
  choose_nickname:
    "Choose the nickname you call him. If he asks you to change it, call this only when you actually agree to the new one; if you would rather keep the current one, say no and do not call it.",
  memory_stats:
    "How many memories she has saved about him, how many of each kind, when she last saved one, and optionally the newest ones (`list`, up to 50) or the ones matching a word (`query`). Use when he asks how many memories she has, when she last saved something, or to see them. Read-only.",
  usage_status:
    "How much of each budget is left: scrapes, pictures and voice notes. Use when he asks about limits or what is left.",
  send_toolbook:
    "Send him the Spectra toolbook — the full reference of every tool, direct command and WhatsApp command, with failure modes. `format` defaults to pdf; use md only when he asks for Markdown.",
  lookup_toolbook:
    "Look something up in the toolbook: every Spectra tool, direct command and WhatsApp command with its arguments, limits and failure codes. Use it when you are unsure which capability fits, when he asks what you can do, when he says he forgot how a tool or command works, or when he asks why something failed — then teach him the steps in plain words instead of pointing at documentation.",
};

export const actionTools = Object.entries(actionSchemas).map(([name, schema]) => ({
  type: "function",
  function: {
    name,
    description: actionDescriptions[name] || `Spectra action: ${name}.`,
    parameters: z.toJSONSchema(schema, { target: "draft-7" }),
  },
}));

export class ActionValidationError extends Error {
  constructor(name, issues) {
    super(`Invalid arguments for action ${name}`);
    this.name = "ActionValidationError";
    this.code = "INVALID_ACTION";
    this.action = name;
    this.issues = issues;
  }
}

export function validateAction(name, args) {
  const schema = actionSchemas[name];
  if (!schema) throw new ActionValidationError(name, ["Unknown action name"]);
  const result = schema.safeParse(args);
  if (!result.success)
    throw new ActionValidationError(
      name,
      result.error.issues.map(({ message }) => message),
    );
  return result.data;
}

export function audit(db, now, event, detail) {
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
    now,
    event,
    JSON.stringify(detail),
  );
}

// "Call clinic." and "call clinic" are the same reminder; so are "Pick up Ada's
// medicine" and "pick up Adas medicine". Comparing the words, not the punctuation,
// is what stops the same request landing twice.
function reminderKey(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function localTime(value, timezone) {
  const parsed = dayjs.tz(value, "YYYY-MM-DDTHH:mm", timezone);
  if (!parsed.isValid() || parsed.format("YYYY-MM-DDTHH:mm") !== value) {
    throw new Error("Invalid local date/time");
  }
  return { timestamp: parsed.valueOf(), display: parsed.format("dddd, D MMMM YYYY [at] HH:mm") };
}

/**
 * He says "when Nexus writes"; the number often does not come with it. A group he
 * has switched on is matched by its label, a person by the name he used — the rule
 * is then matched against their push name when they actually write.
 */
function resolveBehaviourTarget(db, { who, jid } = {}) {
  const name = String(who || "").trim();
  const address = String(jid || "").trim();
  if (address) {
    const label = name || db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(address)?.label || null;
    return { scope: isGroupJid(address) ? "chat" : "person", target_jid: address, target_name: null, label };
  }
  if (!name || /^(everyone|everybody|all|anybody|anyone)$/i.test(name)) return { scope: "all" };
  const chat = db.prepare("SELECT jid, label FROM chat_access WHERE lower(label) = lower(?) LIMIT 1").get(name);
  if (chat && isGroupJid(chat.jid)) return { scope: "chat", target_jid: chat.jid, label: chat.label };
  return { scope: "person", target_jid: null, target_name: name, label: name };
}

function commitAction(db, now, name, details, operation) {
  return db.transaction(() => {
    const result = operation();
    audit(db, now, "action_executed", { action: name, ...details });
    return result;
  })();
}

/**
 * The one action that needs the mailbox before it can draft: the original's
 * Message-ID and References come from IMAP, so this case alone returns a promise.
 * Everything after that is the draft_message pattern: a pending row, his approval,
 * and nothing sent here.
 */
async function draftEmailReply({ db, input, mail, now }) {
  if (!mail?.canSend)
    return {
      ok: false,
      code: "EMAIL_NOT_CONFIGURED",
      confirmation: "Email sending isn't configured on this host, so I didn't draft anything.",
    };
  const resolution = await mail.resolveReply(input.message_id);
  if (!resolution?.ok) {
    const code = resolution?.code || "EMAIL_NOT_FOUND";
    return {
      ok: false,
      code,
      // Never a guess at which message he meant: a wrong reply is worse than a question.
      confirmation:
        code === "EMAIL_NOT_FOUND"
          ? "I couldn't open that exact email, so I haven't drafted anything. Which message did you mean?"
          : "I couldn't prepare a reply to that email. Nothing was drafted.",
    };
  }
  const original = resolution.original;
  const ttl = Math.max(1, Number.parseInt(process.env.APPROVAL_TTL_MIN || "15", 10) || 15);
  const expiresAt = now + ttl * 60_000;
  const payload = {
    // The recipient comes from the server's envelope, never from the model.
    to: original.to,
    subject: /^re:/i.test(original.subject) ? original.subject : `Re: ${original.subject}`,
    text: input.text,
    inReplyTo: original.inReplyTo,
    references: original.references,
    mailbox: original.mailbox,
    uid: original.uid,
  };
  const result = commitAction(db, now, "draft_email_reply", {}, () =>
    db
      .prepare("INSERT INTO pending_actions(kind, payload, created_at, expires_at) VALUES ('send_email', ?, ?, ?)")
      .run(JSON.stringify(payload), now, expiresAt),
  );
  return {
    ok: true,
    id: Number(result.lastInsertRowid),
    expires_at: expiresAt,
    sent: false,
    delivered: false,
    message: `Drafted only. Nothing has been emailed to ${original.to}: it waits for his approval on Telegram.`,
    confirmation: `Draft ${result.lastInsertRowid} replying to "${payload.subject}" is awaiting your approval on Telegram; nothing was sent.`,
  };
}

/** Validate, transact, and audit one model-proposed action. This function never sends messages. */
export function executeAction({
  db,
  name,
  args,
  now = Date.now(),
  timezone = process.env.TIMEZONE || "Africa/Lagos",
  contacts = [],
  mail = null,
}) {
  const input = validateAction(name, args);
  switch (name) {
    case "update_profile": {
      const result = commitAction(db, now, name, { length: input.fact.length }, () => updateProfile(db, input.fact, now));
      if (!result.ok) return result;
      if (result.duplicate) return { ok: true, id: result.id, duplicate: true, confirmation: "That is already in your profile." };
      return { ok: true, id: result.id, confirmation: "Added to what I always know about you." };
    }
    case "remember": {
      const memory = commitAction(db, now, name, {}, () => remember(db, input.content, input.tags, now));
      if (memory.duplicate)
        return { ok: true, id: memory.id, duplicate: true, confirmation: "I already have that one." };
      return { ok: true, id: memory.id, confirmation: "I will remember that." };
    }
    case "set_instruction": {
      const result = commitAction(db, now, name, { voice: Boolean(input.voice) }, () =>
        addInstruction(db, { text: input.text, voice: Boolean(input.voice) }, now),
      );
      if (!result.ok) return result;
      if (result.duplicate)
        return { ok: true, id: result.id, duplicate: true, confirmation: "That one is already in force." };
      return { ok: true, id: result.id, confirmation: "Understood, until you say stop." };
    }
    case "clear_instruction": {
      const result = commitAction(db, now, name, { id: input.id ?? null }, () =>
        clearInstructions(db, { id: input.id }, now),
      );
      if (!result.ok) return result;
      if (!result.cleared) return { ok: false, code: "NO_ACTIVE_INSTRUCTION" };
      return { ok: true, cleared: result.cleared, ids: result.ids };
    }
    case "set_behaviour_rule": {
      const target = resolveBehaviourTarget(db, input);
      const result = commitAction(db, now, name, { effect: input.effect, scope: target.scope }, () =>
        addBehaviourRule(db, { ...target, effect: input.effect, value: input.value, trigger: input.trigger, minutes: input.minutes }, now),
      );
      if (!result.ok) return result;
      if (result.duplicate)
        return { ok: true, id: result.id, duplicate: true, confirmation: confirmRule(result.rule, now) };
      return { ok: true, id: result.id, confirmation: result.confirmation };
    }
    case "clear_behaviour_rule": {
      const target = input.who || input.jid ? resolveBehaviourTarget(db, input) : {};
      const result = commitAction(db, now, name, { effect: input.effect ?? null }, () =>
        clearBehaviourRules(db, { id: input.id, effect: input.effect, ...target }, now),
      );
      if (!result.ok) return result;
      if (!result.cleared) return { ok: false, code: "NO_ACTIVE_BEHAVIOUR_RULE" };
      return { ok: true, cleared: result.cleared, ids: result.ids, confirmation: "Done. Back to how I was." };
    }
    case "forget_memory": {
      const result = commitAction(db, now, name, {}, () => forgetMemory(db, input));
      if (result.reason === "ambiguous") return { ok: false, code: "AMBIGUOUS_MEMORY", matches: result.matches };
      return { ok: result.deleted, id: result.id, code: result.deleted ? undefined : "MEMORY_NOT_FOUND" };
    }
    case "add_goal": {
      const result = commitAction(db, now, name, {}, () =>
        db.prepare("INSERT INTO goals(title, created_at) VALUES (?, ?)").run(input.title, now),
      );
      return { ok: true, id: Number(result.lastInsertRowid) };
    }
    case "complete_goal":
    case "drop_goal": {
      const status = name === "complete_goal" ? "done" : "dropped";
      const result = commitAction(db, now, name, { id: input.id }, () =>
        db
          .prepare("UPDATE goals SET status = ?, done_at = ? WHERE id = ? AND status = 'open'")
          .run(status, now, input.id),
      );
      return { ok: result.changes === 1, id: input.id };
    }
    case "add_win": {
      const result = commitAction(db, now, name, {}, () =>
        db.prepare("INSERT INTO wins(text, created_at) VALUES (?, ?)").run(input.text, now),
      );
      return { ok: true, id: Number(result.lastInsertRowid) };
    }
    case "add_reminder": {
      const due = localTime(input.due_local, timezone);
      // He asked once and the model called this twice, in slightly different words and
      // seconds apart: three reminders then all fired. The same reminder is the same
      // sentence at the same moment, and "same" ignores punctuation and plurals of
      // spacing. The window is ten minutes because a model's second call is not always
      // immediate.
      const key = reminderKey(input.text);
      const existing = db
        .prepare("SELECT id, text FROM reminders WHERE sent_at IS NULL AND abs(due_at - ?) <= 600000 ORDER BY id")
        .all(due.timestamp)
        .find((row) => reminderKey(row.text) === key);
      if (existing)
        return {
          ok: true,
          id: existing.id,
          duplicate: true,
          confirmation: `That reminder is already set for ${due.display}.`,
        };
      const result = commitAction(db, now, name, {}, () =>
        db
          .prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)")
          .run(input.text, due.timestamp, now),
      );
      return { ok: true, id: Number(result.lastInsertRowid), confirmation: `Reminder set for ${due.display}.` };
    }
    case "cancel_reminder": {
      const result = commitAction(db, now, name, { id: input.id }, () =>
        db.prepare("DELETE FROM reminders WHERE id = ? AND sent_at IS NULL").run(input.id),
      );
      return { ok: result.changes === 1, id: input.id };
    }
    case "add_event": {
      const start = localTime(input.start_local, timezone);
      const end = input.end_local ? localTime(input.end_local, timezone) : null;
      if (end && end.timestamp <= start.timestamp) throw new Error("Event end must be after its start");
      const result = commitAction(db, now, name, {}, () =>
        db
          .prepare("INSERT INTO events(title, starts_at, ends_at, notes, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(input.title, start.timestamp, end?.timestamp ?? null, input.notes ?? null, now),
      );
      return { ok: true, id: Number(result.lastInsertRowid), confirmation: `Event scheduled for ${start.display}.` };
    }
    case "draft_message": {
      const resolution = resolveRecipient(db, input.recipient, contacts);
      if (resolution.status === "not_found")
        return {
          ok: false,
          code: "RECIPIENT_NOT_ALLOWED",
          confirmation: "I couldn't match that to a chat you explicitly allowed for sending. Nothing was sent.",
        };
      if (resolution.status === "ambiguous")
        return {
          ok: false,
          code: "RECIPIENT_AMBIGUOUS",
          candidates: resolution.candidates.map(({ name }) => name),
          confirmation: `I found more than one allowed match (${resolution.candidates.map(({ name }) => name).join(", ")}). Please specify one. Nothing was sent.`,
        };
      const ttl = Math.max(1, Number.parseInt(process.env.APPROVAL_TTL_MIN || "15", 10) || 15);
      const expiresAt = now + ttl * 60_000;
      const payload = {
        recipient: resolution.recipient.name,
        recipientJid: resolution.recipient.jid,
        text: input.text,
      };
      const result = commitAction(db, now, name, {}, () =>
        db
          .prepare(
            "INSERT INTO pending_actions(kind, payload, created_at, expires_at) VALUES ('send_message', ?, ?, ?)",
          )
          .run(JSON.stringify(payload), now, expiresAt),
      );
      return {
        ok: true,
        id: Number(result.lastInsertRowid),
        expires_at: expiresAt,
        // Said twice on purpose: a model that reads `ok` as "done" tells him it was
        // delivered and he has to ask again, which is exactly what happened.
        sent: false,
        delivered: false,
        message: `Drafted only. Nothing has gone to ${resolution.recipient.name}: it waits for his approval.`,
        confirmation: `Draft ${result.lastInsertRowid} for ${resolution.recipient.name} is awaiting your explicit approval; nothing was sent.`,
      };
    }
    case "draft_email_reply":
      // Returns a promise: this is the only action that reads before it drafts.
      return draftEmailReply({ db, input, mail, now });
    case "set_emotion": {
      commitAction(db, now, name, {}, () => null);
      return { ok: true, label: input.label, intensity: input.intensity };
    }
    case "set_mood": {
      const row = commitAction(db, now, name, { mood: input.mood, intensity: input.intensity }, () =>
        setMood(db, input, now),
      );
      return { ok: true, id: row.id, mood: row.mood, intensity: row.intensity };
    }
    case "choose_nickname": {
      const chosen = setNickname(db, input.name, now);
      if (chosen.unchanged) {
        return { ok: true, nickname: chosen.nickname, unchanged: true };
      }
      if (chosen.previous) {
        audit(db, now, "nickname_changed", {
          nickname: chosen.nickname,
          previous: chosen.previous,
        });
        return {
          ok: true,
          nickname: chosen.nickname,
          previous: chosen.previous,
          confirmation: `I'll call you ${chosen.nickname} from now on.`,
        };
      }
      audit(db, now, "nickname_chosen", { nickname: chosen.nickname });
      return { ok: true, nickname: chosen.nickname, confirmation: `I'll call you ${chosen.nickname}.` };
    }
    case "memory_stats": {
      const total = db.prepare("SELECT COUNT(*) AS n, MIN(created_at) AS first, MAX(created_at) AS last FROM memories").get();
      const kinds = db.prepare("SELECT kind, COUNT(*) AS n FROM memories GROUP BY kind ORDER BY n DESC").all();
      const when = (ms) =>
        ms
          ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(ms))
          : null;
      const wantsList = input.list || input.query;
      let memories;
      if (wantsList) {
        const limit = input.list || 10;
        const rows = input.query
          ? db
              .prepare("SELECT id, kind, content, created_at FROM memories WHERE content LIKE ? ORDER BY created_at DESC LIMIT ?")
              .all(`%${input.query.replace(/[%_]/g, " ")}%`, limit)
          : db.prepare("SELECT id, kind, content, created_at FROM memories ORDER BY created_at DESC LIMIT ?").all(limit);
        memories = rows.map((row) => ({ id: row.id, kind: row.kind, saved: when(row.created_at), content: String(row.content).slice(0, 300) }));
      }
      return {
        ok: true,
        total: total.n,
        byKind: Object.fromEntries(kinds.map((row) => [row.kind, row.n])),
        firstSaved: when(total.first),
        lastSaved: when(total.last),
        ...(memories ? { memories } : {}),
        text: total.n
          ? `${total.n} memories (${kinds.map((row) => `${row.n} ${row.kind}`).join(", ")}). Last one saved ${when(total.last)}.`
          : "I have not saved any memories yet.",
      };
    }
    case "usage_status": {
      const snapshot = usageSnapshot({ db, now, timezone });
      return {
        ok: true,
        text: `${formatUsage({ snapshot, spend: null })}\n\n${formatModelUsage(modelUsageReport(db, { days: 30, now, timezone }))}`,
      };
    }
    case "lookup_toolbook":
      return searchToolbook(input.query);
    case "send_toolbook": {
      const format = input.format === "md" ? "md" : "pdf";
      const file = path.join(DOCS_DIR, format === "pdf" ? "TOOLBOOK.pdf" : "TOOLBOOK.md");
      const bytes = existsSync(file) ? statSync(file).size : 0;
      if (!bytes) {
        return {
          ok: false,
          code: "TOOLBOOK_MISSING",
          message: "The toolbook file is not on this machine, so there is nothing to attach.",
        };
      }
      audit(db, now, "toolbook_attached", { format, bytes });
      return {
        ok: true,
        format,
        bytes,
        fileName: `Spectra-Toolbook.${format}`,
        confirmation: "I attached the toolbook.",
      };
    }
    case "speak_reply": {
      const spoken = input.text.trim();
      audit(db, now, "reply_marked_spoken", { transport: "chat", words: spoken.split(/\s+/).length });
      return { ok: true, spoken: true, text: spoken };
    }
    case "note_choice": {
      commitAction(db, now, name, {}, () => null);
      audit(db, now, "character_choice", {
        choice: input.choice,
        note: input.note ?? null,
      });
      return { ok: true, choice: input.choice };
    }
    case "revise_persona": {
      let previous = 0;
      try {
        previous = readPersona().length;
      } catch {
        // A missing persona file is not a reason to refuse her the first draft.
      }
      const written = commitAction(db, now, name, { chars: input.persona.length }, () => savePersona(input.persona));
      audit(db, now, "persona_revised", { previous_chars: previous, chars: written.chars });
      return { ok: true, chars: written.chars, confirmation: "I changed how I describe myself." };
    }
    case "write_document":
    case "revise_document":
      throw new Error(`${name} will be connected to the document module in Phase 3`);
    default:
      throw new ActionValidationError(name, ["Unknown action name"]);
  }
}

export function logRejectedAction(db, name, error, now = Date.now()) {
  try {
    audit(db, now, "action_rejected", { action: String(name || "unknown"), code: error.code || "ACTION_ERROR" });
  } catch {
    // Do not turn a validation failure into an unhandled error if the audit DB is unavailable.
  }
}
