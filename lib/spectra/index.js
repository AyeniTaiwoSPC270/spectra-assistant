import { EventEmitter } from "node:events";
import { print } from "../log.js";
import { createSpectraApi } from "./api/server.js";
import { handleDirectCommand } from "./commands.js";
import { openSpectraDb } from "./db.js";
import { chat } from "./brain.js";
import { createScheduler } from "./scheduler.js";
import { createProvider, NoModelConfiguredError } from "./providers/index.js";
import { createLoopGuard } from "./loopGuard.js";
import { createSendQueue } from "./sendQueue.js";
import { createWhatsAppTransport } from "./transports/whatsapp.js";
import { createTelegramTransport } from "./transports/telegram.js";
import { createMessagingService } from "./messaging.js";

let activeRuntime = null;
let apiService = null;
let apiListening = false;
const runtimeEvents = new EventEmitter();
runtimeEvents.setMaxListeners(0);

function whatsappSelfChatJid(sock) {
  const identity = sock.user?.id || sock.user?.lid;
  if (!identity) return null;
  if (identity.endsWith("@lid")) return identity.split(":")[0];
  return `${identity.split(":")[0].split("@")[0]}@s.whatsapp.net`;
}

function writeTransportAudit(db, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(
      Date.now(),
      event,
      JSON.stringify(detail),
    );
  } catch {
    // Keep transport failure handling functional even if audit storage is unavailable.
  }
}

export async function initSpectra({
  sock,
  db = openSpectraDb(),
  provider,
  env = process.env,
  telegramTransport,
  contactStore = null,
} = {}) {
  if (!sock) throw new TypeError("Spectra initialization requires the Baileys socket");
  if (env.SPECTRA_ENABLED === "false") {
    print("info", "Spectra is disabled by configuration.");
    return null;
  }

  if (activeRuntime && activeRuntime.sock !== sock) await activeRuntime.stop();
  const loopGuard = createLoopGuard();
  const sendQueue = createSendQueue({ sendMessage: sock.sendMessage.bind(sock), loopGuard });
  const whatsapp = createWhatsAppTransport({ sock, sendQueue, loopGuard });
  const telegram =
    telegramTransport ||
    createTelegramTransport({
      token: env.TELEGRAM_BOT_TOKEN,
      ownerId: env.TELEGRAM_OWNER_ID,
      db,
      onError: (detail) => writeTransportAudit(db, "telegram_transport_error", detail),
      onStatus: (connected) =>
        runtimeEvents.emit("event", { type: "status", ts: Date.now(), transport: "telegram", connected }),
    });
  const approvalService = createMessagingService({
    db,
    whatsapp,
    events: runtimeEvents,
    env,
    notifySendFailure: async ({ id }) => {
      const notice = `Spectra could not send approved draft #${id}. It is marked failed and will not be retried automatically.`;
      if (telegram.isConnected() && env.TELEGRAM_OWNER_ID) {
        try {
          await telegram.sendText(String(env.TELEGRAM_OWNER_ID), notice);
          return;
        } catch {
          // Try the connected WhatsApp self-chat as a final owner notification route.
        }
      }
      const selfChat = whatsappSelfChatJid(sock);
      if (whatsapp.isConnected() && selfChat) await whatsapp.sendText(selfChat, notice);
    },
  });
  const aiProvider = provider || createProvider({ db, env });
  const primaryName = env.SPECTRA_PRIMARY === "telegram" ? "telegram" : "whatsapp";
  const timezone = env.TIMEZONE || "Africa/Lagos";

  async function sendOwnerText(origin, destination, text, metadata = {}) {
    const preferred = origin === "telegram" ? telegram : whatsapp;
    const fallback = origin === "telegram" ? whatsapp : telegram;
    const preferredDestination =
      destination ?? (origin === "whatsapp" ? whatsappSelfChatJid(sock) : env.TELEGRAM_OWNER_ID);
    const fallbackDestination = origin === "telegram" ? whatsappSelfChatJid(sock) : env.TELEGRAM_OWNER_ID;

    if (preferred.isConnected() && preferredDestination !== undefined && preferredDestination !== null) {
      try {
        return await preferred.sendText(String(preferredDestination), text);
      } catch {
        // A failed reply falls back to the owner's other configured transport.
      }
    }

    if (fallback.isConnected() && fallbackDestination !== undefined && fallbackDestination !== null) {
      try {
        const result = await fallback.sendText(String(fallbackDestination), text);
        writeTransportAudit(db, "transport_failover", {
          from: origin,
          to: fallback.name,
          kind: metadata.kind || "reply",
        });
        return result;
      } catch {
        // Record one metadata-only failure after both routes have been attempted.
      }
    }
    writeTransportAudit(db, "transport_send_failed", {
      from: origin,
      preferred: preferred.name,
      fallback: fallback.name,
      kind: metadata.kind || "reply",
    });
    throw new Error("No owner transport is available");
  }

  async function chatText(text, transport = "web") {
    const timestamp = Date.now();
    runtimeEvents.emit("event", { type: "message", ts: timestamp, transport, role: "user", text });
    const response = await chat({ text, transport, db, provider: aiProvider, timezone, contactStore });
    runtimeEvents.emit("event", { type: "message", ts: Date.now(), transport, role: "assistant", text: response.text });
    for (const action of response.actions || []) {
      if (action.name === "draft_message" && action.result?.ok)
        runtimeEvents.emit("event", {
          type: "pending_action",
          ts: Date.now(),
          id: action.result.id,
          status: "pending",
        });
    }
    return response;
  }

  async function answerOwnerMessage(origin, message, text) {
    const destination = origin === "whatsapp" ? message.key.remoteJid : message.chat.id;
    const approvalMatch = text.match(/^(yes|approve|no|reject|edit)\s+(\d+)(?:\s+([\s\S]+))?$/i);
    if (approvalMatch) {
      const command = /^(yes|approve)$/i.test(approvalMatch[1])
        ? "approve"
        : /^(no|reject)$/i.test(approvalMatch[1])
          ? "reject"
          : "edit";
      const args = command === "edit" ? [approvalMatch[2], approvalMatch[3] || ""] : [approvalMatch[2]];
      const reply = await handleDirectCommand({
        command,
        args,
        db,
        now: Date.now(),
        timezone,
        transport: origin,
        approvalService,
      });
      await sendOwnerText(origin, destination, reply, { kind: "approval" });
      return;
    }
    const commandText = origin === "telegram" && text.startsWith("/");

    if (commandText) {
      const [rawCommand, ...args] = text.slice(1).trim().split(/\s+/);
      const command = (rawCommand || "help").split("@")[0];
      const reply = await handleDirectCommand({
        command,
        args,
        db,
        now: Date.now(),
        timezone,
        transport: "telegram",
        approvalService,
      });
      await sendOwnerText(origin, destination, reply, { kind: "command" });
      return;
    }

    const generateReply = async () => {
      try {
        const response = await chatText(text, origin);
        await sendOwnerText(origin, destination, response.text, { kind: "reply" });
      } catch (error) {
        const reply =
          error instanceof NoModelConfiguredError
            ? "No model is configured for Spectra chat yet. Set SPECTRA_ROUTE_CHAT in the server environment."
            : "Spectra could not safely prepare a reply. Please try again later.";
        print("error", `Spectra reply failed (${error.code || error.name || "error"})`);
        await sendOwnerText(origin, destination, reply, { kind: "error" }).catch(() => {});
      }
    };

    if (origin === "telegram") await telegram.withTyping(destination, generateReply);
    else await generateReply();
  }

  whatsapp.onOwnerMessage((message, text) => answerOwnerMessage("whatsapp", message, text));
  telegram.onOwnerMessage((message, text) => answerOwnerMessage("telegram", message, text));

  let scheduler;
  const runtime = {
    sock,
    db,
    provider: aiProvider,
    whatsapp,
    telegram,
    events: runtimeEvents,
    approvals: approvalService,
    chatText,
    loopGuard,
    sendQueue,
    get scheduler() {
      return scheduler;
    },
    async sendProactive(text, metadata = {}) {
      const preferred = primaryName === "telegram" ? "telegram" : "whatsapp";
      const destination = preferred === "telegram" ? env.TELEGRAM_OWNER_ID : whatsappSelfChatJid(sock);
      return sendOwnerText(preferred, destination, text, { ...metadata, kind: metadata.kind || "proactive" });
    },
    async stop() {
      await scheduler?.stop();
      whatsapp.stop();
      await telegram.stop();
      loopGuard.clear();
      if (activeRuntime === runtime) activeRuntime = null;
    },
  };
  scheduler = createScheduler({
    db,
    provider: aiProvider,
    timezone,
    env,
    sendText: (text, metadata) => runtime.sendProactive(text, metadata),
  });
  activeRuntime = runtime;
  telegram.start();
  scheduler.start();
  if (env.SPECTRA_WEB_PASSPHRASE_HASH) {
    if (!apiService) apiService = createSpectraApi({ db, runtime, env });
    else apiService.setRuntime(runtime);
    if (!apiListening) {
      try {
        await apiService.listen();
        apiListening = true;
      } catch {
        print("error", "Spectra web API did not start; check the configured port and host.");
      }
    }
  }
  return runtime;
}

export async function sendWhatsAppText(sock, to, text) {
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  return activeRuntime.whatsapp.sendText(String(to), text);
}

export async function runSpectraDirectCommand({ command, args = [], transport = "whatsapp" } = {}) {
  if (!activeRuntime) return "Spectra is not active.";
  return handleDirectCommand({
    command,
    args,
    db: activeRuntime.db,
    now: Date.now(),
    timezone: process.env.TIMEZONE || "Africa/Lagos",
    transport,
    approvalService: activeRuntime.approvals,
  });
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
