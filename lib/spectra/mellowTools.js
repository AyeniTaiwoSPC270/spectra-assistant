import { listCommands } from "./mellowCatalogue.js";

/**
 * Mellow commands as one of her tools.
 *
 * The plugins were written to reply in a chat themselves, so running one is only useful
 * from a conversation if its output can be captured and quoted back. Two capture paths
 * exist because plugins send both ways: `sendWhatsAppText` (which honours the transport's
 * capture) and `sock.sendMessage` (caught by the proxy socket below).
 *
 * Anything that restarts, updates or rewrites the bot itself is refused: a spoken request
 * is not the place for a change that cannot be undone by saying so.
 */

const BLOCKED = new Set(["delplugin", "addplugin", "restart", "update", "eval", "exec", "logout"]);
const MEDIA_KEYS = ["image", "audio", "video", "document", "sticker"];
// Commands that act on one person. The plugin reads that person from a mention or
// from the message he replied to, which is not the same as the person he named.
const MODERATION = new Set(["kick", "remove", "kickuser", "removeuser", "k", "promote", "demote", "warn"]);
// Commands that change somebody's place in the group, and the WhatsApp action behind
// each. These are run here rather than through the plugin: the plugin checks whether
// the *person who asked* is an admin, which made her claim she had no admin rights
// while she was an admin, and it read a tag of her own name as the person to remove.
const GROUP_ACTION = {
  kick: "remove",
  remove: "remove",
  kickuser: "remove",
  removeuser: "remove",
  k: "remove",
  promote: "promote",
  demote: "demote",
};
// Commands that end her membership of the chat they run in.
const FAREWELL = new Set(["leave", "exit", "part", "leavegroup", "left"]);
const LEAVE_LINE = "Alright — leaving as you asked.";

function verbOf(action) {
  return action === "remove" ? "remove anyone" : action === "promote" ? "make anyone admin" : "demote anyone";
}

function doneOf(action, name) {
  if (action === "remove") return name ? `${name} is out of the group.` : "Done — they're out of the group.";
  if (!name) return `Done — they're ${action === "promote" ? "an admin" : "a member"} now.`;
  return `${name} is ${action === "promote" ? "an admin" : "a member"} now.`;
}

function digitsOf(value) {
  return String(value || "")
    .split("@")[0]
    .split(":")[0]
    .replace(/[^0-9]/g, "");
}

/** Everything the group knows about its members, needed to turn a name into a person. */
async function participantsOf(sock, chatID) {
  try {
    const metadata = await sock.groupMetadata(chatID);
    return Array.isArray(metadata?.participants) ? metadata.participants : [];
  } catch {
    return [];
  }
}

/**
 * WhatsApp names a member by whatever form the group is addressed in — a LID or a
 * phone number — while his own message may carry the other one. The admin checks
 * compare exactly, so the sender has to be handed over in the group's own form.
 */
async function senderInGroupForm(sock, key, chatID) {
  const candidates = [key?.participant, key?.participantAlt, key?.participantPn].filter(Boolean);
  const fallback = key?.participant || key?.remoteJid || "";
  if (!candidates.length) return fallback;
  const participants = await participantsOf(sock, chatID);
  for (const participant of participants) {
    const forms = [participant.id, participant.lid, participant.jid, participant.phoneNumber].filter(Boolean);
    if (forms.some((form) => candidates.includes(form))) return participant.id;
  }
  // Neither form matched exactly; the same digits still mean the same person.
  const digits = candidates.map(digitsOf).filter(Boolean);
  for (const participant of participants) {
    const forms = [participant.id, participant.lid, participant.jid, participant.phoneNumber].filter(Boolean);
    if (forms.some((form) => digits.includes(digitsOf(form)))) return participant.id;
  }
  return fallback;
}

/**
 * The person a moderation command is about, from the name or number he used.
 * A tag of her own name is not a target — that is exactly what used to make the bot
 * announce it could not kick itself while the person he named stood untouched.
 */
async function resolvePerson(sock, chatID, said) {
  const wanted = String(said || "").trim().replace(/^@+/, "");
  if (!wanted) return { ok: false, code: "TARGET_REQUIRED" };
  const participants = await participantsOf(sock, chatID);
  if (!participants.length) return { ok: false, code: "GROUP_UNREADABLE" };
  const digits = digitsOf(wanted);
  if (digits.length >= 7) {
    const found = participants.find((participant) =>
      [participant.id, participant.lid, participant.jid, participant.phoneNumber]
        .filter(Boolean)
        .some((form) => digitsOf(form) === digits),
    );
    return found ? { ok: true, jid: found.id, name: nameOf(found) } : { ok: false, code: "NO_SUCH_PERSON" };
  }
  const needle = wanted.toLowerCase();
  const matches = participants.filter((participant) => {
    const names = [participant.name, participant.notify, participant.verifiedName, participant.pushName].filter(Boolean);
    return names.some((name) => String(name).toLowerCase().includes(needle));
  });
  if (matches.length === 1) return { ok: true, jid: matches[0].id, name: nameOf(matches[0]) };
  if (matches.length > 1)
    return { ok: false, code: "AMBIGUOUS_PERSON", names: matches.slice(0, 5).map((participant) => nameOf(participant)) };
  return { ok: false, code: "NO_SUCH_PERSON" };
}

/**
 * A removal or a rank change, done against WhatsApp itself.
 *
 * She has to be an admin for it to stick, so that is checked from the group's own
 * member list instead of trusting a check meant for the person typing. And it will
 * never remove him or herself: being talked into kicking the owner out of his own
 * group is not a mistake that can be undone by saying sorry.
 */
async function groupAction(sock, context, commandName, said, isOwnerPerson) {
  const action = GROUP_ACTION[commandName];
  const target = await moderationTarget(sock, context, said);
  if (!target.ok) return target.refusal;
  const selfDigits = [digitsOf(sock?.user?.id), digitsOf(sock?.user?.lid)].filter(Boolean);
  if (selfDigits.includes(digitsOf(target.jid)) || isOwnerPerson(target.jid))
    return {
      ok: false,
      code: "PROTECTED_PERSON",
      message:
        action === "remove"
          ? "That's you or me — I won't remove either of us from your group. Tell me to leave it instead."
          : "That's you or me. I'm not changing my own rank or yours.",
    };
  const participants = await participantsOf(sock, context.chatID);
  if (!participants.length)
    return { ok: false, code: "GROUP_UNREADABLE", message: "I couldn't read this group's members, so nothing was done." };
  const bot = participants.find((participant) =>
    [participant.id, participant.lid].filter(Boolean).some((form) => selfDigits.includes(digitsOf(form))),
  );
  if (!bot || (bot.admin !== "admin" && bot.admin !== "superadmin"))
    return {
      ok: false,
      code: "BOT_NOT_ADMIN",
      message: `I'm not an admin here, so WhatsApp won't let me ${verbOf(action)}. Make me an admin and I'll do it.`,
    };
  try {
    const results = await sock.groupParticipantsUpdate(context.chatID, [target.jid], action);
    const status = Number(Array.isArray(results) ? results[0]?.status ?? 200 : 200);
    if (Number.isFinite(status) && status >= 300)
      return {
        ok: false,
        code: "GROUP_ACTION_REFUSED",
        message: `WhatsApp refused it (status ${status}). Nothing changed.`,
      };
    return { ok: true, command: commandName, output: doneOf(action, target.name || null), target: target.name || null };
  } catch (error) {
    return {
      ok: false,
      code: "GROUP_ACTION_FAILED",
      message: `WhatsApp refused it: ${String(error?.message || error).slice(0, 160)}. Nothing changed.`,
    };
  }
}

/**
 * Who a kick, promote or warn is about: the person he named, or the message he
 * replied to, or a tag that is not her own. Never simply the first tag in his text.
 */
async function moderationTarget(sock, context, said) {
  if (!context.chatIDisGroup)
    return {
      ok: false,
      refusal: {
        ok: false,
        code: "GROUP_ONLY",
        message: "Nothing was run: that command only works inside a group.",
      },
    };
  if (said) {
    const person = await resolvePerson(sock, context.chatID, said);
    if (person.ok) return { ok: true, jid: person.jid };
    if (person.code === "AMBIGUOUS_PERSON")
      return {
        ok: false,
        refusal: {
          ok: false,
          code: person.code,
          message: `Nothing was run: more than one person in this group matches "${said}" (${person.names.join(
            ", ",
          )}). Which one?`,
        },
      };
    if (person.code === "NO_SUCH_PERSON")
      return {
        ok: false,
        refusal: {
          ok: false,
          code: person.code,
          message: `Nothing was run: nobody in this group matches "${said}". Give me their number.`,
        },
      };
    return {
      ok: false,
      refusal: {
        ok: false,
        code: person.code,
        message: "Nothing was run: I couldn't read this group's members.",
      },
    };
  }
  const botDigits = digitsOf(context.botID);
  const mention = (context.ctxInfo?.mentionedJid || []).find((jid) => digitsOf(jid) !== botDigits);
  if (mention) return { ok: true, jid: mention };
  if (context.ctxInfo?.participant) return { ok: true, jid: context.ctxInfo.participant };
  return {
    ok: false,
    refusal: {
      ok: false,
      code: "TARGET_REQUIRED",
      message: "Nothing was run: I need to know who he means — a name, a tag or a number in this group.",
    },
  };
}

function nameOf(participant) {
  return participant?.name || participant?.notify || participant?.verifiedName || participant?.pushName || null;
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!content || typeof content !== "object") return "";
  if (typeof content.text === "string") return content.text;
  if (typeof content.caption === "string") return content.caption;
  if (content.image) return "[image]";
  if (content.audio) return "[audio]";
  if (content.video) return "[video]";
  if (content.document) return "[document]";
  if (content.sticker) return "[sticker]";
  return "";
}

/** A sentence she can say in her own voice, as opposed to a file that has to land itself. */
function isSpokenReply(content) {
  if (typeof content === "string") return true;
  if (!content || typeof content !== "object") return false;
  if (MEDIA_KEYS.some((key) => content[key])) return false;
  // A mention list is the command's point: reading it back as her own words left the
  // group untagged and her saying she had tagged everybody.
  if (Array.isArray(content.mentions) && content.mentions.length) return false;
  return typeof content.text === "string" || typeof content.caption === "string";
}

/**
 * A line she can repeat when a command's answer is a file rather than words: without
 * it the tool reported "finished without saying anything" for a QR code or a group
 * card that had in fact been sent.
 */
function mediaNoteOf(content) {
  if (!content || typeof content !== "object") return "";
  const kind = MEDIA_KEYS.find((key) => content[key]);
  if (!kind) return "";
  const caption = typeof content.caption === "string" ? content.caption.trim() : "";
  const label = kind === "document" ? "document" : kind;
  return caption ? `[sent an ${label}]\n${caption}` : `[sent ${/^[aeiou]/.test(label) ? "an" : "a"} ${label}]`;
}

function phoneJid(jid, suffix = "@s.whatsapp.net") {
  const digits = String(jid || "")
    .split("@")[0]
    .split(":")[0]
    .replace(/[^0-9]/g, "");
  return digits ? `${digits}${suffix}` : "";
}

/**
 * The chat a command was asked in, taken from the message that started the turn.
 * Without it every plugin runs in a pretend DM, which is why group commands used to
 * report "only works in groups" or fail an admin check against a JID that was never
 * in the group.
 */
function conversationContext(sock, turn, ownerJid) {
  const message = turn?.message || null;
  const key = message?.key;
  const chatID = key?.remoteJid || ownerJid || "";
  const ctxInfo =
    message?.message?.extendedTextMessage?.contextInfo ||
    message?.message?.imageMessage?.contextInfo ||
    message?.message?.videoMessage?.contextInfo ||
    {};
  const quotedMessage = ctxInfo?.quotedMessage || null;
  const quotedMessageText =
    quotedMessage?.conversation ||
    quotedMessage?.extendedTextMessage?.text ||
    quotedMessage?.imageMessage?.caption ||
    quotedMessage?.videoMessage?.caption ||
    "";
  return {
    message,
    chatID,
    chatIDisGroup: String(chatID).endsWith("@g.us"),
    // In a group the participant is the person speaking; in a private chat the chat
    // itself is the sender. Group admin checks read this.
    senderID: key?.participant || key?.remoteJid || ownerJid || "",
    botID: phoneJid(sock?.user?.lid, "@lid") || phoneJid(sock?.user?.id),
    ctxInfo,
    quotedMessage,
    quotedMessageText,
    pushname: message?.pushName || "",
  };
}

const definition = {
  type: "function",
  function: {
    name: "mellow_command",
    description:
      "Run one of Specs' own bot commands in the chat this request came from, and get its output back to repeat to him. " +
      "Examples: 'antilink on', 'warn @user', 'sticker', 'play <song>', 'menu'. " +
      "Group commands act on the group he asked in, so ask them inside that group, not in a private chat. " +
      "For a command about one person (kick, promote, demote, warn) pass who he named in `person`; " +
      "a tag of her own name is never the target. 'Remove' from a group means kick — blocking only " +
      "stops that person reaching her and is a different thing entirely. " +
      "When what he asked for is one of these commands, run it rather than explaining it, then tell him exactly what it returned. " +
      "Use lookup_toolbook when you need a command's arguments or how it fails. " +
      "Call it with no command to see every command that exists.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        command: {
          type: "string",
          description: "The command and its arguments, without a prefix, e.g. 'antilink on'. Omit to list commands.",
        },
        person: {
          type: "string",
          description:
            "For commands about one person: the name, tag or number he used for them, e.g. 'chizzy' or '2348033334444'.",
        },
      },
    },
  },
};

export function createMellowTools({
  sock,
  whatsapp,
  commandHandler = null,
  // The plugin loader is heavy and reaches back into the runtime, so the caller may hand
  // over a resolver instead of the registry itself and pay for it only on a real call.
  resolveCommandHandler = null,
  ownerJid,
  // The message behind the turn being answered, so a command runs where it was asked.
  currentTurn = null,
  limit = 4000,
  blocked = BLOCKED,
  now = Date.now,
  // Whether a JID belongs to him. Group actions never touch him.
  isOwnerPerson = () => false,
}) {
  if (!commandHandler && !resolveCommandHandler)
    throw new TypeError("Mellow tools require a command handler");

  async function registry() {
    return commandHandler || (commandHandler = await resolveCommandHandler());
  }

  async function catalogue() {
    return listCommands(await registry());
  }

  /** The catalogue as words, so asking for it can be answered out loud. */
  async function commandList() {
    const commands = await catalogue();
    const lines = commands.map((entry) => `- ${entry.name}${entry.description ? ` — ${entry.description}` : ""}`);
    const text = [`I have ${commands.length} commands:`, ...lines, "", "Name one and I'll run it."].join("\n");
    return { ok: true, commands, output: text.length > limit ? `${text.slice(0, limit - 1)}…` : text };
  }

  async function execute(_name, args = {}) {
    // The schema says no other fields; a field the model invented is a mistake to fix,
    // not something to run a command list over.
    const unknown = Object.keys(args || {}).filter((key) => !["command", "person"].includes(key));
    if (unknown.length)
      return { ok: false, code: "INVALID_TOOL_ARGS", message: `Those arguments were not valid (unknown: ${unknown.slice(0, 4).join(", ")}).` };
    const raw = String(args?.command || "").trim();
    if (!raw) return commandList();

    const [first, ...rest] = raw.split(/\s+/);
    const commandName = first.replace(/^[!./]+/, "").toLowerCase();
    if (blocked.has(commandName))
      return {
        ok: false,
        code: "COMMAND_BLOCKED",
        message: `${commandName} changes the bot itself, so I won't run it from a conversation.`,
      };

    const context = conversationContext(
      sock,
      typeof currentTurn === "function" ? currentTurn() : null,
      ownerJid,
    );
    // A change to who is in the group is done against WhatsApp directly, before any
    // plugin is looked up: the plugin's own admin check is about the wrong person.
    if (GROUP_ACTION[commandName])
      return groupAction(sock, context, commandName, args?.person, isOwnerPerson);

    const plugins = await registry();
    // `getCommand` hands back the registry entry ({ command, file }), not the plugin.
    const entry = plugins.getCommand?.(commandName) || null;
    const plugin = entry?.command || entry;
    if (!plugin || typeof plugin.execute !== "function")
      return {
        ok: false,
        code: "UNKNOWN_COMMAND",
        message: `There is no Specs command called ${commandName}.`,
        commands: await catalogue(),
      };

    const captured = [];
    // Moderation reads its target from a tag, and his own tag of her name is not one.
    if (MODERATION.has(commandName)) {
      const target = await moderationTarget(sock, context, args?.person);
      if (!target.ok) return target.refusal;
      context.ctxInfo = { ...context.ctxInfo, participant: target.jid, mentionedJid: [target.jid] };
    }
    // The admin check compares the sender against the group's own addresses, so the
    // sender is handed over in the form the group uses.
    if (context.chatIDisGroup) {
      context.senderID = await senderInGroupForm(sock, context.message?.key, context.chatID);
    }
    // A farewell has to be said before the group is gone, not after.
    if (FAREWELL.has(commandName) && context.chatIDisGroup) {
      try {
        await whatsapp?.sendText?.(context.chatID, LEAVE_LINE);
      } catch {
        // Leaving matters more than the goodbye.
      }
    }
    const proxy = Object.create(sock || {});
    proxy.sendMessage = async (to, content, options) => {
      // What the plugin says is hers to say, but a file it produces (a song, a sticker)
      // is the command's whole point, so it goes to the chat itself.
      if (isSpokenReply(content)) {
        const text = textOf(content);
        if (text) captured.push(text);
        return {};
      }
      const mediaNote = mediaNoteOf(content);
      if (mediaNote) captured.push(mediaNote);
      if (Array.isArray(content?.mentions) && content.mentions.length) {
        const count = content.mentions.length;
        captured.push(`Tagged ${count} ${count === 1 ? "person" : "people"}.`);
      }
      if (typeof sock?.sendMessage !== "function") {
        const text = textOf(content);
        if (text) captured.push(text);
        return {};
      }
      return sock.sendMessage(to, content, options);
    };
    proxy.__captureText = (_to, text) => {
      if (text) captured.push(String(text));
    };

    const fakeMessage = context.message || {
      key: { id: `mellow-tool-${now()}`, remoteJid: context.chatID, fromMe: true },
      message: { conversation: raw },
      pushName: "",
    };
    const mellow = {
      fromMe: true,
      // This tool only runs from an owner turn; the plugin's own-chat test is for a
      // typed command and would otherwise keep every .spectra subcommand silent.
      ownerVerified: true,
      quotedMessage: context.quotedMessage,
      quotedMessageText: context.quotedMessageText,
      chatID: context.chatID,
      senderID: context.senderID,
      botID: context.botID,
      chatIDisGroup: context.chatIDisGroup,
      ctxInfo: context.ctxInfo,
      pushname: context.pushname,
      quotedLink: context.quotedMessage?.extendedTextMessage?.matchedText,
    };

    let sentThroughTransport;
    try {
      sentThroughTransport = await (whatsapp?.captureSends
        ? whatsapp.captureSends(async () => plugin.execute(proxy, fakeMessage, rest, mellow))
        : (async () => {
            await plugin.execute(proxy, fakeMessage, rest, mellow);
            return [];
          })());
    } catch (error) {
      return {
        ok: false,
        code: "COMMAND_FAILED",
        message: `${commandName} stopped with an error: ${String(error?.message || error).slice(0, 200)}`,
      };
    }

    const output = [...sentThroughTransport.map((entry) => entry?.text), ...captured]
      .filter((text) => typeof text === "string" && text.trim())
      .join("\n\n")
      .trim()
      .slice(0, limit);

    if (FAREWELL.has(commandName) && context.chatIDisGroup)
      return {
        ok: true,
        command: commandName,
        left: true,
        output: "Left the group. Nothing more can be said in that chat.",
      };

    return {
      ok: true,
      command: commandName,
      output: output || "That command finished without saying anything.",
    };
  }

  return {
    toolDefinitions: [definition],
    handles: (name) => name === "mellow_command",
    execute,
    catalogue,
  };
}
