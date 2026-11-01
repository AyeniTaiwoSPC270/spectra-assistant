import { print } from "../log.js";
import { openSpectraDb } from "./db.js";
import { chat } from "./brain.js";
import { createProvider, NoModelConfiguredError } from "./providers/index.js";
import { createLoopGuard } from "./loopGuard.js";
import { createSendQueue } from "./sendQueue.js";
import { createWhatsAppTransport } from "./transports/whatsapp.js";

let activeRuntime = null;

export function initSpectra({ sock, db = openSpectraDb(), provider, env = process.env } = {}) {
  if (!sock) throw new TypeError("Spectra initialization requires the Baileys socket");
  if (env.SPECTRA_ENABLED === "false") {
    print("info", "Spectra is disabled by configuration.");
    return null;
  }

  if (activeRuntime && activeRuntime.sock !== sock) activeRuntime.stop();
  const loopGuard = createLoopGuard();
  const sendQueue = createSendQueue({
    sendMessage: sock.sendMessage.bind(sock),
    loopGuard,
  });
  const whatsapp = createWhatsAppTransport({ sock, sendQueue, loopGuard });
  const aiProvider = provider || createProvider({ db, env });

  whatsapp.onOwnerMessage(async (message, text) => {
    try {
      const response = await chat({
        text,
        transport: "whatsapp",
        db,
        provider: aiProvider,
        timezone: env.TIMEZONE || "Africa/Lagos",
      });
      await whatsapp.sendText(message.key.remoteJid, response.text);
    } catch (error) {
      const reply =
        error instanceof NoModelConfiguredError
          ? "No model is configured for Spectra chat yet. Set SPECTRA_ROUTE_CHAT in the server environment."
          : "Spectra could not safely prepare a reply. Please try again later.";
      print("error", `Spectra reply failed (${error.code || error.name || "error"})`);
      await whatsapp.sendText(message.key.remoteJid, reply).catch(() => {});
    }
  });

  const runtime = {
    sock,
    db,
    provider: aiProvider,
    whatsapp,
    loopGuard,
    sendQueue,
    stop() {
      whatsapp.stop();
      loopGuard.clear();
      if (activeRuntime === runtime) activeRuntime = null;
    },
  };
  activeRuntime = runtime;
  return runtime;
}

export async function onWhatsAppMessage(sock, message) {
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  return activeRuntime.whatsapp.handleIncoming(message);
}

/** Called in the Mellow pipeline after its normal message-save step. */
export function shouldIgnoreLoopMessage(sock, messageId) {
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  return activeRuntime.loopGuard.consume(messageId);
}
