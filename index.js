import { useMultiFileAuthState, makeCacheableSignalKeyStore, makeWASocket, Browsers } from "@whiskeysockets/baileys";
import { configDotenv } from "dotenv";
configDotenv({
  quiet: true,
  path: "./config.env",
});
import pino from "pino";
import { print } from "./lib/log.js";
import { handleGroupUpdate, handleMessage } from "./lib/handlers.js";
import store from "./lib/store.js";
import { explicitLog } from "./lib/log.js";
import messagem from "./lib/message.js";
import { initSpectra, onWhatsAppCall } from "./lib/spectra/index.js";
import { createReconnectBackoff, requiresManualWhatsAppRelink } from "./lib/spectra/reconnect.js";
import { openSpectraDb } from "./lib/spectra/db.js";
import { loadMellowFeatureOverrides } from "./lib/spectra/mellow-settings.js";
import { hasWhatsAppSession, whatsappCredsPath, whatsappSessionDir } from "./lib/spectra/whatsappSession.js";
import { resolveWaWebVersion, versionOption } from "./lib/spectra/waWebVersion.js";
print("info", "Automatic updates are disabled. Update this bot manually from a trusted repository.");
let hasSent = false;
let sock;
let isRestarting = false;
const reconnectBackoff = createReconnectBackoff();
let reconnectTimer = null;
let connectedStabilityTimer = null;
let whatsappManualRelinkNotified = false;

async function startBot() {
  if (process.env.SPECTRA_WEB_PASSPHRASE_HASH) loadMellowFeatureOverrides(openSpectraDb());
  const { state, saveCreds } = await useMultiFileAuthState(whatsappSessionDir(process.env));
  const logger = pino({ level: "fatal" });
  // A stale announced web version is rejected at link time and can drop a valid session.
  const { version, source } = await resolveWaWebVersion();
  if (source === "bundled") print("info", "Could not reach WhatsApp for its current web version; using the bundled one.");
  sock = makeWASocket({
    auth: state,
    creds: state.creds,
    ...versionOption(version),
    keys: makeCacheableSignalKeyStore(state.keys, logger.child({ level: "fatal" })),
    logger: logger.child({ level: "fatal" }),
    generateHighQualityLinkPreview: true,
    syncFullHistory: false,
    getMessage: async (key) => {
      const msgId = key.id;
      explicitLog("Getting message from DB");
      const message = await store.getMessage(msgId);
      return message || "";
    },
    shouldSyncHistoryMessage: () => false,
    // Baileys prints a local QR for first-time pairing; credentials stay on this host.
    printQRInTerminal: true,
    browser: Browsers.android("Mellow"),
    markOnlineOnConnect: process.env.ALWAYS_ONLINE === "true" || false,
  });
  const spectraRuntime = await initSpectra({ sock, contactStore: store });
  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", async ({ connection, lastDisconnect }) => {
    if (connection === "open") {
      spectraRuntime?.whatsapp.setConnected(true);
      spectraRuntime?.events.emit("event", { type: "status", ts: Date.now(), transport: "whatsapp", connected: true });
      whatsappManualRelinkNotified = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      if (connectedStabilityTimer) clearTimeout(connectedStabilityTimer);
      connectedStabilityTimer = setTimeout(() => {
        reconnectBackoff.reset();
        connectedStabilityTimer = null;
      }, 60_000);
      isRestarting = false;
      const user = sock.user.id.split(":")[0] + "@s.whatsapp.net";
      if (!hasSent) {
        const text = await messagem();
        await sock.sendMessage(user, { text: text });
        hasSent = true;
      }
      print("connection", "Connected to whatsapp");
      // A group's name is whatever WhatsApp calls it now, not a label typed once.
      void spectraRuntime?.refreshGroupLabels?.().catch(() => {});
    } else if (connection === "close") {
      spectraRuntime?.whatsapp.setConnected(false);
      spectraRuntime?.events.emit("event", { type: "status", ts: Date.now(), transport: "whatsapp", connected: false });
      if (connectedStabilityTimer) clearTimeout(connectedStabilityTimer);
      connectedStabilityTimer = null;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const needsManualRelink = requiresManualWhatsAppRelink(statusCode);
      if (needsManualRelink) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = null;
        isRestarting = false;
        print("connection", "WhatsApp session needs manual re-link; automatic reconnect stopped.");
        if (!whatsappManualRelinkNotified) {
          whatsappManualRelinkNotified = true;
          void spectraRuntime
            ?.sendProactive(
              "WhatsApp disconnected or requires manual re-link. Check the linked account, then reconnect it manually.",
              {
                kind: "connection",
              },
            )
            .catch(() => {});
        }
        return;
      }
      if (!isRestarting) scheduleReconnect();
    }
  });

  sock.ev.on("messages.upsert", async (message) => {
    try {
      await handleMessage(sock, message);
    } catch (error) {
      console.error("Error in message handler:", error);
    }
  });

  // A call can never reach her, so it is declined and answered by text instead.
  sock.ev.on("call", async (calls) => {
    try {
      await onWhatsAppCall(sock, calls);
    } catch (error) {
      print("error", "Error in call handler: " + error.message);
    }
  });

  sock.ev.on("group-participants.update", async (update) => {
    try {
      await handleGroupUpdate(sock, update);
    } catch (error) {
      print("error", "Error in group participants update handler: " + error.message);
    }
  });

  sock.ev.on("contacts.update", async (update) => {
    try {
      for (const contact of update) {
        store.saveContact(contact);
      }
    } catch (error) {
      print("error", "Error in contacts update handler: " + error.message);
    }
  });
  sock.ev.on("contacts.upsert", async (update) => {
    try {
      for (const contact of update) {
        store.saveContact(contact);
      }
    } catch (error) {
      print("error", "Error in contacts upsert handler: " + error.message);
    }
  });

  sock.ev.on("messaging-history.set", async (update) => {
    const { messages, contacts } = update;
    try {
      if (!messages || !contacts) {
        print("error", "Received messaging history set without messages or contacts");
        return;
      }
      explicitLog(`Received messaging history set with ${messages.length} messages and ${contacts.length} contacts`);
      for (const message of messages) {
        await store.saveMessage(message);
      }
      for (const contact of contacts) {
        store.saveContact(contact);
      }
    } catch (error) {
      print("error", "Error in messaging history set handler: " + error.message);
    }
  });

  return sock;
}

function scheduleReconnect() {
  if (isRestarting) return;
  isRestarting = true;
  const delay = reconnectBackoff.nextDelay();
  print("connection", `WhatsApp reconnect scheduled in ${delay} ms.`);
  reconnectTimer = setTimeout(async () => {
    isRestarting = false;
    reconnectTimer = null;
    try {
      await startBot();
    } catch {
      print("error", "WhatsApp reconnect attempt failed; another bounded retry will be scheduled.");
      scheduleReconnect();
    }
  }, delay);
}

/**
 * Telegram-only startup: no Baileys socket is created when the operator sets
 * WHATSAPP_ENABLED=false, so Spectra can run without pairing a WhatsApp account.
 * WhatsApp plugins/handlers stay loaded but simply never receive events.
 */
async function startTelegramOnly() {
  if (process.env.SPECTRA_WEB_PASSPHRASE_HASH) loadMellowFeatureOverrides(openSpectraDb());
  print("info", "WHATSAPP_ENABLED=false — starting Spectra with Telegram only.");
  await initSpectra({ contactStore: store });
}

if (process.env.WHATSAPP_ENABLED === "false") {
  startTelegramOnly().catch((error) =>
    print("error", "Telegram-only startup failed: " + (error?.message || "unknown error")),
  );
} else {
  // A half-start is worse than a refusal: the bot would look alive while no
  // WhatsApp message can ever arrive. Say what to run instead.
  if (!hasWhatsAppSession()) {
    print(
      "error",
      `WHATSAPP_ENABLED is on but no linked session exists (${whatsappCredsPath()}). Run "node scripts/whatsapp-pair.js" on this host, or set WHATSAPP_ENABLED=false.`,
    );
    process.exit(1);
  }
  startBot().catch(() => {
    print("error", "WhatsApp startup failed; a bounded reconnect will be scheduled.");
    scheduleReconnect();
  });
}
