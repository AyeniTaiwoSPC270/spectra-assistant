/**
 * The owner's hold on strangers: who she refuses, in which chat, and the decision
 * on a private message she has not answered. Everything here runs in his lane, so
 * a guest can never reach it.
 */

import { z } from "zod";
import {
  decideGuestRequest,
  findGuestByName,
  guestChatsFor,
  guestJid,
  listGuests,
  pendingGuestRequests,
  recentGuestMessages,
  setGuestStatus,
} from "./guestAccess.js";
import { phonePart } from "./ownerIdentity.js";

const personSchema = z
  .object({
    person: z.string().trim().max(120).optional(),
    group: z.string().trim().max(160).optional(),
  })
  .strict();

const requestSchema = z
  .object({
    decision: z.enum(["allow", "block"]),
    id: z.coerce.number().int().positive().optional(),
    reply: z.string().trim().max(2000).optional(),
  })
  .strict();

const listSchema = z
  .object({
    group: z.string().trim().max(160).optional(),
    status: z.enum(["allowed", "blocked"]).optional(),
  })
  .strict();

const inboxSchema = z
  .object({
    group: z.string().trim().max(160).optional(),
    person: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();

const definitions = [
  {
    type: "function",
    function: {
      name: "block_guest",
      description:
        "Stop answering one person who is not the owner, in one group only. Use when he tells you to cut somebody off. Replying to that person's message is the surest way to name them; otherwise give their number, or their name as it appears in the group.",
      parameters: {
        type: "object",
        properties: {
          person: { type: "string", description: "Their number, or their name as it appears in the group." },
          group: { type: "string", description: "The group's label, when he is not asking from inside it." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "unblock_guest",
      description:
        "Let one person talk to you again, after you were told to cut them off. He can say it plainly — 'unblock him' — when only one person is on record; otherwise give their number or their name.",
      parameters: {
        type: "object",
        properties: {
          person: { type: "string", description: "Their number, or their name as it appears in the group." },
          group: { type: "string", description: "The group's label, when he is not asking from inside it." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_groups",
      description:
        "The groups you are switched on in, with their labels. Use when he asks which groups you are in or which ones you are allowed to speak in.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "list_guests",
      description:
        "Everyone he has decided about, allowed or blocked, and the group each decision applies to. Use when he asks who you are allowed to answer or who you refuse.",
      parameters: {
        type: "object",
        properties: {
          group: { type: "string", description: "Only this group's label." },
          status: { type: "string", enum: ["allowed", "blocked"], description: "Only people in this state." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_guest_messages",
      description:
        "What people other than him have said to you lately — the words, who said them, and where. Use when he asks who has been messaging you, what somebody said, or wants to see a chat before deciding to block anyone.",
      parameters: {
        type: "object",
        properties: {
          group: { type: "string", description: "Only what was said in this group." },
          person: { type: "string", description: "Only this one person: their number, or their name." },
          limit: { type: "number", description: "How many messages, up to 50. Defaults to 20." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "answer_guest_request",
      description:
        "Decide on a private message from someone who is not the owner: allow it (which sends the answer you drafted, or the reply you give here) or block them. Use only after he has told you which.",
      parameters: {
        type: "object",
        properties: {
          decision: { type: "string", enum: ["allow", "block"] },
          id: { type: "number", description: "The request number from the report, when there is more than one." },
          reply: { type: "string", description: "What to send instead of your draft, when he tells you to say something else." },
        },
        required: ["decision"],
        additionalProperties: false,
      },
    },
  },
];

const pronounPattern = /^(him|her|them|he|she|they|that (guy|person|one)|the (guy|person|one))$/i;
const privatePattern = /^(private|private chat|pm|dm|direct|direct message|private message)s?$/i;

/** "unblock him" is a direction, not a name: the person is whoever he decided about last. */
function notAName(text) {
  const said = String(text || "").trim();
  return !said || pronounPattern.test(said);
}

function contextOf(message) {
  const body = message?.message || {};
  return (
    body.extendedTextMessage?.contextInfo ||
    body.imageMessage?.contextInfo ||
    body.videoMessage?.contextInfo ||
    body.documentMessage?.contextInfo ||
    body.audioMessage?.contextInfo ||
    null
  );
}

export function createGuestTools({ db, currentTurn = () => null, sendText = null, timezone = "Africa/Lagos", now = Date.now } = {}) {
  function currentMessage() {
    const turn = currentTurn?.();
    return turn?.message || null;
  }

  function labelOf(chatJid) {
    if (!chatJid) return null;
    return db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(chatJid)?.label || null;
  }

  /**
   * The chat the words were said in, falling back to a group he named, and then to
   * the only chat where he has already decided about this person — a block made in a
   * private chat must be liftable without him remembering a group name.
   */
  function decidedChats() {
    return db
      .prepare(
        `SELECT guest_access.chat_jid,
                MAX(chat_access.label) AS chat_label,
                MAX(guest_access.updated_at) AS last_seen
           FROM guest_access LEFT JOIN chat_access ON chat_access.jid = guest_access.chat_jid
          GROUP BY guest_access.chat_jid
          ORDER BY last_seen DESC`,
      )
      .all();
  }

  function resolveChat(args, personHint = null) {
    const named = String(args.group || "").trim();
    // An id he read off a screen somewhere is still a place, not a group name.
    if (named.includes("@")) {
      const row = db.prepare("SELECT jid, label FROM chat_access WHERE jid = ?").get(named);
      if (row) return { ok: true, jid: row.jid, label: row.label };
      const decided = db.prepare("SELECT chat_jid FROM guest_access WHERE chat_jid = ? LIMIT 1").get(named);
      if (decided) return { ok: true, jid: decided.chat_jid, label: labelOf(decided.chat_jid) };
      return { ok: false, code: "GROUP_UNKNOWN", message: "I have no chat by that id." };
    }
    if (args.group && !privatePattern.test(named)) {
      const row = db
        .prepare("SELECT jid, label FROM chat_access WHERE lower(label) = lower(?) LIMIT 1")
        .get(args.group);
      if (row) return { ok: true, jid: row.jid, label: row.label };
      const loose = db
        .prepare("SELECT jid, label FROM chat_access WHERE lower(label) LIKE lower(?) LIMIT 1")
        .get(`%${args.group}%`);
      if (loose) return { ok: true, jid: loose.jid, label: loose.label };
      return { ok: false, code: "GROUP_UNKNOWN", message: `I have no group called ${args.group}.` };
    }
    const jid = currentMessage()?.key?.remoteJid;
    if (typeof jid === "string" && jid.endsWith("@g.us")) {
      return { ok: true, jid, label: labelOf(jid) };
    }
    const forPerson = personHint ? guestChatsFor(db, personHint) : [];
    const chats = forPerson.length ? forPerson : decidedChats();
    if (chats.length === 1) return { ok: true, jid: chats[0].chat_jid, label: chats[0].chat_label };
    if (chats.length > 1) {
      const where = chats.map((entry) => entry.chat_label || "a private chat").join(", ");
      return { ok: false, code: "GROUP_REQUIRED", message: `More than one place: ${where}. Which one?` };
    }
    return {
      ok: false,
      code: "GROUP_REQUIRED",
      message: "Which group? Tell me there, or tell me the group's name.",
    };
  }

  function decidedIn(chatJid) {
    return db.prepare("SELECT jid, label FROM guest_access WHERE chat_jid = ?").all(chatJid);
  }

  function saidMatches(label, said) {
    const left = String(label || "").trim().toLowerCase();
    const right = String(said || "").trim().toLowerCase();
    return Boolean(left && right) && (left === right || left.includes(right) || right.includes(left));
  }

  function nameOf(chatJid, jid) {
    const row = db
      .prepare("SELECT sender_name FROM chat_log WHERE jid = ? AND sender = ? AND sender_name IS NOT NULL ORDER BY ts DESC LIMIT 1")
      .get(chatJid, jid);
    return row?.sender_name || null;
  }

  /**
   * Who he means: a number said out loud, the message he replied to, or a name
   * already used in that group. Anything less than certain is a question, never a
   * guess — refusing the wrong person is worse than asking.
   */
  function resolvePerson(args, chatJid) {
    const numeric = String(args.person || "").replace(/[^0-9]/g, "");
    if (numeric.length >= 7) {
      const jid = guestJid(numeric);
      if (jid) return { ok: true, jid, name: nameOf(chatJid, jid) };
    }
    const repliedTo = guestJid(contextOf(currentMessage())?.participant);
    if (repliedTo) return { ok: true, jid: repliedTo, name: nameOf(chatJid, repliedTo) };
    if (!notAName(args.person)) {
      const found = findGuestByName(db, { name: args.person, chatJid });
      if (found.ok) return { ok: true, jid: found.jid, name: found.name };
      if (found.code === "PERSON_AMBIGUOUS")
        return {
          ok: false,
          code: found.code,
          message: `More than one: ${found.matches
            .map((entry) => `${entry.name || "unnamed"} (+${phonePart(entry.jid)})`)
            .join(", ")}. Which one?`,
        };
      // He may be naming somebody she has already refused in a chat with no
      // messages of theirs to learn a name from — the decision holds that name.
      const recorded = decidedIn(chatJid).find((entry) => saidMatches(entry.label, args.person));
      if (recorded) return { ok: true, jid: recorded.jid, name: recorded.label };
    }
    // "unblock him": with one person on record in this chat, that is who he means.
    const decided = decidedIn(chatJid);
    if (decided.length === 1) return { ok: true, jid: decided[0].jid, name: decided[0].label };
    if (decided.length > 1)
      return {
        ok: false,
        code: "PERSON_AMBIGUOUS",
        message: `More than one here: ${decided.map((entry) => who(entry)).join(", ")}. Which one?`,
      };
    return { ok: false, code: "PERSON_REQUIRED", message: "Who am I cutting off? Name them or reply to their message." };
  }

  // A name is what he recognises; a privacy id printed as a phone number is not.
  function who(entry) {
    return entry.name ? entry.name : `+${phonePart(entry.jid)}`;
  }

  /** Who he means, before any group is known: a number he said, or the message he replied to. */
  function personHint(args) {
    const numeric = String(args?.person || "").replace(/[^0-9]/g, "");
    if (numeric.length >= 7) return guestJid(numeric);
    return guestJid(contextOf(currentMessage())?.participant);
  }

  function setAccess(args, status) {
    const parsed = personSchema.parse(args || {});
    const chat = resolveChat(parsed, personHint(parsed));
    if (!chat.ok) return chat;
    const person = resolvePerson(parsed, chat.jid);
    if (!person.ok) return person;
    const result = setGuestStatus(
      db,
      { chatJid: chat.jid, jid: person.jid, status, label: person.name },
      Number(now()),
    );
    if (!result.ok) return { ok: false, code: result.code, message: "I couldn't change that." };
    const where = chat.label
      ? ` in ${chat.label}`
      : String(chat.jid).endsWith("@g.us")
        ? " in that group"
        : " in that private chat";
    return {
      ok: true,
      jid: result.jid,
      chatJid: chat.jid,
      status,
      confirmation:
        status === "blocked"
          ? `Blocked ${who({ ...person, jid: result.jid })}${where}. They get one flat no from me and nothing after.`
          : `${who({ ...person, jid: result.jid })} can talk to me${where} again.`,
    };
  }

  async function blockGuest(args) {
    return setAccess(args, "blocked");
  }

  async function unblockGuest(args) {
    return setAccess(args, "allowed");
  }

  async function listGroups() {
    const rows = db.prepare("SELECT jid, label, can_read, can_send FROM chat_access ORDER BY label").all();
    if (!rows.length) return { ok: true, groups: [], text: "No group is switched on for me." };
    return {
      ok: true,
      groups: rows.map((entry) => ({ jid: entry.jid, label: entry.label, canRead: Boolean(entry.can_read) })),
      text: rows
        .map((entry) => `${entry.label || entry.jid} (${entry.can_read ? "reading and answering" : "not reading"})`)
        .join("; "),
    };
  }

  async function listDecided(args) {
    const parsed = listSchema.parse(args || {});
    let chatJid = null;
    if (parsed.group) {
      const chat = resolveChat(parsed);
      if (!chat.ok) return chat;
      chatJid = chat.jid;
    }
    const rows = listGuests(db, { chatJid, status: parsed.status || null });
    if (!rows.length) {
      return { ok: true, guests: [], text: parsed.status === "blocked" ? "Nobody is blocked." : "Nobody has been allowed or blocked yet." };
    }
    return {
      ok: true,
      // No raw ids: a privacy id read out as a phone number is not a name he knows.
      guests: rows.map((entry) => ({
        name: entry.label || `+${entry.phone}`,
        status: entry.status,
        where: entry.chat_label || "private chat",
      })),
      text: rows
        .map((entry) => `${entry.label || `+${entry.phone}`} — ${entry.status} — ${entry.chat_label || "private chat"}`)
        .join("; "),
    };
  }

  function whenSpoken(ts) {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone,
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(Number(ts) || Date.now()));
    } catch {
      return "";
    }
  }

  async function guestInbox(args) {
    const parsed = inboxSchema.parse(args || {});
    let chatJid = null;
    if (parsed.group) {
      const chat = resolveChat(parsed);
      if (!chat.ok) return chat;
      chatJid = chat.jid;
    }
    const digits = String(parsed.person || "").replace(/[^0-9]/g, "");
    const jid = digits.length >= 7 ? guestJid(digits) : null;
    let rows = recentGuestMessages(db, { chatJid, jid, limit: parsed.limit || 20 }).map((entry) => ({
      name: entry.decision_label || entry.chat_name || entry.request_name || "someone unnamed",
      text: entry.text,
      status: entry.status || null,
      where: entry.chat_label || "private chat",
      at: Number(entry.ts) || null,
      jid: entry.jid,
    }));
    if (parsed.person && !jid) rows = rows.filter((entry) => saidMatches(entry.name, parsed.person));
    if (!rows.length)
      return {
        ok: true,
        messages: [],
        text: parsed.person ? `Nothing from anyone by that name.` : "Nobody but you has messaged me yet.",
      };
    return {
      ok: true,
      messages: rows.map((entry) => ({ name: entry.name, text: entry.text, where: entry.where, status: entry.status, at: entry.at })),
      text: rows
        .map((entry) => {
          const said = entry.text.length > 200 ? `${entry.text.slice(0, 200)}…` : entry.text;
          const stand = entry.status ? ` — ${entry.status}` : "";
          return `${whenSpoken(entry.at)} — ${entry.name} in ${entry.where}${stand}: "${said}"`;
        })
        .join("\n"),
    };
  }

  async function answerRequest(args) {
    const parsed = requestSchema.parse(args || {});
    const pending = pendingGuestRequests(db);
    if (!pending.length) return { ok: false, code: "NO_PENDING_REQUEST", message: "Nobody is waiting on me." };
    const request = parsed.id ? pending.find((entry) => entry.id === parsed.id) : pending[pending.length - 1];
    if (!request) return { ok: false, code: "REQUEST_UNKNOWN", message: "I have no pending message with that number." };
    const decided = decideGuestRequest(
      db,
      { id: request.id, status: parsed.decision === "allow" ? "allowed" : "blocked" },
      Number(now()),
    );
    if (!decided.ok) return { ok: false, code: decided.code, message: "I couldn't settle that one." };
    if (parsed.decision === "block") {
      return {
        ok: true,
        id: request.id,
        status: "blocked",
        confirmation: `Blocked +${phonePart(request.jid)}. Not a word goes back to them.`,
      };
    }
    const body = String(parsed.reply || request.draft || "").trim();
    if (!body) return { ok: true, id: request.id, status: "allowed", confirmation: "Allowed, but I had nothing to send." };
    if (typeof sendText !== "function") return { ok: false, code: "NO_TRANSPORT", message: "I can't reach WhatsApp right now." };
    try {
      await sendText(request.chat_jid, body);
    } catch {
      return { ok: false, code: "SEND_FAILED", message: "That message didn't send. They are allowed, but they got nothing." };
    }
    return {
      ok: true,
      id: request.id,
      status: "allowed",
      confirmation: `Allowed +${phonePart(request.jid)} and sent it.`,
    };
  }

  const handlers = {
    block_guest: blockGuest,
    unblock_guest: unblockGuest,
    list_groups: listGroups,
    list_guests: listDecided,
    list_guest_messages: guestInbox,
    answer_guest_request: answerRequest,
  };

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.hasOwn(handlers, name),
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        return { ok: false, code: "TOOL_FAILED", message: "That didn't work." };
      }
    },
  };
}
