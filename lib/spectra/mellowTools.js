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
  return typeof content.text === "string" || typeof content.caption === "string";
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
      "Run one of the bot's own Mellow commands in the chat this request came from, and get its output back to repeat to him. " +
      "Examples: 'antilink on', 'warn @user', 'sticker', 'play <song>', 'menu'. " +
      "Group commands act on the group he asked in, so ask them inside that group, not in a private chat. " +
      "Call it with no command to see every command that exists.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        command: {
          type: "string",
          description: "The command and its arguments, without a prefix, e.g. 'antilink on'. Omit to list commands.",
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
}) {
  if (!commandHandler && !resolveCommandHandler)
    throw new TypeError("Mellow tools require a command handler");

  async function registry() {
    return commandHandler || (commandHandler = await resolveCommandHandler());
  }

  async function catalogue() {
    return listCommands(await registry());
  }

  async function execute(_name, args = {}) {
    const raw = String(args?.command || "").trim();
    if (!raw) return { ok: true, commands: await catalogue() };

    const [first, ...rest] = raw.split(/\s+/);
    const commandName = first.replace(/^[!./]+/, "").toLowerCase();
    if (blocked.has(commandName))
      return {
        ok: false,
        code: "COMMAND_BLOCKED",
        message: `${commandName} changes the bot itself, so I won't run it from a conversation.`,
      };

    const plugins = await registry();
    // `getCommand` hands back the registry entry ({ command, file }), not the plugin.
    const entry = plugins.getCommand?.(commandName) || null;
    const plugin = entry?.command || entry;
    if (!plugin || typeof plugin.execute !== "function")
      return {
        ok: false,
        code: "UNKNOWN_COMMAND",
        message: `There is no Mellow command called ${commandName}.`,
        commands: await catalogue(),
      };

    const captured = [];
    const context = conversationContext(
      sock,
      typeof currentTurn === "function" ? currentTurn() : null,
      ownerJid,
    );
    const proxy = Object.create(sock || {});
    proxy.sendMessage = async (to, content, options) => {
      // What the plugin says is hers to say, but a file it produces (a song, a sticker)
      // is the command's whole point, so it goes to the chat itself.
      if (isSpokenReply(content)) {
        const text = textOf(content);
        if (text) captured.push(text);
        return {};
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
