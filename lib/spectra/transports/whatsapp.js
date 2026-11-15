import { downloadMediaMessage } from "@whiskeysockets/baileys";
import pino from "pino";
import { addressedToHer, isGroupJid, isOwnerSelfChat, isOwnerSender } from "../ownerIdentity.js";

export { isOwnerSelfChat };

const MAX_VOICE_BYTES = 24 * 1024 * 1024;

function textFromMessage(message) {
  return (message?.conversation || message?.extendedTextMessage?.text || "").trim();
}

export function createWhatsAppTransport({
  sock,
  sendQueue,
  loopGuard,
  downloadMedia = null,
  env = process.env,
  // Groups are opt-in per chat: index supplies this from `chat_access`.
  isGroupAllowed = async () => false,
}) {
  if (!sock || !sendQueue) throw new TypeError("WhatsApp transport requires a socket and sendQueue");
  let connected = false;
  // Set while a Mellow command runs on her behalf, so its output can be reported in
  // conversation instead of arriving as a separate message.
  let capturing = null;
  const ownerMessageHandlers = new Set();
  const ownerVoiceHandlers = new Set();

  /** Voice notes arrive as audioMessage with no text; the bytes have to be fetched. */
  async function downloadAudio(message) {
    const audio = message?.message?.audioMessage;
    if (!audio) throw Object.assign(new Error("That message has no audio."), { code: "VOICE_NOTE_EMPTY" });
    const declared = Number(audio.fileLength) || 0;
    if (declared > MAX_VOICE_BYTES)
      throw Object.assign(new Error("That voice note is too long to listen to."), { code: "VOICE_NOTE_TOO_LARGE" });
    const fetchBytes =
      downloadMedia ||
      ((msg) =>
        downloadMediaMessage(msg, "buffer", {}, { logger: pino({ level: "fatal" }), reuploadRequest: sock.updateMediaMessage }));
    const bytes = await fetchBytes(message);
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes?.buffer || bytes || []);
    if (!buffer.length) throw Object.assign(new Error("That voice note was empty."), { code: "VOICE_NOTE_EMPTY" });
    if (buffer.length > MAX_VOICE_BYTES)
      throw Object.assign(new Error("That voice note is too long to listen to."), { code: "VOICE_NOTE_TOO_LARGE" });
    return buffer;
  }

  async function handleIncoming(message) {
    if (!message?.message || message.message.protocolMessage || message.key?.remoteJid === "status@broadcast")
      return false;
    if (loopGuard?.consume(message.key?.id)) return false;
    const text = textFromMessage(message.message);
    if (isGroupJid(message.key?.remoteJid)) {
      // A group she was added to is not permission to talk. It has to be enabled, the
      // owner has to be the one speaking, and the message has to be meant for her.
      if (!(await isGroupAllowed(message.key.remoteJid))) return false;
      if (!isOwnerSender(sock, message, env)) return false;
      if (!addressedToHer(sock, message, text)) return false;
    } else if (!isOwnerSelfChat(sock, message) && !isOwnerSender(sock, message, env)) return false;
    if (text) {
      for (const handler of ownerMessageHandlers) await handler(message, text);
      return true;
    }
    // A voice note used to die here with no reply and no audit row. It is only
    // claimed as handled when something is actually listening for it.
    const audio = message.message.audioMessage;
    if (audio) {
      if (!ownerVoiceHandlers.size) return false;
      const meta = {
        mimetype: audio.mimetype || "audio/ogg",
        seconds: Number(audio.seconds) || null,
        fileLength: Number(audio.fileLength) || null,
        ptt: Boolean(audio.ptt),
      };
      for (const handler of ownerVoiceHandlers) await handler(message, meta);
      return true;
    }
    return false;
  }

  return {
    name: "whatsapp",
    start: async () => {},
    stop: async () => {
      connected = false;
      ownerMessageHandlers.clear();
      ownerVoiceHandlers.clear();
    },
    isConnected: () => connected,
    setConnected: (value) => {
      connected = Boolean(value);
    },
    onOwnerMessage(handler) {
      if (typeof handler !== "function") throw new TypeError("Owner message handler must be a function");
      ownerMessageHandlers.add(handler);
      return () => ownerMessageHandlers.delete(handler);
    },
    onOwnerVoice(handler) {
      if (typeof handler !== "function") throw new TypeError("Owner voice handler must be a function");
      ownerVoiceHandlers.add(handler);
      return () => ownerVoiceHandlers.delete(handler);
    },
    downloadAudio,
    handleIncoming,
    sendText(to, text, options) {
      if (capturing) {
        capturing.push({ to: String(to), text: String(text) });
        return Promise.resolve();
      }
      if (!connected) return Promise.reject(new Error("WhatsApp is not connected"));
      return sendQueue.sendText(to, text, options);
    },
    /** Everything sent through the transport while `fn` runs is collected, not sent. */
    async captureSends(fn) {
      const previous = capturing;
      const collected = [];
      capturing = collected;
      try {
        await fn();
      } finally {
        capturing = previous;
      }
      return collected;
    },
    sendDocument(to, file, options) {
      if (!connected) return Promise.reject(new Error("WhatsApp is not connected"));
      return sendQueue.sendDocument(to, file, options);
    },
    sendAudio(to, file, options) {
      if (!connected) return Promise.reject(new Error("WhatsApp is not connected"));
      return sendQueue.sendAudio(to, file, options);
    },
    sendImage(to, file, options) {
      if (!connected) return Promise.reject(new Error("WhatsApp is not connected"));
      return sendQueue.sendImage(to, file, options);
    },
  };
}
