import { commandHandler } from "./command.js";
import { isSudo } from "../lib/sudo.js";
import config from "../config.js";
import { clearReact, reactToMessage } from "./index.js";
import { isEnabled } from "./perm.js";
import store from "./store.js";
import { handleMessageRevocation } from "../plugins/antidelete.js";
import { handleWelcomeEvent } from "../plugins/welcome.js";
import { handleGoodbyeEvent } from "../plugins/goodbye.js";
import { groupCache } from "./index.js";
import isEmoji from "is-emoji";
import p from "../package.json" with { type: "json" };
import { handleLinkDetection } from "../plugins/antilink.js";
import { handleStatusUpdates } from "../plugins/autostatus.js";
import { explicitLog } from "./log.js";
import { onWhatsAppMessage, shouldIgnoreLoopMessage } from "./spectra/index.js";

const emojiValue = process.env.REACT_EMOJI || config.reactEmoji || "";
let reactEmoji = Array.from(emojiValue)[0] || null;
if (!reactEmoji || !isEmoji(reactEmoji)) {
  reactEmoji = "✅";
}

const handleMessage = async (sock, message) => {
  const { messages, type } = message;
  const msg = messages[0];
  if (!msg || !msg.message) return;
  // A status arrives on its own lane, and not always in a live batch: WhatsApp replays
  // ones it could not push at the time as an append. Taking it before the batch-type
  // check is what stops a status from being saved and then dropped unseen.
  if (msg.key?.remoteJid === "status@broadcast") {
    if (msg.key.fromMe) return;
    await store.saveMessage(msg).catch(() => {});
    await handleStatusUpdates(sock, msg).catch((error) => explicitLog(`status plugin failed: ${error.message}`));
    // A status is only visible for a day, so Spectra keeps a copy as it arrives.
    await onWhatsAppMessage(sock, msg).catch(() => {});
    return;
  }
  if (type !== "notify") {
    await store.saveMessage(msg).catch((err) => {
      console.log("Error in saving message:", err);
    });
    return;
  }
  try {
    await store.saveMessage(msg);
  } catch (error) {
    console.error("Error in saving message:", error);
  }

  // Spectra messages are persisted by Mellow, then ignored before commands or AI processing.
  if (shouldIgnoreLoopMessage(sock, msg.key.id)) return;

  const msgID = msg.key.id;
  const fromMe = msg.key.fromMe;
  const chatID = msg.key.remoteJid;
  const senderID = msg.key.participant || msg.key.remoteJid;
  const botID = sock.user.lid.split(":")[0] + "@lid";
  const pushname = msg.pushName || "";
  const ctxInfo = msg.message?.extendedTextMessage?.contextInfo;
  const quotedMessage = ctxInfo?.quotedMessage;
  const quotedMessageText =
    quotedMessage?.conversation ||
    quotedMessage?.extendedTextMessage?.text ||
    quotedMessage?.imageMessage?.caption ||
    quotedMessage?.videoMessage?.caption ||
    "";
  const quotedLink = quotedMessage?.extendedTextMessage?.matchedText;
  const chatIDisGroup = chatID.endsWith("@g.us");
  const text =
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    msg.message?.imageMessage?.caption ||
    msg.message?.videoMessage?.caption ||
    "";
  const messageText = text.trim();

  if (chatIDisGroup) {
    await handleLinkDetection(sock, chatID, senderID, messageText, msgID, botID);
  }

  if (msg.message.protocolMessage?.type === 0) {
    if (fromMe) return;
    await handleMessageRevocation(sock, msg, botID);
    return;
  }
  const prefix = process.env.PREFIX ? process.env.PREFIX.split(",") : config.prefix;
  const usedPrefix = prefix.find((p) => messageText.startsWith(p));

  if (!messageText) {
    return;
  }

  const mellow = {
    fromMe,
    quotedMessage,
    quotedMessageText,
    chatID,
    senderID,
    botID,
    chatIDisGroup,
    ctxInfo,
    pushname,
    quotedLink,
  };

  if (usedPrefix) {
    const args = messageText.slice(usedPrefix.length).trim().split(/\s+/);
    const commandName = args.shift().toLowerCase();
    const plugin = commandHandler.getCommand(commandName);
    if (!plugin) return;
    const { command } = plugin;
    const isSudoUser = isSudo(senderID);
    const isOwner = fromMe || isSudoUser;
    const isPublicAndEnabled = chatIDisGroup && isEnabled(chatID, commandName);
    if (!isPublicAndEnabled && !isOwner) return;
    const reactionsEnabled = process.env.MELLOW_REACTIONS_ENABLED === "true";
    if (reactionsEnabled) await reactToMessage(sock, msg, reactEmoji);
    try {
      await command.execute(sock, msg, args, mellow);
    } catch (error) {
      console.log("Error handling message:", error);
      const botVersion = p.version;
      const errorMsg =
        `--- ERROR! ---` +
        `\n*Bot Version:* ${botVersion}` +
        `\n*Chat ID:* ${chatID}` +
        `\n*Error:* ${error.message}` +
        `\n*Report issues to:* https://t.me/mellowmdgc/2`;
      await sock.sendMessage(
        botID,
        {
          text: errorMsg,
        },
        { quoted: msg },
      );
      if (chatID !== botID) {
        await sock.sendMessage(chatID, {
          text: "An error occurred while processing your command.",
        });
      }
    } finally {
      if (reactionsEnabled) await clearReact(sock, msg);
    }
  }

  if (!usedPrefix) await onWhatsAppMessage(sock, msg);
};

const handleGroupUpdate = async (sock, update) => {
  const { id, action, participants } = update;
  groupCache.delete(id);
  switch (action) {
    case "add":
      await handleWelcomeEvent(sock, id, participants);
      break;
    case "remove":
      await handleGoodbyeEvent(sock, id, participants);
      break;
    case "promote":
      explicitLog(`Participants promoted in group ${id}:`, participants);
      break;
    case "demote":
      explicitLog(`Participants demoted in group ${id}:`, participants);
      break;
    default:
      explicitLog(`Unhandled group update action: ${action}`);
  }
};

export { handleMessage, handleGroupUpdate, handleStatusUpdates };
