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
import { initSpectra, onWhatsAppCall, onWhatsAppGroupUpdate, onWhatsAppReceipts } from "./lib/spectra/index.js";
import { createOpenWatchdog, createReconnectBackoff, requiresManualWhatsAppRelink } from "./lib/spectra/reconnect.js";
import { createDropLog, createLagMonitor, formatUptime } from "./lib/spectra/stability.js";
import { openSpectraDb } from "./lib/spectra/db.js";
import { loadMellowFeatureOverrides } from "./lib/spectra/mellow-settings.js";
import { hasWhatsAppSession, whatsappCredsPath, whatsappSessionDir } from "./lib/spectra/whatsappSession.js";
import { archiveDeadSession, normalizePhoneDigits, startWhatsAppPairing } from "./lib/spectra/whatsappLink.js";
import { renderQrPng } from "./lib/spectra/whatsappQr.js";
import { webApiEnabled } from "./lib/spectra/api/auth.js";
import { resolveWaWebVersion, versionOption } from "./lib/spectra/waWebVersion.js";
print("info", "Automatic updates are disabled. Update this bot manually from a trusted repository.");
let hasSent = false;
let sock;
let isRestarting = false;
const reconnectBackoff = createReconnectBackoff();
// Every drop is counted, and a stalled event loop is reported: together they say whether
// the fifty-minute disconnects come from this machine or from WhatsApp's side.
const whatsappDrops = createDropLog();
let lastOpenAt = null;
const lagMonitor = createLagMonitor({
  onStall: ({ lateMs, at }) =>
    print(
      "connection",
      `Event loop was blocked for ${(lateMs / 1000).toFixed(1)}s at ${new Date(at).toISOString()}; WhatsApp cannot acknowledge anything while that happens.`,
    ),
});
let reconnectTimer = null;
let connectedStabilityTimer = null;
// A fresh socket that never reports "open" used to hang the reconnect loop with no
// evidence beyond a missing "Connected" line. Bound it and rebuild instead.
const openWatchdog = createOpenWatchdog({
  timeoutMs: Number(process.env.WHATSAPP_OPEN_WATCHDOG_MS) || 120_000,
  onTimeout: () => {
    if (whatsappState.connected || !sock) return;
    print("connection", "WhatsApp did not open in time; closing the socket and retrying.");
    retireSocket();
    if (!isRestarting) scheduleReconnect();
  },
});
let whatsappManualRelinkNotified = false;
// What the owner can be told from Telegram when WhatsApp is the broken side.
const whatsappState = { connected: false, jid: null, lastClose: null };
// Set while the owner unlinks on purpose, so the socket close it causes is not read
// as a dropped connection and handed to the reconnect loop.
let whatsappUnlinking = false;
let pendingWhatsAppLink = null;
let pendingWhatsAppQr = null;
// WhatsApp rotates the code every ~20s; sending each one is useful, sending fifty is noise.
const MAX_QR_IMAGES = 8;

function whatsappLinkDisabled() {
  return process.env.WHATSAPP_ENABLED === "false";
}

function whatsappStatusText() {
  if (whatsappLinkDisabled()) {
    return "WhatsApp is turned off by configuration (WHATSAPP_ENABLED=false). Set it back to true in config.env and restart to use it.";
  }
  const lines = [];
  if (whatsappState.connected) {
    const number = whatsappState.jid ? whatsappState.jid.split("@")[0] : "";
    lines.push(number ? `WhatsApp: connected as ${number}.` : "WhatsApp: connected.");
  } else {
    lines.push("WhatsApp: not connected.");
    const close = whatsappState.lastClose;
    if (close) {
      const reason = close.needsManualRelink
        ? "logged out — WhatsApp needs a fresh link"
        : "dropped, reconnecting automatically";
      lines.push(`Last close: ${close.status ? `status ${close.status}, ` : ""}${reason}.`);
    }
  }
  if (pendingWhatsAppLink) {
    lines.push(
      `Pairing code waiting: ${pendingWhatsAppLink.code} — WhatsApp → Settings → Linked devices → Link with phone number.`,
    );
  } else if (pendingWhatsAppQr) {
    lines.push(
      `QR pairing in progress: scan the newest QR image I sent (${pendingWhatsAppQr.sent} sent) — WhatsApp → Settings → Linked devices → Link a device.`,
    );
  } else if (!whatsappState.connected) {
    lines.push("To link this number again: /whatsapp qr (scan with the phone), or /whatsapp link <number> (type a code instead).");
  }
  return lines.join("\n");
}

/**
 * Links a new device with an eight-character code and reports the code in chat.
 * The old session is archived first because WhatsApp refuses to resume a
 * logged-out one, and the pairing script refuses to overwrite a session.
 */
async function linkWhatsApp(number, { notify = async () => {} } = {}) {
  if (whatsappLinkDisabled()) return whatsappStatusText();
  const phoneDigits = normalizePhoneDigits(number);
  if (!phoneDigits) {
    return "Give the number in international form, digits only — for example: /whatsapp link 2348012345678";
  }
  if (whatsappState.connected) {
    return "WhatsApp is connected right now, so nothing needs linking. If it drops, /whatsapp reconnect retries it.";
  }
  if (pendingWhatsAppLink) {
    return `A pairing code is already waiting: ${pendingWhatsAppLink.code}. Enter that one, or try again after it lapses.`;
  }
  if (pendingWhatsAppQr) return "A QR pairing is already running. Scan the newest QR image I sent, or wait for it to lapse.";
  const sessionDir = whatsappSessionDir(process.env);
  let archived;
  try {
    archived = archiveDeadSession({ sessionDir });
  } catch (error) {
    return `I could not move the dead session aside (${error?.message || "unknown error"}), so pairing cannot start safely.`;
  }
  const attempt = startWhatsAppPairing({ phoneDigits, sessionDir, cwd: process.cwd() });
  let code;
  try {
    code = await attempt.code;
  } catch (error) {
    return `Pairing could not start: ${error?.message || "unknown error"}.`;
  }
  pendingWhatsAppLink = { code, phoneDigits, at: Date.now() };
  void attempt.done.then(async (result) => {
    pendingWhatsAppLink = null;
    if (!result.ok) {
      await notify(`WhatsApp pairing failed: ${result.message}`).catch(() => {});
      return;
    }
    // Sent before the socket is rebuilt: the runtime that carries this notice is
    // replaced by the one startBot() creates.
    await notify("WhatsApp linked. Bringing the socket back up now.").catch(() => {});
    try {
      await startBot();
    } catch {
      await notify("WhatsApp is linked but the socket did not come up. /whatsapp reconnect will try again.").catch(
        () => {},
      );
    }
  });
  const lines = [
    `Pairing code: ${code}`,
    "On the phone: WhatsApp → Settings → Linked devices → Link with phone number, then type it in.",
    "The code expires in a few minutes; /whatsapp link <number> starts a fresh one.",
  ];
  if (archived) lines.push(`The dead session was archived to ${archived}/, not deleted.`);
  return lines.join("\n");
}

/**
 * Links a device by QR instead of a typed code.
 *
 * This is the flow WhatsApp puts in front of a human: the phone that holds the
 * account points its camera at the screen. It matters here because the pairing
 * code is the part that keeps failing — WhatsApp accepts it and then refuses the
 * device. Every rotation is drawn on this host and sent as an image, so the last
 * QR in the chat is always the live one.
 */
async function linkWhatsAppQr({ notify = async () => {}, sendQr = async () => {} } = {}) {
  if (whatsappLinkDisabled()) return whatsappStatusText();
  if (whatsappState.connected) {
    return "WhatsApp is connected right now, so nothing needs linking. If it drops, /whatsapp reconnect retries it.";
  }
  if (pendingWhatsAppLink) {
    return `A pairing code is already waiting: ${pendingWhatsAppLink.code}. Enter that one, or wait for it to lapse.`;
  }
  if (pendingWhatsAppQr) return "A QR pairing is already running. Scan the newest QR image I sent, or wait for it to lapse.";

  const sessionDir = whatsappSessionDir(process.env);
  let archived;
  try {
    archived = archiveDeadSession({ sessionDir });
  } catch (error) {
    return `I could not move the dead session aside (${error?.message || "unknown error"}), so pairing cannot start safely.`;
  }

  // Set before spawning: the child can emit its first code on the next tick.
  pendingWhatsAppQr = { sent: 0, at: Date.now() };
  let attempt;
  try {
    attempt = startWhatsAppPairing({
      mode: "qr",
      sessionDir,
      cwd: process.cwd(),
      onQr: async (payload) => {
        const pending = pendingWhatsAppQr;
        if (!pending || pending.sent >= MAX_QR_IMAGES) return;
        pending.sent += 1;
        await sendQr(await renderQrPng(payload));
      },
    });
  } catch (error) {
    pendingWhatsAppQr = null;
    return `QR pairing could not start: ${error?.message || "unknown error"}.`;
  }

  try {
    await attempt.code;
  } catch (error) {
    pendingWhatsAppQr = null;
    attempt.stop();
    return `QR pairing could not start: ${error?.message || "unknown error"}.`;
  }

  void attempt.done.then(async (result) => {
    pendingWhatsAppQr = null;
    if (!result.ok) {
      await notify(`WhatsApp QR pairing failed: ${result.message}`).catch(() => {});
      return;
    }
    await notify("WhatsApp linked. Bringing the socket back up now.").catch(() => {});
    try {
      await startBot();
    } catch {
      await notify("WhatsApp is linked but the socket did not come up. /whatsapp reconnect will try again.").catch(
        () => {},
      );
    }
  });

  const lines = [
    "Here is the QR code — the newest image I send is the one that works; WhatsApp rotates it every 20 seconds.",
    "On the phone: WhatsApp → Settings → Linked devices → Link a device, then scan it.",
    "/whatsapp shows whether the link landed.",
  ];
  if (archived) lines.push(`The dead session was archived to ${archived}/, not deleted.`);
  return lines.join("\n");
}

async function reconnectWhatsApp() {
  if (whatsappLinkDisabled()) return whatsappStatusText();
  if (whatsappState.connected) return "WhatsApp is connected already.";
  if (pendingWhatsAppLink) return `Pairing is in progress: enter code ${pendingWhatsAppLink.code} on the phone.`;
  if (pendingWhatsAppQr) return "A QR pairing is in progress: scan the newest QR image I sent.";
  if (!hasWhatsAppSession()) {
    return "No linked session is saved on this host, so there is nothing to reconnect. Use /whatsapp link <number>.";
  }
  try {
    await startBot();
  } catch {
    return "The reconnect attempt failed to start; /whatsapp will show what WhatsApp said.";
  }
  return "Reconnecting now — send /whatsapp in a few seconds to see the result.";
}

/** Structured state for the dashboard, where the text form is not enough to render. */
function whatsappSnapshot() {
  return {
    enabled: !whatsappLinkDisabled(),
    connected: whatsappState.connected,
    jid: whatsappState.jid,
    number: whatsappState.jid ? whatsappState.jid.split("@")[0] : null,
    lastClose: whatsappState.lastClose,
    hasSession: hasWhatsAppSession(),
    pairing: pendingWhatsAppLink
      ? { mode: "code", code: pendingWhatsAppLink.code, at: pendingWhatsAppLink.at }
      : pendingWhatsAppQr
        ? { mode: "qr", sent: pendingWhatsAppQr.sent, at: pendingWhatsAppQr.at }
        : null,
  };
}

/**
 * Forgets the linked device on purpose: the old credentials are archived, not
 * deleted, and the socket is closed before the folder moves so it cannot write a
 * fresh creds file into the archived directory.
 */
async function unlinkWhatsApp() {
  if (whatsappLinkDisabled()) return { ok: false, message: whatsappStatusText() };
  if (pendingWhatsAppLink || pendingWhatsAppQr)
    return { ok: false, message: "Pairing is in progress; wait for it to finish or lapse before unlinking." };
  const sessionDir = whatsappSessionDir(process.env);
  let archived = null;
  if (hasWhatsAppSession()) {
    whatsappUnlinking = true;
    try {
      sock?.end?.(undefined);
    } catch {
      // Closing is best-effort; the archived folder is what makes the device unlinked.
    }
    try {
      archived = archiveDeadSession({ sessionDir });
    } catch (error) {
      whatsappUnlinking = false;
      return { ok: false, message: `The session could not be archived (${error?.message || "unknown error"}).` };
    }
  }
  whatsappState.connected = false;
  whatsappState.jid = null;
  whatsappState.lastClose = { status: null, at: Date.now(), needsManualRelink: true };
  return {
    ok: true,
    archived,
    message: archived
      ? "This device is unlinked. The old session was archived beside the session folder, not deleted."
      : "No linked session was stored on this host, so there was nothing to unlink.",
  };
}

const whatsappControl = {
  status: whatsappStatusText,
  snapshot: whatsappSnapshot,
  link: linkWhatsApp,
  qr: linkWhatsAppQr,
  reconnect: reconnectWhatsApp,
  unlink: unlinkWhatsApp,
};

/**
 * Closes the current socket without letting its close event start a second reconnect.
 * Two live sockets sharing one credentials folder is how a reconnect loop turns into
 * duplicate messages and server-side session invalidation.
 */
function retireSocket() {
  const dying = sock;
  sock = null;
  if (!dying) return;
  try {
    dying.end?.(undefined);
  } catch {
    // Best-effort: the socket is being replaced either way.
  }
}

async function startBot() {
  // A manual reconnect, or a watchdog retry, must not leave the previous socket alive.
  retireSocket();
  if (webApiEnabled()) loadMellowFeatureOverrides(openSpectraDb());
  const { state, saveCreds } = await useMultiFileAuthState(whatsappSessionDir(process.env));
  const logger = pino({ level: "fatal" });
  // A stale announced web version is rejected at link time and can drop a valid session.
  const { version, source } = await resolveWaWebVersion();
  if (source === "bundled") print("info", "Could not reach WhatsApp for its current web version; using the bundled one.");
  const socket = makeWASocket({
    auth: state,
    creds: state.creds,
    ...versionOption(version),
    // Baileys calls the line lost once nothing has arrived for keepAlive + 5s. The bundled
    // default is 30s, so a 35s stall on the link showed up as a drop and a reconnect; every
    // one of those was a hole in what she received. A minute of patience costs nothing and
    // does not pretend a genuinely dead line is alive, because the ping still has to return.
    keepAliveIntervalMs: 60_000,
    connectTimeoutMs: 60_000,
    keys: makeCacheableSignalKeyStore(state.keys, logger.child({ level: "fatal" })),
    // Warnings only: the socket logger used to be silenced at fatal, so every
    // "WhatsApp closed (status 500) — Stream Errored (ack)" arrived with no reason
    // attached. Baileys' warnings are a few lines per incident, and they name the
    // stanza the server objected to.
    logger: logger.child({ level: "warn" }),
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
  sock = socket;
  const spectraRuntime = await initSpectra({ sock, contactStore: store, whatsappControl });
  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", async ({ connection, lastDisconnect }) => {
    // Events from a socket that has already been replaced belong to the old line.
    if (sock !== socket) return;
    if (connection === "open") {
      openWatchdog.disarm();
      spectraRuntime?.whatsapp.setConnected(true);
      spectraRuntime?.events.emit("event", { type: "status", ts: Date.now(), transport: "whatsapp", connected: true });
      whatsappManualRelinkNotified = false;
      whatsappState.connected = true;
      whatsappState.jid = sock.user?.id ? sock.user.id.split(":")[0] + "@s.whatsapp.net" : null;
      whatsappState.lastClose = null;
      lastOpenAt = Date.now();
      lagMonitor.start();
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
      // A group she was removed from while offline is found here, not at the next message.
      void spectraRuntime?.reconcileGroups?.().catch(() => {});
      // Statuses are only pushed to a device subscribed to their author, and a fresh
      // connection starts with no subscriptions at all.
      void spectraRuntime?.refreshStatusSubscriptions?.().catch(() => {});
      // A week's worth of failures becomes lessons once, quietly, on a fresh line —
      // nothing is due most of the time, so this costs one query.
      void spectraRuntime?.runSelfReview?.().catch(() => {});
    } else if (connection === "close") {
      openWatchdog.disarm();
      if (whatsappUnlinking) {
        whatsappUnlinking = false;
        isRestarting = false;
        return;
      }
      spectraRuntime?.events.emit("event", { type: "status", ts: Date.now(), transport: "whatsapp", connected: false });
      if (connectedStabilityTimer) clearTimeout(connectedStabilityTimer);
      connectedStabilityTimer = null;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      // The status alone cannot say whether the link is gone, so the message travels
      // with it; without it a stream error is invisible after the fact.
      const reason = String(lastDisconnect?.error?.message || "").slice(0, 120);
      const needsManualRelink = requiresManualWhatsAppRelink(statusCode);
      // The reason travels with the status, so the hole she was absent for is on the
      // record with what caused it, not just "disconnected".
      spectraRuntime?.whatsapp.setConnected(false, { status: statusCode || null, needsRelink: needsManualRelink });
      whatsappState.connected = false;
      whatsappState.jid = null;
      whatsappState.lastClose = { status: statusCode || null, at: Date.now(), needsManualRelink };
      // The status code is the only evidence of *why* a session dropped, so it is
      // always logged: 401/403 mean the device was removed, 440 means another device
      // took the session, and 408/428/500 are stream errors that reconnect fine.
      const uptime = lastOpenAt ? formatUptime(Date.now() - lastOpenAt) : "unknown";
      const drops = whatsappDrops.record({ status: statusCode || null, reason });
      lagMonitor.stop();
      print(
        "connection",
        `WhatsApp closed${statusCode ? ` (status ${statusCode})` : ""}${reason ? ` — ${reason}` : ""} after ${uptime} up (${drops} drop${drops === 1 ? "" : "s"} this hour)${needsManualRelink ? "; needs a fresh link" : "; reconnecting"}.`,
      );
      if (needsManualRelink) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = null;
        isRestarting = false;
        print("connection", "WhatsApp session needs manual re-link; automatic reconnect stopped.");
        if (!whatsappManualRelinkNotified) {
          whatsappManualRelinkNotified = true;
          void spectraRuntime
            ?.sendProactive(
              `WhatsApp is logged out${statusCode ? ` (status ${statusCode})` : ""}, so nothing can be received or sent there. Reply /whatsapp link <your number> and I will send the pairing code here.`,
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
    if (sock !== socket) return;
    try {
      await handleMessage(socket, message);
    } catch (error) {
      console.error("Error in message handler:", error);
    }
  });

  // Delivery receipts for what she sent: the one proof a reply reached his phone.
  sock.ev.on("messages.update", (updates) => {
    if (sock !== socket) return;
    try {
      onWhatsAppReceipts(socket, updates);
    } catch (error) {
      print("error", "Error in receipt handler: " + error.message);
    }
  });

  // A call can never reach her, so it is declined and answered by text instead.
  sock.ev.on("call", async (calls) => {
    if (sock !== socket) return;
    try {
      await onWhatsAppCall(socket, calls);
    } catch (error) {
      print("error", "Error in call handler: " + error.message);
    }
  });

  sock.ev.on("group-participants.update", async (update) => {
    if (sock !== socket) return;
    try {
      await handleGroupUpdate(sock, update);
      await onWhatsAppGroupUpdate(socket, update);
    } catch (error) {
      print("error", "Error in group participants update handler: " + error.message);
    }
  });

  sock.ev.on("contacts.update", async (update) => {
    if (sock !== socket) return;
    try {
      for (const contact of update) {
        store.saveContact(contact);
      }
    } catch (error) {
      print("error", "Error in contacts update handler: " + error.message);
    }
  });
  sock.ev.on("contacts.upsert", async (update) => {
    if (sock !== socket) return;
    try {
      for (const contact of update) {
        store.saveContact(contact);
      }
    } catch (error) {
      print("error", "Error in contacts upsert handler: " + error.message);
    }
  });

  sock.ev.on("messaging-history.set", async (update) => {
    if (sock !== socket) return;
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

  openWatchdog.arm();
  return socket;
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
async function startTelegramOnly(reason = "WHATSAPP_ENABLED=false") {
  if (webApiEnabled()) loadMellowFeatureOverrides(openSpectraDb());
  print("info", `${reason} — starting Spectra with Telegram and the web dashboard only.`);
  await initSpectra({ contactStore: store, whatsappControl });
}

if (process.env.WHATSAPP_ENABLED === "false") {
  startTelegramOnly().catch((error) =>
    print("error", "Telegram-only startup failed: " + (error?.message || "unknown error")),
  );
} else {
  if (!hasWhatsAppSession()) {
    // With no linked session the socket has nothing to log in with, but refusing to
    // start would also take down the dashboard — the only place a QR can be shown.
    // So the web surface starts empty, and linking fills it in.
    if (webApiEnabled()) {
      startTelegramOnly("No WhatsApp session is linked yet").catch((error) =>
        print("error", "Startup without WhatsApp failed: " + (error?.message || "unknown error")),
      );
    } else {
      print(
        "error",
        `WHATSAPP_ENABLED is on but no linked session exists (${whatsappCredsPath()}). Run "node scripts/whatsapp-pair.js" on this host, set WHATSAPP_ENABLED=false, or start the web API to link from the dashboard.`,
      );
      process.exit(1);
    }
  } else {
    startBot().catch((error) => {
      // The reason has to be on the record: a bare "startup failed" made a crash
      // loop look like a network problem.
      print("error", "WhatsApp startup failed; a bounded reconnect will be scheduled.");
      if (error?.stack) print("error", String(error.stack).split("\n").slice(0, 6).join("\n"));
      scheduleReconnect();
    });
  }
}
