import { downloadMediaMessage } from "@whiskeysockets/baileys";
import pino from "pino";
import normaliseJidToPN from "../../normaliseJidToPN.js";

const MAX_VOICE_BYTES = 24 * 1024 * 1024;

function textFromMessage(message) {
  return (message?.conversation || message?.extendedTextMessage?.text || "").trim();
}

export async function isOwnerSelfChat(sock, message) {
  if (message?.key?.fromMe !== true) return false;
  const remoteJid = message.key.remoteJid;
  if (typeof remoteJid !== "string" || remoteJid.endsWith("@g.us") || remoteJid === "status@broadcast") return false;

  const ownJids = new Set();
  if (sock.user?.id) {
    ownJids.add(sock.user.id.split(":")[0]);
    ownJids.add(sock.user.id.split(":")[0].split("@")[0] + "@s.whatsapp.net");
  }
  if (sock.user?.lid) ownJids.add(sock.user.lid.split(":")[0]);
  if (ownJids.has(remoteJid)) return true;

  try {
    const ownerPhone = await normaliseJidToPN(sock, sock.user?.id || sock.user?.lid);
    const remotePhone = await normaliseJidToPN(sock, remoteJid);
    return Boolean(ownerPhone && remotePhone && ownerPhone === remotePhone);
  } catch {
    return false;
  }
}

export function createWhatsAppTransport({ sock, sendQueue, loopGuard, downloadMedia = null }) {
  if (!sock || !sendQueue) throw new TypeError("WhatsApp transport requires a socket and sendQueue");
  let connected = false;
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
    if (!(await isOwnerSelfChat(sock, message))) return false;
    const text = textFromMessage(message.message);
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
      if (!connected) return Promise.reject(new Error("WhatsApp is not connected"));
      return sendQueue.sendText(to, text, options);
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
