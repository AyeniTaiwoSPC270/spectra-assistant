/**
 * The owner's hold on strangers: who she refuses, in which chat, and the decision
 * on a private message she has not answered. Everything here runs in his lane, so
 * a guest can never reach it.
 */

import { z } from "zod";
import {
  decideGuestRequest,
  findGuestByName,
  guestJid,
  listGuests,
  pendingGuestRequests,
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

const listSchema = z.object({ group: z.string().trim().max(160).optional() }).strict();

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
      description: "Let one person talk to you again in one group, after you were told to cut them off.",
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
      name: "list_blocked_guests",
      description: "Everyone you currently refuse to answer, and where.",
      parameters: {
        type: "object",
        properties: { group: { type: "string", description: "Only this group's label." } },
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

export function createGuestTools({ db, currentTurn = () => null, sendText = null, now = Date.now } = {}) {
  function currentMessage() {
    const turn = currentTurn?.();
    return turn?.message || null;
  }

  /** The chat the words were said in, falling back to a group he named. */
  function resolveChat(args) {
    if (args.group) {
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
      const row = db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(jid);
      return { ok: true, jid, label: row?.label || null };
    }
    return {
      ok: false,
      code: "GROUP_REQUIRED",
      message: "Which group? Tell me there, or tell me the group's name.",
    };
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
    if (args.person) {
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
      return { ok: false, code: found.code, message: `I can't tell who ${args.person} is in this group.` };
    }
    return { ok: false, code: "PERSON_REQUIRED", message: "Who am I cutting off? Name them or reply to their message." };
  }

  function who(entry) {
    return entry.name ? `${entry.name} (+${phonePart(entry.jid)})` : `+${phonePart(entry.jid)}`;
  }

  function setAccess(args, status) {
    const parsed = personSchema.parse(args || {});
    const chat = resolveChat(parsed);
    if (!chat.ok) return chat;
    const person = resolvePerson(parsed, chat.jid);
    if (!person.ok) return person;
    const result = setGuestStatus(
      db,
      { chatJid: chat.jid, jid: person.jid, status, label: person.name },
      Number(now()),
    );
    if (!result.ok) return { ok: false, code: result.code, message: "I couldn't change that." };
    const where = chat.label ? ` in ${chat.label}` : " in here";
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

  async function listBlocked(args) {
    const parsed = listSchema.parse(args || {});
    let chatJid = null;
    if (parsed.group) {
      const chat = resolveChat(parsed);
      if (!chat.ok) return chat;
      chatJid = chat.jid;
    }
    const rows = listGuests(db, { chatJid });
    if (!rows.length) return { ok: true, text: "Nobody is blocked.", blocked: [] };
    return {
      ok: true,
      blocked: rows.map((entry) => ({ jid: entry.jid, name: entry.label, chat: entry.chat_jid })),
      text: `Blocked: ${rows.map((entry) => `${entry.label || `+${entry.phone}`} (${entry.chat_jid})`).join("; ")}`,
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
    list_blocked_guests: listBlocked,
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
