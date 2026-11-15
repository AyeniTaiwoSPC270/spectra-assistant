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

const definition = {
  type: "function",
  function: {
    name: "mellow_command",
    description:
      "Run one of the bot's own Mellow commands and get its output back to repeat to him. " +
      "Examples: 'antilink on', 'warn @user', 'sticker', 'play <song>', 'menu'. " +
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
    const plugin = plugins.getCommand?.(commandName) || null;
    if (!plugin)
      return {
        ok: false,
        code: "UNKNOWN_COMMAND",
        message: `There is no Mellow command called ${commandName}.`,
        commands: await catalogue(),
      };

    const captured = [];
    const proxy = Object.create(sock || {});
    proxy.sendMessage = async (_to, content) => {
      const text = textOf(content);
      if (text) captured.push(text);
      return {};
    };
    proxy.__captureText = (_to, text) => {
      if (text) captured.push(String(text));
    };

    const chatId = ownerJid || "";
    const fakeMessage = {
      key: { id: `mellow-tool-${now()}`, remoteJid: chatId, fromMe: true },
      message: { conversation: raw },
      pushName: "",
    };
    const mellow = {
      fromMe: true,
      quotedMessage: null,
      quotedMessageText: "",
      chatID: chatId,
      senderID: chatId,
      botID: chatId,
      chatIDisGroup: false,
      ctxInfo: {},
      pushname: "",
      quotedLink: null,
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
