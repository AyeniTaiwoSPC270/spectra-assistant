/**
 * The owner's hold on strangers: who she refuses, in which chat, and the decision
 * on a private message she has not answered — plus the one place he can make her
 * speak in his place. Everything here runs in his lane, so a guest can never reach it.
 */

import { z } from "zod";
import {
  decideGuestRequest,
  findGuestByName,
  guestChatsFor,
  guestJid,
  lastOutboundTurn,
  listGuests,
  pendingGuestRequests,
  recentGuestMessages,
  rememberGuestTurn,
  setGuestStatus,
  threadWithPerson,
} from "./guestAccess.js";
import { forgetOwnMessage, lastOwnMessage, recordChatSpoken, recordOwnMessage } from "./chatAccess.js";
import { audit } from "./actions.js";
import { phonePart } from "./ownerIdentity.js";

// A model that repeats itself must not repeat the message: the same words to the
// same person inside this window are the same message, already delivered.
const DUPLICATE_WINDOW_MS = 120_000;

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

const deleteSchema = z
  .object({
    group: z.string().trim().max(160).optional(),
  })
  .strict();

const threadSchema = z
  .object({
    person: z.string().trim().min(1).max(120),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();

const chatSchema = z
  .object({
    group: z.string().trim().max(160).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

const postSchema = z
  .object({
    text: z.string().trim().min(1).max(4000),
    group: z.string().trim().max(160).optional(),
    person: z.string().trim().max(120).optional(),
    people: z.array(z.string().trim().min(1).max(120)).min(1).max(10).optional(),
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
        "The groups you are switched on in, with their labels — only groups you are still a member of. A group you left or were removed from is reported separately as left, never as one you are in. Use when he asks which groups you are in or which ones you are allowed to speak in.",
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
      name: "guest_thread",
      description:
        "Everything said between you and one person, both directions, oldest first — their messages and the ones you sent them. This is the only way to know what you actually sent somebody: when he asks 'what did you send him' or 'what did he say to you', call this first and answer from it. Never answer from memory or guess.",
      parameters: {
        type: "object",
        properties: {
          person: {
            type: "string",
            description: "The phone number, or a name you have on record for them.",
          },
          limit: { type: "number", description: "How many messages back to read, at most 50. Default 20." },
        },
        required: ["person"],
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
  {
    type: "function",
    function: {
      name: "read_chat",
      description:
        "The thread as it was actually said, oldest first: his messages, other people's, and your own — with who said it and when. Use it whenever he asks what was said earlier, in this group or in a chat you are allowed to read. Never answer that from the last few turns you happen to remember, and never from another chat's history.",
      parameters: {
        type: "object",
        properties: {
          group: { type: "string", description: "The group's label or id, when he is not asking from inside the chat he means." },
          limit: { type: "number", description: "How many messages back to read, up to 200. Default 50." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "post_message",
      description:
        "Say something in a chat for him, straight away, without asking first. Use when he tells you to speak in his place: 'tell them I'm coming', 'reply this', 'message 23480… that I'll call'. Whatever you quote here is sent back as a quote of the same message. Call it once per message: a second call with the same words is refused as a duplicate, so repeating it will not send again. The result returns the message exactly as it went out — quote that back, never a message you meant to send. Only he can ask this; nobody else ever can.",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "The exact words to send, already written the way they should appear in the chat.",
          },
          group: { type: "string", description: "The group's label, when he is not asking from inside it." },
          person: {
            type: "string",
            description: "A phone number, or somebody already on record, to send to privately instead of a group.",
          },
          people: {
            type: "array",
            items: { type: "string" },
            description:
              "Several people at once — numbers or names — when he names more than one. Use instead of person.",
          },
        },
        required: ["text"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_message",
      description:
        "Take a message down for everybody in the chat. When he tags a message ('delete this', 'remove that'), that is the one; with nothing tagged it is the last message you sent in this chat. You may delete anything you sent, and anybody's message in a group where you are an admin — WhatsApp refuses the rest, and you say what it said instead of claiming it worked. Quote back what was deleted.",
      parameters: {
        type: "object",
        properties: {
          group: { type: "string", description: "The group's label, when he is not asking from inside it." },
        },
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

export function createGuestTools({
  db,
  currentTurn = () => null,
  sendText = null,
  // Which groups she is actually still a member of, as WhatsApp reports it. Null
  // when membership cannot be read, so a stale row is never hidden on a guess.
  groupMembership = null,
  // Taking a message down, and what WhatsApp will allow her to take down.
  deleteMessage = null,
  isGroupAdmin = null,
  isOwnJid = null,
  timezone = "Africa/Lagos",
  now = Date.now,
} = {}) {
  function currentMessage() {
    const turn = currentTurn?.();
    return turn?.message || null;
  }

  function labelOf(chatJid) {
    if (!chatJid) return null;
    return db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(chatJid)?.label || null;
  }

  /**
   * A name, or a number when it really is one. WhatsApp's privacy id looks like a
   * phone number and reading it out as +187342681858110 tells him nothing true.
   */
  function describeJid(jid, name = null) {
    if (name) return name;
    const row = listGuests(db).find((entry) => entry.jid === jid || entry.chat_jid === jid);
    if (row?.label) return row.label;
    if (String(row?.chat_jid || jid).endsWith("@lid")) return "that chat";
    return `+${phonePart(jid)}`;
  }

  // What he calls a group is not what WhatsApp stores: labels arrive decorated
  // ("⛩️𝕋𝕙𝕖 𝔸𝕟𝕚𝕞𝕖 ℍ𝕒𝕧𝕖𝕟 ⛩️"), and he will say "the anime group". Comparing the
  // letters and digits only is the difference between acting and saying it does not exist.
  function foldLabel(text) {
    return String(text || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
  }

  const GENERIC_LABEL_WORDS = new Set(["the", "a", "an", "group", "groups", "chat", "gc", "gh", "of"]);

  function labelWords(text) {
    return String(text || "")
      .normalize("NFKC")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word && !GENERIC_LABEL_WORDS.has(word));
  }

  /** Every enabled group whose name fits what he said — more than one is his question. */
  function matchChats(said) {
    const rows = db.prepare("SELECT jid, label FROM chat_access WHERE label IS NOT NULL").all();
    const exact = rows.filter((row) => foldLabel(row.label) === foldLabel(said));
    if (exact.length) return exact;
    const words = labelWords(said);
    if (!words.length) return [];
    return rows.filter((row) => {
      const folded = foldLabel(row.label);
      return words.every((word) => folded.includes(word));
    });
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
      const matches = matchChats(named);
      if (matches.length === 1) return { ok: true, jid: matches[0].jid, label: matches[0].label };
      if (matches.length > 1)
        return {
          ok: false,
          code: "GROUP_REQUIRED",
          message: `More than one group fits that: ${matches.map((row) => row.label).join(", ")}. Which one?`,
        };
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

  /** The private chat on record for one person, so his words reach them where they write. */
  function directChatFor(jid) {
    const rows = guestChatsFor(db, jid);
    return rows.find((entry) => !String(entry.chat_jid).endsWith("@g.us"))?.chat_jid || null;
  }

  /**
   * The person he wants spoken to: a number said out loud, or a name already on
   * record somewhere she reads. Two people with the same name is a question.
   */
  function resolveReceiver(person) {
    const said = String(person || "").trim();
    const digits = said.replace(/[^0-9]/g, "");
    if (digits.length >= 7) {
      const jid = guestJid(digits);
      if (!jid) return { ok: false, code: "PERSON_REQUIRED", message: "That number is too short to send to." };
      const direct = directChatFor(jid);
      return { ok: true, jid: direct || jid, where: describeJid(jid) };
    }
    let spoken;
    try {
      spoken = db
        .prepare(
          `SELECT sender, sender_name, MAX(ts) AS last_ts FROM chat_log
            WHERE sender IS NOT NULL AND lower(sender_name) LIKE ?
            GROUP BY sender ORDER BY last_ts DESC LIMIT 5`,
        )
        .all(`%${said.toLowerCase()}%`);
    } catch {
      spoken = [];
    }
    const candidates = new Map();
    for (const entry of spoken) {
      const jid = guestJid(entry.sender);
      if (jid) candidates.set(jid, entry.sender_name || null);
    }
    for (const entry of listGuests(db)) {
      const jid = guestJid(entry.jid);
      if (jid && entry.label && saidMatches(entry.label, said)) candidates.set(jid, entry.label);
    }
    if (!candidates.size)
      return { ok: false, code: "PERSON_UNKNOWN", message: `I have nobody called ${said}. Give me the number.` };
    if (candidates.size > 1)
      return {
        ok: false,
        code: "PERSON_AMBIGUOUS",
        message: `More than one: ${[...candidates].map(([jid, name]) => name || describeJid(jid)).join(", ")}. Which one?`,
      };
    const [jid, name] = [...candidates][0];
    return { ok: true, jid: directChatFor(jid) || jid, where: describeJid(jid, name) };
  }

  /** Where he spoke, and where: a person he named, or a chat — this one when he is inside it. */
  function resolveReceiverOrChat(parsed) {
    if (parsed.person) return resolveReceiver(parsed.person);
    // Speech is not a decision: naming the place is required, or speaking inside it.
    const here = currentMessage()?.key?.remoteJid;
    if (!parsed.group && !(typeof here === "string" && here.endsWith("@g.us")))
      return { ok: false, code: "CHAT_REQUIRED", message: "Which group should I say it in?" };
    const chat = resolveChat(parsed);
    if (!chat.ok) return chat;
    return {
      ok: true,
      jid: chat.jid,
      where: chat.label || (String(chat.jid).endsWith("@g.us") ? "that group" : "that private chat"),
    };
  }

  /** The message his words hang under, when he replied to one instead of starting fresh. */
  function quotedFromTurn(chatJid) {
    const context = contextOf(currentMessage());
    const quoted = context?.quotedMessage;
    const id = context?.stanzaId;
    if (!quoted || !id) return null;
    return {
      key: {
        remoteJid: chatJid,
        fromMe: !context.participant,
        id,
        ...(context.participant ? { participant: context.participant } : {}),
      },
      message: quoted,
    };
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
    const rows = db
      .prepare("SELECT jid, label, can_read, can_send FROM chat_access WHERE jid LIKE '%@g.us' ORDER BY label")
      .all();
    if (!rows.length) return { ok: true, groups: [], text: "No group is switched on for me." };
    // A row outlives her membership: after she leaves a group (or is removed) the
    // allowlist entry stays, and reporting it as a group she is in was false. Ask
    // WhatsApp which groups she is still on, and keep a row only when that says so.
    let present = null;
    try {
      const seen = await groupMembership?.();
      if (Array.isArray(seen)) present = new Set(seen.map((jid) => String(jid)));
    } catch {
      present = null;
    }
    const live = present ? rows.filter((entry) => present.has(entry.jid)) : rows;
    const gone = present ? rows.filter((entry) => !present.has(entry.jid)) : [];
    const left = gone.map((entry) => entry.label || entry.jid);
    if (!live.length) {
      return {
        ok: true,
        groups: [],
        left,
        text: left.length
          ? `I am not in ${left.join(", ")} any more, so there is no group of his I am switched on in.`
          : "No group is switched on for me.",
      };
    }
    return {
      ok: true,
      groups: live.map((entry) => ({ jid: entry.jid, label: entry.label, canRead: Boolean(entry.can_read) })),
      left,
      text:
        live
          .map((entry) => `${entry.label || entry.jid} (${entry.can_read ? "reading and answering" : "not reading"})`)
          .join("; ") + (left.length ? `. I have left ${left.join(", ")}` : ""),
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
    // A stranger whose first message is still waiting on his decision said something
    // too, and "did he reply?" has to be answerable before anybody has answered him.
    for (const waiting of pendingGuestRequests(db)) {
      if (chatJid && waiting.chat_jid !== chatJid) continue;
      if (jid && waiting.jid !== jid) continue;
      rows.push({
        name: waiting.name || "someone unnamed",
        text: waiting.text,
        status: "waiting on him",
        where: "private chat",
        at: Number(waiting.created_at) || null,
        jid: waiting.jid,
      });
    }
    rows.sort((left, right) => (right.at || 0) - (left.at || 0));
    if (parsed.limit) rows = rows.slice(0, parsed.limit);
    if (parsed.person && !jid) rows = rows.filter((entry) => saidMatches(entry.name, parsed.person));
    if (!rows.length)
      return {
        ok: true,
        messages: [],
        text: parsed.person ? "Nothing from anyone by that name." : "Nobody but you has messaged me yet.",
      };
    return {
      ok: true,
      messages: rows.map((entry) => ({ name: entry.name, text: entry.text, where: entry.where, status: entry.status, at: entry.at })),
      text: rows
        .map((entry) => {
          const said = entry.text.length > 200 ? `${entry.text.slice(0, 200)}…` : entry.text;
          const stand = entry.status ? ` — ${entry.status}` : "";
          return `${whenSpoken(entry.at)} — ${entry.name} (${entry.where}${stand}): "${said}"`;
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
    // What they said is his to read either way: a decision is not a memory hole.
    rememberGuestTurn(
      db,
      {
        chatJid: request.chat_jid,
        jid: request.jid,
        role: "guest",
        text: request.text,
        ts: Number(request.created_at) || Number(now()),
      },
    );
    if (parsed.decision === "block") {
      return {
        ok: true,
        id: request.id,
        status: "blocked",
        confirmation: `Blocked ${describeJid(request.jid)}. Not a word goes back to them.`,
      };
    }
    const body = String(parsed.reply || request.draft || "").trim();
    if (!body) return { ok: true, id: request.id, status: "allowed", confirmation: "Allowed, but I had nothing to send." };
    if (typeof sendText !== "function") return { ok: false, code: "NO_TRANSPORT", message: "I can't reach WhatsApp right now." };
    try {
      await sendText(request.chat_jid, body);
    } catch (error) {
      noteSend(db, { jid: request.chat_jid, where: describeJid(request.jid) }, body, {
        ok: false,
        code: error?.code || "SEND_FAILED",
      });
      return { ok: false, code: "SEND_FAILED", message: "That message didn't send. They are allowed, but they got nothing." };
    }
    rememberGuestTurn(db, {
      chatJid: request.chat_jid,
      jid: request.jid,
      role: "spectra",
      text: body,
      ts: Number(now()),
    });
    noteSend(db, { jid: request.chat_jid, where: describeJid(request.jid) }, body, { ok: true });
    return {
      ok: true,
      id: request.id,
      status: "allowed",
      confirmation: `Allowed ${describeJid(request.jid)} and sent it.`,
    };
  }

  /**
   * His words in a chat, sent at once. Allowed only here in his lane: a request
   * from anybody else is refused before it reaches this tool.
   */
  async function postMessage(args) {
    const parsed = postSchema.parse(args || {});
    if (typeof sendText !== "function")
      return { ok: false, code: "NO_TRANSPORT", message: "I can't reach WhatsApp right now. Nothing was sent." };
    // Several people at once is just the same words to each of them, one by one.
    const named = parsed.people?.length ? parsed.people : parsed.person ? [parsed.person] : [];
    const targets = [];
    for (const person of named) {
      const found = resolveReceiver(person);
      if (!found.ok) return found;
      targets.push(found);
    }
    if (!targets.length) {
      const place = resolveReceiverOrChat(parsed);
      if (!place.ok) return place;
      targets.push(place);
    }
    const delivered = [];
    const failed = [];
    const alreadySent = [];
    let sentId = null;
    for (const target of targets) {
      const previous = lastOutboundTurn(db, { jid: target.jid });
      if (
        previous &&
        previous.text === parsed.text &&
        Number(now()) - Number(previous.ts) < DUPLICATE_WINDOW_MS
      ) {
        alreadySent.push(target.where);
        delivered.push(target.where);
        continue;
      }
      // A quote only means anything where he said it, never in somebody else's chat.
      const quoted = targets.length === 1 ? quotedFromTurn(target.jid) : null;
      let sent;
      try {
        sent = await sendText(target.jid, parsed.text, quoted ? { quoted } : undefined);
      } catch {
        // WhatsApp may not still hold the message he quoted; his words still go.
        try {
          sent = await sendText(target.jid, parsed.text);
        } catch (error) {
          failed.push(target.where);
          noteSend(db, target, parsed.text, { ok: false, code: error?.code || "SEND_FAILED" });
          continue;
        }
      }
      // Whatever the chat allows her to read, a message she sent is on the record:
      // the allowlist decides what she remembers of their side, never her own words.
      rememberGuestTurn(db, {
        chatJid: target.jid,
        jid: target.jid,
        role: "spectra",
        text: parsed.text,
        ts: Number(now()),
      });
      // It is in the chat now, so it belongs to the thread she reads there too.
      recordChatSpoken(db, { chatJid: target.jid, text: parsed.text });
      sentId = sent?.key?.id || sent?.id || null;
      // So "delete what you sent him" has an id to point at.
      if (sentId) recordOwnMessage(db, { chatJid: String(target.jid), msgId: sentId, text: parsed.text });
      noteSend(db, target, parsed.text, { ok: true, msg_id: sentId });
      delivered.push(target.where);
    }
    if (!delivered.length)
      return { ok: false, code: "SEND_FAILED", message: `Nothing went out to ${failed.join(", ")}.` };
    // No confirmation line of its own: she says where it went, once, in her words.
    // The words come back exactly as they were sent, so she quotes the message she
    // actually posted instead of the one she meant to post.
    return {
      ok: true,
      jid: targets[0].jid,
      where: delivered.join(", "),
      sent: parsed.text,
      quoted: targets.length === 1 && Boolean(quotedFromTurn(targets[0].jid)),
      ...(sentId ? { msg_id: sentId } : {}),
      ...(alreadySent.length
        ? {
            duplicate_of: alreadySent.join(", "),
            message: `That exact message was already sent to ${alreadySent.join(", ")} a moment ago; it was not sent a second time.`,
          }
        : {}),
      ...(failed.length ? { failed, message: `It did not reach ${failed.join(", ")}.` } : {}),
    };
  }

  /** One row for every send, in the one table that outlives the process. */
  function noteSend(database, target, text, { ok, code = null, msg_id = null }) {
    try {
      audit(database, Number(now()), ok ? "message_sent" : "message_send_failed", {
        transport: "whatsapp",
        chat_jid: target.jid,
        where: target.where,
        tool: "post_message",
        chars: String(text || "").length,
        msg_id,
        ...(code ? { code } : {}),
      });
    } catch {
      // A send that worked is not undone by a missing audit row.
    }
  }

  /**
   * What was actually said with one person. Her own sends are in the same table,
   * so "what did you send him" is a lookup, not a memory test.
   */
  function guestThreadOf(args) {
    const parsed = threadSchema.parse(args || {});
    const found = resolveReceiver(parsed.person);
    if (!found.ok) return found;
    const rows = threadWithPerson(db, { jid: found.jid, limit: parsed.limit || 20 });
    if (!rows.length)
      return {
        ok: true,
        where: found.where,
        messages: [],
        text: `Nothing has been said between me and ${found.where} — no message in either direction.`,
      };
    return {
      ok: true,
      where: found.where,
      messages: rows.map((entry) => ({ from: entry.role === "spectra" ? "me" : "them", text: entry.text, at: entry.ts })),
      text: rows
        .map((entry) => {
          const said = entry.text.length > 300 ? `${entry.text.slice(0, 300)}…` : entry.text;
          return `${whenSpoken(entry.ts)} — ${entry.role === "spectra" ? "I sent" : "they wrote"}: "${said}"`;
        })
        .join("\n"),
    };
  }

  /**
   * The whole thread in one chat, oldest first. The old reads answered "what did they
   * say" from the handful of messages a lane had claimed or from a differently timed
   * turn list, so the newest lines could be missing and the old ones looked current.
   */
  async function readChat(args) {
    const parsed = chatSchema.parse(args || {});
    let chatJid = typeof currentMessage()?.key?.remoteJid === "string" ? currentMessage().key.remoteJid : null;
    if (parsed.group) {
      const chat = resolveChat(parsed);
      if (!chat.ok) return chat;
      chatJid = chat.jid;
    }
    if (!chatJid) return { ok: false, code: "CHAT_REQUIRED", message: "Which chat should I read?" };
    const limit = parsed.limit || 50;
    const rows = db
      .prepare("SELECT sender_name, sender, text, ts FROM chat_log WHERE jid = ? ORDER BY ts DESC, id DESC LIMIT ?")
      .all(chatJid, limit)
      .reverse();
    if (!rows.length)
      return { ok: true, messages: [], text: "Nothing has been said in this chat that I kept." };
    return {
      ok: true,
      messages: rows.map((entry) => ({
        name: entry.sender_name || "me",
        text: entry.text,
        at: Number(entry.ts) || null,
      })),
      text: rows
        .map((entry) => {
          const said = entry.text.length > 300 ? `${entry.text.slice(0, 300)}…` : entry.text;
          return `${whenSpoken(entry.ts)} — ${entry.sender_name || "me"}: "${said}"`;
        })
        .join("\n"),
    };
  }

  /**
   * Taking a message down: hers anywhere, anybody's where she is an admin. WhatsApp
   * enforces that itself, so the check here is the sentence he gets — a refusal has
   * to read as a refusal, never as a quiet "done".
   */
  async function removeMessage(args) {
    const parsed = deleteSchema.parse(args || {});
    const speakingIn = currentMessage()?.key?.remoteJid;
    const found = !parsed.group && typeof speakingIn === "string"
      ? { ok: true, jid: speakingIn, label: labelOf(speakingIn) }
      : resolveChat(parsed, null);
    if (!found.ok) return found;
    const chatJid = found.jid;
    if (typeof deleteMessage !== "function")
      return { ok: false, code: "DELETE_UNAVAILABLE", message: "I can't delete messages from this line." };

    const context = contextOf(currentMessage());
    // A tag points at one message in one chat. Pairing it with a group he named
    // elsewhere is a revoke WhatsApp will ignore while I report it as done.
    if (context?.stanzaId && typeof speakingIn === "string" && speakingIn !== chatJid)
      return {
        ok: false,
        code: "TAG_ELSEWHERE",
        message: `The message he tagged is in this chat, not in ${found.label || "that chat"}. Ask me there.`,
      };
    const inGroup = String(chatJid).endsWith("@g.us");
    let key;
    let what;
    let tagged = false;
    if (context?.stanzaId) {
      const mine = Boolean(isOwnJid?.(context.participant));
      if (!mine && !(inGroup && (await isGroupAdmin?.(chatJid)))) {
        return {
          ok: false,
          code: "NOT_ALLOWED",
          message: inGroup
            ? "I can only take down my own messages here — I'm not an admin in this group."
            : "That one isn't mine, so WhatsApp won't let me delete it.",
        };
      }
      key = {
        remoteJid: chatJid,
        id: context.stanzaId,
        fromMe: mine,
        ...(mine || !context.participant ? {} : { participant: context.participant }),
      };
      what = "the message he tagged";
      tagged = true;
    } else {
      const last = lastOwnMessage(db, chatJid);
      if (!last)
        return { ok: false, code: "NOTHING_TO_DELETE", message: "There's nothing of mine in this chat to take down." };
      key = { remoteJid: chatJid, id: last.id, fromMe: true };
      what = last.text ? `"${last.text.slice(0, 80)}"` : "my last message";
    }

    const result = await deleteMessage(chatJid, key);
    if (!result?.ok)
      return { ok: false, code: result?.code || "DELETE_FAILED", message: "WhatsApp didn't let me delete it." };
    // Gone means gone: the pointer follows it, so the next "delete that" cannot
    // answer yes to a message nobody can take down twice.
    forgetOwnMessage(db, chatJid, key.id);
    audit(db, Number(now()), "message_deleted", {
      chat_jid: chatJid,
      msg_id: key.id,
      mine: key.fromMe === true,
      tagged,
    });
    const where = found.label ? ` in ${found.label}` : "";
    return {
      ok: true,
      id: key.id,
      where: found.label || null,
      deleted: what,
      mine: key.fromMe === true,
      // The sentence the turn falls back on when the model keeps going and the
      // rounds run out: a deletion that happened is never reported as a failure.
      confirmation: `Deleted ${what}${where}.`,
    };
  }

  const handlers = {
    block_guest: blockGuest,
    unblock_guest: unblockGuest,
    list_groups: listGroups,
    list_guests: listDecided,
    list_guest_messages: guestInbox,
    read_chat: readChat,
    guest_thread: guestThreadOf,
    answer_guest_request: answerRequest,
    post_message: postMessage,
    delete_message: removeMessage,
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
