import normaliseJidToPN from "../../normaliseJidToPN.js";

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

export function createWhatsAppTransport({ sock, sendQueue, loopGuard }) {
  if (!sock || !sendQueue) throw new TypeError("WhatsApp transport requires a socket and sendQueue");
  let connected = false;
  const ownerMessageHandlers = new Set();

  async function handleIncoming(message) {
    if (!message?.message || message.message.protocolMessage || message.key?.remoteJid === "status@broadcast")
      return false;
    if (loopGuard?.consume(message.key?.id)) return false;
    if (!(await isOwnerSelfChat(sock, message))) return false;
    const text = textFromMessage(message.message);
    if (!text) return false;
    for (const handler of ownerMessageHandlers) await handler(message, text);
    return true;
  }

  return {
    name: "whatsapp",
    start: async () => {},
    stop: async () => {
      connected = false;
      ownerMessageHandlers.clear();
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
