import { downloadMediaMessage } from "@whiskeysockets/baileys";
import pino from "pino";
import { addressedToHer, isGroupJid, isOwnerSelfChat, isOwnerSender } from "../ownerIdentity.js";
import { senderJidOf } from "../guestAccess.js";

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
  // His own words that must be read even without naming her, because they are about
  // this group itself — switching it off is no use if it needs a tag to be heard.
  isAboutThisChat = () => false,
}) {
  if (!sock || !sendQueue) throw new TypeError("WhatsApp transport requires a socket and sendQueue");
  let connected = false;
  // Set while a Mellow command runs on her behalf, so its output can be reported in
  // conversation instead of arriving as a separate message.
  let capturing = null;
  const ownerMessageHandlers = new Set();
  const ownerVoiceHandlers = new Set();
  // Somebody who is not the owner. A separate lane so no owner assumption leaks
  // into a stranger's turn by accident.
  const guestMessageHandlers = new Set();
  // Groups she has not been switched on in. His one request there is the only thing
  // that gets through, so he can hand her a group from inside it instead of hunting
  // for its id.
  const enableRequestHandlers = new Set();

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
    const inGroup = isGroupJid(message.key?.remoteJid);
    // Who is speaking decides the lane. In a group the owner is the participant, or
    // his own phone typing from her account; anybody else is a guest, and a guest
    // still has to be in an enabled group and name her.
    let lane = null;
    if (inGroup) {
      // A group she was added to is not permission to talk. The one exception is his
      // own word inside it, which is how a new group gets switched on.
      if (!(await isGroupAllowed(message.key.remoteJid))) {
        if (!text || !enableRequestHandlers.size) return false;
        if (message.key.fromMe !== true && !isOwnerSender(sock, message, env)) return false;
        let claimed = false;
        for (const handler of enableRequestHandlers) if (await handler(message, text)) claimed = true;
        return claimed;
      }
      if (message.key.fromMe === true || isOwnerSender(sock, message, env)) {
        if (!addressedToHer(sock, message, text) && !isAboutThisChat(text)) return false;
        lane = "owner";
      } else {
        if (!addressedToHer(sock, message, text)) return false;
        lane = "guest";
      }
    } else if (isOwnerSelfChat(sock, message) || isOwnerSender(sock, message, env)) {
      lane = "owner";
    } else if (message.key?.fromMe !== true) {
      // A private stranger. Policy is the caller's: she does not answer them by default.
      lane = "guest";
    }
    if (!lane) return false;
    const meta = {
      lane,
      direct: !inGroup,
      senderJid: lane === "guest" ? senderJidOf(message) : null,
      senderName: typeof message.pushName === "string" ? message.pushName.slice(0, 200) : null,
      groupJid: inGroup ? message.key.remoteJid : null,
    };
    if (text) {
      const handlers = lane === "guest" ? guestMessageHandlers : ownerMessageHandlers;
      if (!handlers.size) return false;
      for (const handler of handlers) await handler(message, text, meta);
      return true;
    }
    // A voice note is her owner's lane only; a stranger's audio is not listened to.
    if (lane === "guest") return false;
    // A voice note used to die here with no reply and no audit row. It is only
    // claimed as handled when something is actually listening for it.
    const audio = message.message.audioMessage;
    if (audio) {
      if (!ownerVoiceHandlers.size) return false;
      const voiceMeta = {
        mimetype: audio.mimetype || "audio/ogg",
        seconds: Number(audio.seconds) || null,
        fileLength: Number(audio.fileLength) || null,
        ptt: Boolean(audio.ptt),
      };
      for (const handler of ownerVoiceHandlers) await handler(message, voiceMeta);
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
      guestMessageHandlers.clear();
      enableRequestHandlers.clear();
    },
    isConnected: () => connected,
    setConnected: (value) => {
      connected = Boolean(value);
    },
    /** The name WhatsApp shows for a group; null when it cannot be read. */
    async groupSubject(jid) {
      if (!isGroupJid(jid)) return null;
      try {
        const metadata = await sock.groupMetadata(jid);
        return metadata?.subject || null;
      } catch {
        return null;
      }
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
    /** Somebody who is not the owner: a named member of an enabled group, or a private stranger. */
    onGuestMessage(handler) {
      if (typeof handler !== "function") throw new TypeError("Guest message handler must be a function");
      guestMessageHandlers.add(handler);
      return () => guestMessageHandlers.delete(handler);
    },
    /** The owner asking, from inside a group that is not on yet, to switch it on. */
    onEnableRequest(handler) {
      if (typeof handler !== "function") throw new TypeError("Enable request handler must be a function");
      enableRequestHandlers.add(handler);
      return () => enableRequestHandlers.delete(handler);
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
