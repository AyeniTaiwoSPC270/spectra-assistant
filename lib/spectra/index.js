import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { print } from "../log.js";

const TOOLBOOK_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs");
// Every tool whose result says "it is attached": the file is held until delivery takes it.
// make_pdf was missing here, so a PDF was built, announced, and never sent.
const MEDIA_FILE_TOOLS = ["make_picture", "convert_image", "convert_media", "convert_special", "convert_data", "make_slides", "make_pdf", "convert_document", "show_status"];
// Tools whose result is a file for him. A goal run delivers these as they are made.
const RUN_FILE_TOOLS = new Set([...MEDIA_FILE_TOOLS, "hand_off", "write_document", "revise_document", "send_audio", "compose_music", "search_images", "generate_image"]);
import { createSpectraApi } from "./api/server.js";
import { webApiEnabled } from "./api/auth.js";
import { handleDirectCommand } from "./commands.js";
import { openSpectraDb } from "./db.js";
import { gapSinceText, markWhatsAppClosed, markWhatsAppOpen, whatsappGap } from "./connectionGap.js";
import { chat } from "./brain.js";
import { executeAction } from "./actions.js";
import { executeDocumentAction } from "./docs.js";
import { createScheduler } from "./scheduler.js";
import { createMemoryExtractor } from "./memoryExtract.js";
import { createRollingSummarizer } from "./rollingSummary.js";
import { createEmbedder, setDefaultEmbedder } from "./embeddings.js";
import { freshnessBlock, freshnessFailureNote, groundTurn } from "./freshness.js";
import { createProvider } from "./providers/index.js";
import { createCodeApprovals } from "./coding/approvals.js";
import { createCodeRunner } from "./coding/runner.js";
import { createWebTools } from "./web.js";
import { createBrowserClient, createBrowserTools } from "./browser.js";
import { createComputer, createTeacher } from "./api/appComputer.js";
import { createShellTools } from "./shell.js";
import { createGitTools } from "./git.js";
import { createResearchTools } from "./research.js";
import { createDesktopTools } from "./desktop.js";
import { createToolbelt } from "./toolbelt.js";
import { createApifyTools } from "./apify.js";
import { createMcpClient } from "./mcp.js";
import { createMailTools } from "./mail.js";
import { createIntegrations } from "./integrations.js";
import { createBetting } from "./betting.js";
import { createKnowledgeTools } from "./knowledge.js";
import { createImageTools } from "./imagery.js";
import { createMediaTools, readDocumentText, stickerToImage } from "./media.js";
import { createStatusTools, saveStatus } from "./statuses.js";
import { createSocialTools } from "./social.js";
import { createAttachments } from "./attachments.js";
import { createSelfReview } from "./selfReview.js";
import { agentToolDefinitions, createAgentPool } from "./agents.js";
import { createMusicTools } from "./music.js";
import { createAudioSender } from "./audio.js";
import { createMellowTools } from "./mellowTools.js";
import {
  createSettingsTools,
  decideSettingProposal,
  loadSettingOverrides,
  pendingSettingProposal,
  settingValue,
} from "./settings.js";
import { createGuestTools } from "./guestTools.js";
import { createTaskTools } from "./taskTools.js";
import { createTaskRunner } from "./tasks.js";
import { createRunTools } from "./runTools.js";
import { createStudyTools } from "./studyTools.js";
import { announcePendingRelease } from "./releaseNotes.js";
import { getPrimaryChannel, parsePrimaryRequest, primaryReply, resolveDestination, setPrimaryChannel } from "./primaryChannel.js";
import { createDesignTools } from "./designTools.js";
import { createAlarmEscalation } from "./alarmEscalation.js";
import { createAlarmTools } from "./alarmTools.js";
import { createVoiceTools } from "./voiceTools.js";
import { createFileTools } from "./fileTools.js";
import { createPcTools } from "./pcControl.js";
import { createPcAgent } from "./pcAgent/index.js";
import { ringWhenSettled } from "./jobAlarm.js";
import { createRunManager, isUrgentRunEvent } from "./runner.js";
import { createRules } from "./rules.js";
import { createPauseSwitch } from "./pause.js";
import { createRoutineTools, tickDueRoutines } from "./routines.js";
import { createProactivity, createProactivityTools, createProactiveNotifier } from "./proactivity.js";
import { createLessonTools } from "./lessons.js";
import {
  BLOCKED_REFUSAL,
  findGuestByName,
  guestStandingAnywhere,
  guestStatus,
  openGuestRequest,
  pendingGuestRequests,
} from "./guestAccess.js";
import { configureOwnerLidStore, isGroupJid, isOwnerDirectChat, ownerPhones, phonePart, selfPhones } from "./ownerIdentity.js";
import { createVoiceTranscriber } from "./transcribe.js";
import { createVision } from "./vision.js";
import { requestedSpeech } from "./voiceRequest.js";
import { hasVoiceInstruction } from "./instructions.js";
import { rulesFor } from "./behaviour.js";
import { describeReplyFailure, describeVoiceFailure } from "./replyError.js";
import { createReplyWatchdog } from "./replyWatchdog.js";
import { ownerStopIntent } from "./stopIntent.js";
import { createOwnerOutbox } from "./ownerOutbox.js";
import { createNoticeFeed, recordNotice } from "./appNotices.js";
import { createShareHandler } from "./appShare.js";
import { createPhoneBridge, createPhoneTools } from "./phoneBridge.js";
import { onRunEvent } from "./runs.js";
import { createAgentTeamTools } from "./agentTeam.js";
import { applyConnections } from "./connections.js";
import { tagEveryoneIntent } from "./tagIntent.js";
import { runOwnerStop } from "./ownerStop.js";
import { createAppChat } from "./appChat.js";
import { removeIncognitoFilesWith, sharedIncognito } from "./incognito.js";
import { createAppFiles } from "./appFiles.js";
import { createLibrary, kindOf } from "./library.js";
import { createFeed } from "./feed.js";
import { createBrief } from "./brief.js";
import { createLoopGuard } from "./loopGuard.js";
import { createSendQueue } from "./sendQueue.js";
import { createWhatsAppTransport } from "./transports/whatsapp.js";
import { readOwnerChannel, recordOwnerChannel } from "./ownerChannel.js";
import { createTelegramTransport } from "./transports/telegram.js";
import { createMessagingService } from "./messaging.js";
import {
  recordAllowedChatMessage,
  recordChatSpoken,
  recordOwnMessage,
  setGroupMediaText,
} from "./chatAccess.js";
import { countOwnGroupReplies, groupOptoutIntent, groupQuietReason } from "./groupManners.js";
import { saveGroupProfile } from "./groupContext.js";
import {
  clearGroupLeft,
  leaveGroupIntent,
  markGroupLeft,
  quietGroupIntent,
  reconcileLeftGroups,
  selfRemovedFrom,
} from "./groupLeaving.js";
import {
  GROUP_LIMIT_LINE,
  cooldownLineAllowed,
  groupSettings,
  setGroupMuted,
  shouldSpeakInGroup,
  taggedLimitReason,
  unpromptedDelayMs,
  unsolicitedLimitReason,
} from "./groupParticipation.js";
import {
  forgetGroupMember,
  optoutFor,
  setGroupOptout,
  syncGroupRoster,
} from "./groupStore.js";
import { summarizeAllowedChat as summarizeChat } from "./summaries.js";
import { getDocumentExport } from "./docs.js";
import { formatOwnerInput, guestQuotedText, quotedIsMine, taggingMessage, taggedVoiceNote } from "./untrustedInput.js";
import { deliverSearchImages, MAX_PICTURES } from "./imageDelivery.js";
import { fetchImageBytes, toWhatsAppImage } from "./imageBytes.js";
import { toVoiceNote } from "./voiceNoteFormat.js";
import { createElevenLabsTts } from "./tts/elevenlabs.js";
import { createGroqTts } from "./tts/groq.js";
import { createOpenRouterTts } from "./tts/openrouter.js";
import { createTtsChain } from "./tts/index.js";
import { emitEmotion } from "./emotion.js";

let activeRuntime = null;
let apiService = null;
let apiListening = false;
const runtimeEvents = new EventEmitter();
runtimeEvents.setMaxListeners(0);

function whatsappSelfChatJid(sock) {
  const identity = sock?.user?.id || sock?.user?.lid;
  if (!identity) return null;
  if (identity.endsWith("@lid")) return identity.split(":")[0];
  return `${identity.split(":")[0].split("@")[0]}@s.whatsapp.net`;
}

/**
 * Where her own messages to him go: his own number, from the allowlist, so a check-in
 * or a briefing lands in his everyday WhatsApp. Her self-chat sits inside her account,
 * which he has to switch accounts to read. With no number of his configured, the
 * self-chat is still the answer.
 */
function whatsappOwnerJid(sock, env = process.env) {
  const own = String(sock?.user?.id || sock?.user?.lid || "").split(":")[0].split("@")[0];
  for (const raw of String(env?.OWNER_WHATSAPP_NUMBERS || "").split(",")) {
    const digits = raw.trim().split("@")[0].replace(/\D/g, "");
    if (digits.length >= 7 && digits !== own) return `${digits}@s.whatsapp.net`;
  }
  return whatsappSelfChatJid(sock);
}

/**
 * Transport placeholder for channels that are not configured (for example a
 * Telegram-only deployment with WHATSAPP_ENABLED=false). It implements the same
 * interface as a real transport so the core never needs channel-specific branches,
 * and it always reports itself as disconnected so no message is silently lost.
 */
function createDetachedTransport(name) {
  const unavailable = () => Promise.reject(new Error(`${name} transport is not configured`));
  return {
    name,
    start: async () => {},
    stop: async () => {},
    isConnected: () => false,
    setConnected: () => {},
    onOwnerMessage: () => () => {},
    onOwnerVoice: () => () => {},
    onGuestMessage: () => () => {},
    onEnableRequest: () => () => {},
    downloadAudio: unavailable,
    sendText: unavailable,
    sendDocument: unavailable,
    sendAudio: unavailable,
    sendImage: unavailable,
    sendVoice: unavailable,
    withTyping: async (_target, task) => task(),
  };
}

/**
 * Which way he wants the group he is speaking in switched, from the words he used.
 * "switch this group off", "turn it on", "enable this group" all read the same way,
 * and a sentence about something else never does.
 */
function groupSwitchIntent(text) {
  const said = String(text || "");
  if (!/\b(group|chat|here|this|spectra|yourself)\b/i.test(said)) return null;
  const off =
    /\b(disable|deactivate|stop answering)\b/i.test(said) ||
    /\b(switch|turn)\b[^.\n]{0,24}?\boff\b/i.test(said);
  const on =
    /\b(enable|activate)\b/i.test(said) || /\b(switch|turn)\b[^.\n]{0,24}?\bon\b/i.test(said);
  if (off) return "off";
  if (on) return "on";
  return null;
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
  whatsappControl = null,
  docsRoot,
  audioRoot,
  tts: ttsOverride = null,
  // Tests hand in the media fetcher so a voice note can be driven end to end offline.
  downloadMedia = null,
} = {}) {
  loadSettingOverrides(db, env);
  // Accounts signed in through /connect or the dashboard fill in the keys config.env left
  // empty, before any module that looks for them is built. A key set in config.env wins.
  applyConnections(db, env);

  if (env.SPECTRA_ENABLED === "false") {
    print("info", "Spectra is disabled by configuration.");
    return null;
  }

  if (activeRuntime && activeRuntime.sock !== sock) await activeRuntime.stop();
  const bootAt = Date.now();
  const loopGuard = createLoopGuard();
  const sendQueue = sock ? createSendQueue({ sendMessage: sock.sendMessage.bind(sock), loopGuard }) : null;
  // A group becomes a place she may speak in only when the operator enables sending to
  // it; being added to a group is never treated as permission.
  const groupAllowed = (jid) => {
    try {
      return db.prepare("SELECT can_send FROM chat_access WHERE jid = ?").get(jid)?.can_send === 1;
    } catch {
      return false;
    }
  };
  const whatsapp = sock
    ? createWhatsAppTransport({
        sock,
        sendQueue,
        loopGuard,
        ...(downloadMedia ? { downloadMedia } : {}),
        env,
        isGroupAllowed: groupAllowed,
        isAboutThisChat: (text) => Boolean(groupSwitchIntent(text)) || leaveGroupIntent(text),
        // A status needs its audience, and his address book is where it lives.
        statusRecipients: async () => {
          try {
            const contacts = (await contactStore?.getAllContacts?.()) || [];
            return contacts.map((contact) => String(contact?.id || ""));
          } catch {
            return [];
          }
        },
      })
    : createDetachedTransport("whatsapp");
  // The transport only knows whether the line is up right now. The database keeps
  // when it was last up, so a stretch she was logged out for is a hole she can see
  // and name — instead of reading an empty memory as proof nothing was sent.
  const transportSetConnected = whatsapp.setConnected.bind(whatsapp);
  whatsapp.setConnected = (value, info = {}) => {
    transportSetConnected(value, info);
    const at = Number(info.at) || Date.now();
    if (value) markWhatsAppOpen(db, at);
    else markWhatsAppClosed(db, { at, status: info.status ?? null, needsRelink: info.needsRelink });
  };
  const telegram =
    telegramTransport ||
    createTelegramTransport({
      token: env.TELEGRAM_BOT_TOKEN,
      ownerId: env.TELEGRAM_OWNER_ID,
      db,
      onError: (detail) => {
        writeTransportAudit(db, "telegram_transport_error", detail);
        // The audit row is where it is looked up later; the log is where it is seen
        // while it is happening. Without this line 83 failures ran invisibly.
        print("error", `Telegram: ${detail?.message || detail?.code || "transport error"}`);
      },
      onStatus: (connected) =>
        runtimeEvents.emit("event", { type: "status", ts: Date.now(), transport: "telegram", connected }),
    });
  // Null without IMAP credentials. It reads the inbox and sends an approved reply,
  // so a draft can never exist without a way to send it.
  const mail = createMailTools({ env, db });
  // Null unless MCP_SERVERS names a server. Discovery is not awaited: a server that
  // is slow to start delays its own tools, never the next reply. Write tools are
  // registered as drafts, so the approval service needs this before it is built.
  const mcp = createMcpClient({ env, db, log: (level, message) => print(level, message) });
  mcp?.start().catch(() => {});
  const approvalService = createMessagingService({
    db,
    whatsapp,
    events: runtimeEvents,
    env,
    email: mail,
    mcp,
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
      const selfChat = whatsappOwnerJid(sock, env);
      if (whatsapp.isConnected() && selfChat) await whatsapp.sendText(selfChat, notice);
    },
  });
  const aiProvider = provider || createProvider({ db, env });
  // Meaning-based retrieval, when an embedding model is configured. Null otherwise,
  // and the whole feature stays quietly off.
  const embedder = createEmbedder({ env, db });
  // remember() is synchronous, so new memories queue their vector in the background
  // through this default.
  setDefaultEmbedder(embedder);
  // Facts from his ordinary conversation, read in the background after a reply. It is
  // debounced inside, and every failure is logged rather than shown to him.
  const memoryExtractor = createMemoryExtractor({
    db,
    provider: aiProvider,
    env,
    logger: (message) => print("error", message),
  });
  // Older turns folded into one running summary, so the conversation is not limited
  // to whatever still fits in the last thirty lines.
  const summaryWriter = createRollingSummarizer({
    db,
    provider: aiProvider,
    env,
    logger: (message) => print("error", message),
  });
  const web = createWebTools({ env, db });
  // The browser itself is a separate pm2 app; this is only the hand that knocks on the door.
  const browser = createBrowserTools({ env, db });
  // Hands on the machine, and on a repository: one workspace, her own branches, and a
  // numbered ask before anything that cannot be undone.
  const shell = createShellTools({ env, db });
  const git = createGitTools({ env, db, shell });
  // Inbox triage, calendar, tasks, markets and the rest: dormant per key, so a host
  // without a credential simply offers fewer tools rather than failing one.
  const integrations = createIntegrations({ env, db, shell });
  // The football card, priced locally from the free plan's fixtures and odds. The
  // betting log works without a key; the priced tools wait until one is set.
  // His WhatsApp privacy ids, learned when a message pairs one with his number and kept here.
  configureOwnerLidStore({
    load: () => {
      try {
        return JSON.parse(db.prepare("SELECT value FROM state WHERE key = 'owner:lids'").get()?.value || "[]");
      } catch {
        return [];
      }
    },
    save: (list) => db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES ('owner:lids', ?)").run(JSON.stringify(list)),
  });
  const betting = createBetting({ env, db, timezone: env.TIMEZONE || "Africa/Lagos" });
  // What "research that" produces: a brief on disk with the sources beside it.
  const research = createResearchTools({ env, db, web, docsRoot });
  // The visible half of computer use: a screen he signs in on, opened only when asked.
  const desktop = createDesktopTools({ env, db });
  const belt = createToolbelt({ env, db, timezone: env.TIMEZONE || "Africa/Lagos" });
  // Null until APIFY_TOKEN exists, so she is never offered a scrape she can't do.
  const apify = createApifyTools({ env, db, timezone: env.TIMEZONE || "Africa/Lagos" });
  const knowledge = createKnowledgeTools({ env, db });
  const images = createImageTools({ env, db, timezone: env.TIMEZONE || "Africa/Lagos", keep: (file) => keepMade(file, "chat") });
  // The last picture or file he sent her, so "that one" and "this file" resolve in a
  // later turn without her having to remember a path.
  const attachments = createAttachments();
  // Pictures and files she makes herself on this machine, so no service is needed.
  const media = createMediaTools({ db, attachments });
  // People's statuses, kept for the day WhatsApp shows them. Taken as they arrive,
  // because a status she did not receive in time is gone from WhatsApp for good.
  const statuses = createStatusTools({ db, timezone: env.TIMEZONE || "Africa/Lagos" });
  whatsapp.onStatus?.(async (message, meta) => {
    try {
      const result = await saveStatus({
        db,
        message,
        meta,
        download: (kind) =>
          kind === "video"
            ? whatsapp.downloadVideo(message)
            : kind === "audio"
              ? whatsapp.downloadAudio(message)
              : kind === "sticker"
                ? whatsapp.downloadSticker(message)
                : whatsapp.downloadImage(message),
      });
      // Saved or not, every status that arrives is on the record: "nobody posted" has
      // to be a fact she can stand behind, not a guess about an empty table.
      if (result.saved) writeTransportAudit(db, "status_saved", { kind: result.kind || null, id: result.id || null });
      else writeTransportAudit(db, "status_not_saved", { reason: result.reason });
    } catch (error) {
      writeTransportAudit(db, "status_not_saved", { code: String(error?.code || "STATUS_FAILED").slice(0, 60) });
    }
  });
  // Null without OPENROUTER_API_KEY, so she is never offered music she can't make.
  const music = createMusicTools({ env, db, audioRoot });
  // The Mellow command router, offered to her as one tool so he can ask her to use it.
  // Resolved on the first real call: the plugin loader reaches back into this module and
  // keeps handles open, which a test importing this file should not pay for.
  const ownerJid = sock?.user?.id ? sock.user.id.split(":")[0].split("@")[0] + "@s.whatsapp.net" : "";
  // What she should know about her own WhatsApp line, so she never tells him again that
  // she has no number and cannot be added to a group.
  const whatsappFacts = ownerJid
    ? {
        self: ownerJid.split("@")[0],
        // WhatsApp also addresses her by a privacy id, and a mention of that is still
        // her. Without it she denies being the number somebody just tagged.
        lid: sock?.user?.lid ? String(sock.user.lid).split(":")[0].split("@")[0].replace(/[^0-9]/g, "") || null : null,
        owner: String(env.OWNER_WHATSAPP_NUMBERS || "")
          .split(",")
          .map((entry) => entry.replace(/[^0-9]/g, ""))
          .filter(Boolean),
      }
    : null;
  // The message behind the turn being answered. A Mellow command has to run in the chat
  // it was asked in, not in a pretend DM, so the tool reads the turn while it lasts.
  let answeringTurn = null;
  // When he last said stop, per conversation. A reply whose turn began before that
  // moment is not sent: the answer to a stopped question is not wanted any more.
  const stoppedAt = new Map();
  // The turn as it happened on whichever app he used, so a reaction can go back through
  // the same one. Kept apart from `answeringTurn`, which is a WhatsApp message or nothing.
  let answeringOrigin = null;
  const mellow = createMellowTools({
    sock,
    whatsapp,
    ownerJid,
    currentTurn: () => answeringTurn,
    // Group actions must never land on him, whichever form WhatsApp addresses him by.
    isOwnerPerson: (jid) => {
      const digits = phonePart(jid);
      return Boolean(digits && ownerPhones(sock, env).has(digits));
    },
    resolveCommandHandler: async () => (await import("../command.js")).commandHandler,
  });
  // What he may configure about her. A change is proposed here and applied only when
  // he answers yes, so nothing in this list can be changed by a model on its own.
  const settings = createSettingsTools({ db, env, now: Date.now });
  // Stickers, reactions, his status and her profile picture: the parts of WhatsApp that
  // are not messages, and that she had no way to touch at all.
  const social = createSocialTools({
    whatsapp,
    telegram,
    turnOrigin: () => answeringOrigin,
    currentTurn: () => answeringTurn,
    db,
    attachments,
  });
  /**
   * A job big enough to split does not hold the reply open. She says she is on it, the
   * workers run after that reply has gone, and their reports arrive as their own
   * message — with any file they built attached to it.
   */
  const backgroundJobs = new Map();
  let backgroundSequence = 0;
  const background = {
    enabled: true,
    /** What is running right now, for the dashboard. */
    running() {
      return [...backgroundJobs.values()].map((job) => ({ ...job }));
    },
    start({ tasks, pool }) {
      const list = Array.isArray(tasks) ? tasks.filter((task) => task?.instructions) : [];
      if (!list.length)
        return { ok: false, code: "NO_TASKS", message: "There were no jobs to hand out — tell me what to split." };
      if (!pool?.execute)
        return { ok: false, code: "NO_POOL", message: "I can't start workers right now; I'll do it myself instead." };
      const origin = answeringTurn?.origin === "telegram" ? "telegram" : "whatsapp";
      const destination =
        answeringTurn?.message?.key?.remoteJid ||
        (origin === "whatsapp" ? whatsappOwnerJid(sock, env) : env.TELEGRAM_OWNER_ID);
      const id = `job-${Date.now().toString(36)}-${(backgroundSequence += 1)}`;
      const job = {
        id,
        startedAt: Date.now(),
        titles: list.map((task) => String(task.title || "job").slice(0, 80)),
        origin,
        destination: destination || null,
      };
      backgroundJobs.set(id, job);
      writeTransportAudit(db, "agents_background_started", { id, tasks: job.titles, origin });
      // Deliberately not awaited: the acknowledgement is the reply, not the report.
      void (async () => {
        try {
          const result = await pool.execute("delegate_tasks", { tasks: list });
          const reports = Array.isArray(result?.reports) ? result.reports : [];
          const finished = Number.isFinite(result?.finished) ? result.finished : reports.filter((report) => report?.ok).length;
          const lines = reports
            .map((report) => `${report?.title || "job"}: ${String(report?.text || "no report").trim()}`)
            .join("\n\n");
          const head =
            finished === list.length
              ? `The workers are done — ${list.length} of ${list.length}.`
              : `${finished} of ${list.length} workers finished; the rest ran out of time.`;
          if (job.destination)
            await sendOwnerText(origin, job.destination, `${head}\n\n${lines}`.slice(0, 3500), { kind: "agent-report" });
          // Every kind of file a worker can make, not only pictures: a document, a found
          // image, a track or an audio clip was otherwise built and dropped here.
          if (job.destination) {
            const made = result?.actions || [];
            await deliverDocumentActions(origin, job.destination, made);
            await deliverImageActions(origin, job.destination, made);
            await deliverMediaActions(origin, job.destination, made);
            await deliverAudioActions(origin, job.destination, made);
            await deliverMusic(origin, job.destination, made);
            await deliverStoredFiles(origin, job.destination, made);
          }
          writeTransportAudit(db, "agents_background_finished", { id, asked: list.length, finished });
        } catch (error) {
          writeTransportAudit(db, "agents_background_failed", { id, code: String(error?.code || "AGENTS_FAILED").slice(0, 60) });
          if (job.destination)
            await sendOwnerText(
              origin,
              job.destination,
              "The workers didn't get anywhere on that one — nothing came back worth sending.",
              { kind: "agent-report" },
            ).catch(() => {});
        } finally {
          backgroundJobs.delete(id);
        }
      })();
      return {
        ok: true,
        code: "DELEGATED",
        id,
        tasks: list.length,
        confirmation: `Started ${list.length} worker${list.length === 1 ? "" : "s"}.`,
        text: `Started ${list.length} worker${list.length === 1 ? "" : "s"}; their reports arrive in a separate message. Tell him that, in one short line, and nothing else.`,
      };
    },
  };
  // What she learns, and who she learned it about.
  // Named agents the main turn can hand work to by name (delegate_tasks).
  const team = createAgentTeamTools({ db, now: Date.now });
  // His phone: she leaves a request, the app answers for the powers he switched on.
  const phoneBridge = createPhoneBridge({ db, now: Date.now, emit: (event) => runtimeEvents.emit("event", event) });
  // What he has decided for good: per-action rules and per-app ceilings, read by the one action gate.
  const rules = createRules(db);
  // One switch that stops her working on her own, from the Home screen of the app.
  const pause = createPauseSwitch({ db });
  const phone = createPhoneTools({ bridge: phoneBridge });
  const lessons = createLessonTools({
    db,
    now: Date.now,
    resolvePerson: async (person) => {
      const chatJid = answeringTurn?.message?.key?.remoteJid || null;
      if (!chatJid) return null;
      const found = findGuestByName(db, { name: person, chatJid });
      if (found.ok) return { chatJid, jid: found.jid };
      // He may have given the number instead of the name they use.
      const digits = phonePart(person);
      return digits && digits.length >= 7 ? { chatJid, jid: `${digits}@s.whatsapp.net` } : null;
    },
  });
  // Her own weekly look back: the failures on the record become lessons, through the
  // same store a correction from him uses.
  // Read from env here rather than the turn's own constant, which is declared below.
  const selfReview = createSelfReview({
    db,
    provider: aiProvider,
    timezone: env.TIMEZONE || "Africa/Lagos",
    // The weekly note is proactive like any other: the same quiet hours and daily cap
    // apply. The closure is only called after the notifier exists.
    notify: async (line) => proactiveNotifier.send(line, { kind: "self_review" }),
  });
  // Her hold on everyone who is not him.
  const guests = createGuestTools({
    db,
    currentTurn: () => answeringTurn,
    timezone: env.TIMEZONE || "Africa/Lagos",
    sendText: (jid, body, options) => whatsapp.sendText(String(jid), body, options),
    deleteMessage: (jid, key) =>
      typeof whatsapp.deleteMessage === "function"
        ? whatsapp.deleteMessage(String(jid), key)
        : { ok: false, code: "NOT_CONNECTED" },
    isGroupAdmin: (jid) =>
      typeof whatsapp.isGroupAdmin === "function" ? whatsapp.isGroupAdmin(String(jid)) : false,
    // The groups she is still on, so list_groups cannot name one she has left.
    groupMembership: () =>
      typeof whatsapp.participatingGroups === "function" ? whatsapp.participatingGroups() : null,
    // Her own messages are the ones she may always take down.
    isOwnJid: (jid) => Boolean(jid) && selfPhones(sock).has(phonePart(jid)),
  });
  // Work on a clock: scheduled, repeated, and long jobs that outlive a restart.
  const taskTools = createTaskTools({
    db,
    timezone: env.TIMEZONE || "Africa/Lagos",
    sendText: (text, metadata) => runtime.sendProactive(text, metadata),
    sendChat: (jid, body) => whatsapp.sendText(String(jid), body),
  });
  // Long goals. The manager is created below, once the tools it may use exist; the
  // wrapper lets the tools nudge it without a circular construction order.
  let runManager = null;
  // Every run event is also announced to the phone, so its task cards update as things happen.
  let stopRunEvents = () => {};
  const runTools = createRunTools({ db, env, now: Date.now, manager: { tick: () => runManager?.tick() } });
  const routineTools = createRoutineTools({ db, env, now: Date.now, manager: { tick: () => runManager?.tick() } });
  const studyTools = createStudyTools({ db, now: Date.now });
  const designTools = createDesignTools({ db, now: Date.now });
  // An alarm he marked "must wake me" that nobody dismisses: he is told on the pinned channel, and only
  // people he authorised one by one get the one fixed message (see alarmEscalation.js).
  const alarmEscalation = createAlarmEscalation({
    db,
    now: Date.now,
    ownerMessage: (text) => runtime.sendProactive(text, { kind: "alarm", event: "alarm" }),
    contactMessage: async (contact, text) => {
      if ((await whatsapp.sendText(`${contact.to}@s.whatsapp.net`, text)) === false) throw new Error("WhatsApp is not connected");
    },
    audit: (event, detail) => {
      try {
        db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(Date.now(), event, JSON.stringify(detail));
      } catch {
        // The message is what matters.
      }
    },
  });
  const alarmTools = createAlarmTools({ escalation: alarmEscalation });
  const escalationTimer = setInterval(() => alarmEscalation.run().catch(() => {}), 30_000);
  escalationTimer.unref?.();
  const pcTools = createPcTools({ env });
  const pcAgent = createPcAgent({ env, db, provider: aiProvider });
  pcAgent.start().catch((error) => process.stderr.write(`Spectra: the PC link did not start (${error.code || "error"}).\n`));
  const proactivityTools = createProactivityTools({ db, now: Date.now });
  // One gate for everything unprompted: quiet hours, the daily cap, and a queue for
  // anything that arrives while he is asleep.
  const noticeFeed = createNoticeFeed(db, { now: Date.now });
  const proactiveNotifier = createProactiveNotifier({
    db,
    env,
    timezone: env.TIMEZONE || "Africa/Lagos",
    now: Date.now,
    sendText: (text, metadata) => runtime.sendProactive(text, metadata),
    // Saved once and announced to the phone, whether it is delivered now or held for morning.
    onNotice: (notice) => recordNotice(noticeFeed, runtimeEvents, notice),
  });
  const audioSender = createAudioSender();
  // Null without GROQ_API_KEY, so a voice note gets an honest refusal.
  const transcriber = createVoiceTranscriber({ env, db });
  // Listening to a recording he sent and reading something aloud one voice note at a time.
  const voiceTools = createVoiceTools({ db, transcriber, incomingRoot: path.resolve(process.cwd(), "data/incoming") });
  // Her eyes. A picture or a short clip is turned into words before she answers it.
  const vision = createVision({ env, db });
  const ttsProvider = String(env.TTS_PROVIDER || "")
    .trim()
    .toLowerCase();
  // The free OpenRouter voice stands in when the chosen provider runs out of
  // quota, so a promise to speak is not broken by a rate limit.
  const fallbackTts = createOpenRouterTts({ env, audioRoot, db });
  // Groq is her voice today. "fish" puts Fish Audio's S3 Pro in front of it, with Groq (and the
  // free OpenRouter stand-in behind that) taking over whenever Fish fails, so a promised voice
  // note is still sent.
  const groqTts = ttsProvider === "groq" || ttsProvider === "fish" ? createGroqTts({ env, audioRoot }) : null;
  const currentVoice = groqTts ? createTtsChain({ primary: groqTts, fallback: fallbackTts }) : fallbackTts;
  const fishTts =
    ttsProvider === "fish"
      ? createOpenRouterTts({
          env: {
            ...env,
            OPENROUTER_TTS_MODEL: String(env.FISH_TTS_MODEL || "").trim() || "fish-audio/s3-pro:free",
            // Read on every voice note, so changing her voice needs no restart.
            get OPENROUTER_TTS_VOICE() {
              return String(env.FISH_TTS_VOICE || "").trim();
            },
          },
          audioRoot,
          db,
        })
      : null;
  const tts =
    ttsOverride ||
    (ttsProvider === "fish"
      ? fishTts
        ? createTtsChain({ primary: fishTts, fallback: currentVoice })
        : currentVoice
      : ttsProvider === "groq"
        ? currentVoice
        : ttsProvider === "elevenlabs"
          ? createElevenLabsTts({ env, audioRoot })
          : null);
  const primaryName = env.SPECTRA_PRIMARY === "telegram" ? "telegram" : "whatsapp";
  // The app is always a place she can leave a notice, so pinning it is allowed; the other two must be connected.
  const channelConnected = (channel) =>
    channel === "telegram" ? telegram.isConnected() : channel === "whatsapp" ? Boolean(whatsapp.isConnected()) : channel === "app";
  const timezone = env.TIMEZONE || "Africa/Lagos";
  const summarizeAllowedChat = (query, since) => summarizeChat({ db, provider: aiProvider, query, since, timezone });

  /**
   * Replies that answer him go through the outbox: written down first, retried with the
   * same message id if the send fails, and reported on the other channel if they never
   * get out. Proactive lines have their own queue and quiet hours; a "still working"
   * status is worthless late. Those go straight out as before.
   */
  const restartSelf = restartProcess;
  const OUTBOX_KINDS = new Set(["reply", "error", "agent-report", "voice", "audio", "image-links", "media", "command"]);
  const ownerOutbox = createOwnerOutbox({
    db,
    ready: () => Boolean(whatsapp.isConnected?.()) || Boolean(telegram.isConnected?.()),
    // Files that failed wait in a folder beside the database, readable only by this user.
    mediaDir: path.join(path.dirname(path.resolve(String(db.name || "data/spectra.db"))), "outbox"),
    send: async (row) => {
      if (row.media_path) {
        const meta = JSON.parse(row.media_meta || "{}");
        return sendOwnerFileNow(row.origin, row.destination, { ...meta, buffer: await readFile(row.media_path) });
      }
      const sent = await sendOwnerTextNow(row.origin, row.destination, row.text, { kind: row.kind }, row.msg_id);
      return { ...sent, transport: sent.transport };
    },
    notifyFailure: async (row) => {
      const other = row.origin === "telegram" ? "whatsapp" : "telegram";
      const why = row.last_error === "expired" ? "for hours" : `after ${row.attempts} tries`;
      const app = row.origin === "telegram" ? "Telegram" : "WhatsApp";
      const notice = row.media_meta
        ? `A file for you on ${app} couldn't be sent ${why}: ${JSON.parse(row.media_meta).fileName || "the attachment"}. Ask me to make it again.`
        : `A reply to you on ${app} couldn't be sent ${why}. It said:\n\n${String(row.text || "").slice(0, 1200)}`;
      await sendOwnerTextNow(other, null, notice, { kind: "outbox-failure" });
    },
    log: (message) => print("error", message),
  });
  let lastOutboxPrune = 0;
  const outboxTimer = setInterval(() => {
    ownerOutbox.sweep().catch(() => {});
    if (Date.now() - lastOutboxPrune > 3_600_000) {
      lastOutboxPrune = Date.now();
      try {
        ownerOutbox.prune();
      } catch {
        // Pruning is housekeeping; a failure costs disk, not a reply.
      }
    }
  }, 20_000);
  outboxTimer.unref?.();
  // A deploy leaves its "what changed" summary in state; once she is up it goes to the pinned channel, once.
  const releaseTimer = setTimeout(() => {
    announcePendingRelease(db, (text) => runtime.sendProactive(text, { kind: "release", event: "release" })).catch(() => {});
  }, 20_000);
  releaseTimer.unref?.();

  async function sendOwnerText(origin, destination, text, metadata = {}) {
    if (!OUTBOX_KINDS.has(metadata.kind || "reply")) return (await sendOwnerTextNow(origin, destination, text, metadata)).result;
    const sent = await ownerOutbox.deliver({ origin, destination, kind: metadata.kind || "reply", text });
    return sent?.result;
  }

  async function sendOwnerTextNow(origin, destination, text, metadata = {}, messageId = null) {
    const preferred = origin === "telegram" ? telegram : whatsapp;
    const fallback = origin === "telegram" ? whatsapp : telegram;
    const preferredDestination =
      destination ?? (origin === "whatsapp" ? whatsappOwnerJid(sock, env) : env.TELEGRAM_OWNER_ID);
    const fallbackDestination = origin === "telegram" ? whatsappOwnerJid(sock, env) : env.TELEGRAM_OWNER_ID;
    // The id fixed in the outbox row: a retry is the same WhatsApp message, not another.
    const sendVia = (transport, to) =>
      transport.name === "whatsapp" && messageId
        ? transport.sendText(String(to), text, { messageId })
        : transport.sendText(String(to), text);

    if (preferred.isConnected() && preferredDestination !== undefined && preferredDestination !== null) {
      try {
        const result = await sendVia(preferred, preferredDestination);
        // Whether an emoji survived the whole way out is answerable from the log: the
        // count is of what was actually handed to the transport, after styling.
        writeTransportAudit(db, "transport_text_sent", {
          transport: preferred.name,
          chars: String(text || "").length,
          emoji: (String(text || "").match(/\p{Extended_Pictographic}/gu) || []).length,
        });
        return { result, transport: preferred.name };
      } catch {
        // A failed reply falls back to the owner's other configured transport.
      }
    }

    if (fallback.isConnected() && fallbackDestination !== undefined && fallbackDestination !== null) {
      try {
        const result = await sendVia(fallback, fallbackDestination);
        writeTransportAudit(db, "transport_failover", {
          from: origin,
          to: fallback.name,
          kind: metadata.kind || "reply",
        });
        return { result, transport: fallback.name };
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

  /**
   * Anything she makes for him is kept in the Library the moment it exists, so he can ask for it
   * again any time. The copy is best effort: a failure here never costs him the file itself.
   */
  function keepMade({ buffer, name, mime, summary = "" }, channel = "chat") {
    try {
      const saved = appFiles.save({ name, mime, buffer });
      if (saved)
        library?.register({ fileId: saved.id, name: saved.name, mime: saved.mime, size: saved.size, source: "made", channel: String(channel), summary });
      return saved?.id ?? null;
    } catch {
      // The file still reaches him; only its place in the Library is lost.
      return null;
    }
  }

  /** A file from the Library goes to him again, as the file itself. */
  async function sendStoredFile(origin, destination, fileId) {
    const stored = appFiles.get(fileId);
    if (!stored) {
      writeTransportAudit(db, "stored_file_missing", { origin });
      return false;
    }
    const kind = kindOf(stored.mime, stored.name);
    let buffer = await readFile(stored.file);
    let mimetype = stored.mime;
    // WhatsApp shows a picture as a picture only in a format it likes.
    if (kind === "image" && origin === "whatsapp") {
      try {
        const converted = await toWhatsAppImage(buffer, mimetype);
        buffer = converted.buffer;
        mimetype = converted.mimetype;
      } catch {
        // The stored bytes still go out as they are.
      }
    }
    const file = {
      kind: kind === "image" ? "image" : kind === "audio" ? "audio" : "document",
      buffer,
      mimetype,
      fileName: stored.name,
      ...(kind === "image" ? {} : { caption: stored.name }),
    };
    try {
      const sent = await sendOwnerFileNow(origin, destination, file);
      writeTransportAudit(db, "stored_file_sent", { transport: sent.transport, kind: file.kind, bytes: buffer.length });
      return true;
    } catch {
      writeTransportAudit(db, "stored_file_failed", { origin });
      retryFileLater(origin, destination, file, "stored");
      return false;
    }
  }

  async function deliverStoredFiles(origin, destination, actions = []) {
    if (!["whatsapp", "telegram"].includes(origin)) return;
    for (const action of actions) {
      if (action?.name !== "send_file" || !action.result?.ok) continue;
      await sendStoredFile(origin, destination, action.result.fileId);
    }
  }

  /**
   * One file to him, on his preferred app and then the other one: never a third party.
   * Resolves with the transport that took it, or throws when neither did.
   */
  async function sendOwnerFileNow(origin, destination, file) {
    const preferred = origin === "telegram" ? telegram : whatsapp;
    const fallback = origin === "telegram" ? whatsapp : telegram;
    const preferredDestination =
      destination ?? (origin === "whatsapp" ? whatsappOwnerJid(sock, env) : env.TELEGRAM_OWNER_ID);
    const fallbackDestination = origin === "telegram" ? whatsappOwnerJid(sock, env) : env.TELEGRAM_OWNER_ID;
    const method = file.kind === "image" ? "sendImage" : file.kind === "audio" ? "sendAudio" : "sendDocument";
    for (const [transport, target] of [
      [preferred, preferredDestination],
      [fallback, fallbackDestination],
    ]) {
      if (!transport.isConnected?.() || target === undefined || target === null) continue;
      if (typeof transport[method] !== "function") continue;
      const options =
        file.kind === "image"
          ? { mimetype: file.mimetype, fileName: file.fileName, ...(file.caption ? { caption: file.caption } : {}) }
          : file.kind === "audio"
            ? {
                mimetype: file.mimetype,
                fileName: file.fileName,
                ...(file.title ? { title: String(file.title).slice(0, 64) } : {}),
                ...(file.performer ? { performer: String(file.performer).slice(0, 64) } : {}),
                ...(file.duration ? { duration: file.duration } : {}),
              }
            : { fileName: file.fileName, mimetype: file.mimetype, ...(file.caption ? { caption: file.caption } : {}) };
      try {
        await transport[method](String(target), file.buffer, options);
        return { transport: transport.name };
      } catch {
        // Try the owner's other configured transport, never a third-party recipient.
      }
    }
    throw Object.assign(new Error("No owner transport took the file"), { code: "FILE_NOT_SENT" });
  }

  /**
   * A file neither app would take now is kept and retried by the outbox, unless it is a
   * credential (the link QR), which must never be written to disk.
   */
  function retryFileLater(origin, destination, file, kind) {
    if (kind === "connection") return;
    try {
      ownerOutbox.queueRetry({ origin, destination, kind: `file-${file.kind}`, text: file.caption || file.fileName || "", media: file });
    } catch {
      // The failure row already written is what remains.
    }
  }

  async function sendOwnerDocument(origin, destination, attachment, metadata) {
    const file = {
      kind: "document",
      buffer: attachment.buffer,
      fileName: attachment.fileName,
      mimetype: attachment.mimetype,
      caption: metadata.caption || `Document #${metadata.id}, version ${metadata.version}`,
    };
    try {
      const sent = await sendOwnerFileNow(origin, destination, file);
      writeTransportAudit(db, "document_attachment_sent", {
        id: metadata.id,
        version: metadata.version,
        format: attachment.format,
        transport: sent.transport,
      });
      return true;
    } catch {
      writeTransportAudit(db, "document_attachment_failed", {
        id: metadata.id,
        version: metadata.version,
        format: attachment.format,
        origin,
      });
      retryFileLater(origin, destination, file, metadata.kind);
      return false;
    }
  }

  /**
   * A picture held in memory goes to the owner. Used for the WhatsApp link QR,
   * whose payload is a short-lived credential and must never leave this host.
   */
  async function sendOwnerImage(origin, destination, attachment, metadata = {}) {
    const file = {
      kind: "image",
      buffer: attachment.buffer,
      mimetype: attachment.mimetype,
      fileName: attachment.fileName,
      ...(attachment.caption ? { caption: attachment.caption } : {}),
    };
    try {
      const sent = await sendOwnerFileNow(origin, destination, file);
      writeTransportAudit(db, "image_attachment_sent", {
        kind: metadata.kind || "image",
        transport: sent.transport,
        bytes: attachment.buffer.length,
      });
      return true;
    } catch {
      writeTransportAudit(db, "image_attachment_failed", { kind: metadata.kind || "image", origin });
      retryFileLater(origin, destination, file, metadata.kind);
      return false;
    }
  }

  async function deliverDocumentActions(origin, destination, actions = []) {
    if (!["whatsapp", "telegram"].includes(origin)) return;
    for (const action of actions) {
      if (action.name === "send_toolbook" && action.result?.ok) {
        const format = action.result.format === "md" ? "md" : "pdf";
        try {
          const buffer = await readFile(path.join(TOOLBOOK_DIR, format === "md" ? "TOOLBOOK.md" : "TOOLBOOK.pdf"));
          await sendOwnerDocument(
            origin,
            destination,
            {
              buffer,
              fileName: `Spectra-Toolbook.${format}`,
              mimetype: format === "md" ? "text/markdown" : "application/pdf",
              format,
            },
            { caption: "The Spectra Toolbook — every tool, command and failure mode." },
          );
        } catch {
          writeTransportAudit(db, "document_attachment_failed", { id: null, version: null, format, origin });
        }
        continue;
      }
      if (!["write_document", "revise_document"].includes(action.name) || !action.result?.ok) continue;
      try {
        const preferredFormat = ["docx", "pdf", "md"].includes(action.result.format) ? action.result.format : "md";
        let attachment = await getDocumentExport({
          db,
          id: action.result.id,
          version: action.result.version,
          format: preferredFormat,
          docsRoot,
        });
        let format = preferredFormat;
        if (!attachment && preferredFormat !== "md") {
          attachment = await getDocumentExport({
            db,
            id: action.result.id,
            version: action.result.version,
            format: "md",
            docsRoot,
          });
          format = "md";
        }
        if (attachment) {
          keepMade({ buffer: attachment.buffer, name: attachment.fileName, mime: attachment.mimetype, summary: action.result.title || "" }, origin);
          await sendOwnerDocument(origin, destination, { ...attachment, format }, action.result);
        }
      } catch {
        writeTransportAudit(db, "document_attachment_failed", {
          id: Number(action.result.id) || null,
          version: Number(action.result.version) || null,
          format: "unavailable",
          origin,
        });
      }
    }
  }

  /**
   * Every picture an action brought back, not only the first. "Send me five" used
   * to arrive as one picture and a shrug; the cap here is the same ten she is
   * allowed to search for.
   */
  async function sendWhatsAppPictures(destination, picture) {
    const images = (picture?.result?.images || [])
      .filter((item) => /^https?:\/\//i.test(item?.imageUrl || ""))
      .slice(0, MAX_PICTURES);
    let sent = 0;
    for (const image of images) {
      try {
        const bytes = await fetchImageBytes(image.imageUrl);
        const converted = await toWhatsAppImage(bytes.buffer, bytes.mimetype);
        await whatsapp.sendImage(String(destination), converted.buffer, {
          mimetype: converted.mimetype,
          ...(image.title ? { caption: String(image.title).slice(0, 120) } : {}),
        });
        sent += 1;
        writeTransportAudit(db, "image_sent", {
          origin: "whatsapp",
          transport: "whatsapp",
          imageUrl: image.imageUrl,
          mimetype: converted.mimetype,
        });
      } catch (error) {
        writeTransportAudit(db, "image_delivery_failed", {
          origin: "whatsapp",
          transport: "whatsapp",
          code: String(error?.code || "IMAGE_FAILED").slice(0, 60),
        });
        // One picture WhatsApp would not take is no reason to drop the rest.
      }
    }
    return sent;
  }

  async function deliverImageActions(origin, destination, allActions = []) {
    if (!["whatsapp", "telegram"].includes(origin)) return;
    // A picture she just made is already on this machine. Sending that copy does not depend on
    // downloading it again from the upload host, which is what failed and left him a link
    // and a line saying she could not send images.
    let actions = allActions;
    for (const action of allActions || []) {
      if (action?.name !== "generate_image" || !action.result?.ok || !action.result.localFileId) continue;
      if (await sendStoredFile(origin, destination, action.result.localFileId)) actions = actions.filter((entry) => entry !== action);
    }
    // WhatsApp takes the file itself. Fetching and checking the bytes first is
    // the difference between a real picture and a 404 page called photo.jpg.
    const picture = (actions || []).find(
      (entry) => ["search_images", "generate_image"].includes(entry?.name) && entry.result?.ok && entry.result.images?.length,
    );
    if (origin === "whatsapp" && picture && whatsapp.isConnected() && typeof whatsapp.sendImage === "function") {
      // Fall through to the links only when not one picture went out.
      if (await sendWhatsAppPictures(destination, picture)) return;
    }
    const sendPhoto =
      origin === "telegram" && telegram.isConnected() && typeof telegram.sendPhoto === "function"
        ? (url) => telegram.sendPhoto(destination, url)
        : null;
    const sendText = (text) => sendOwnerText(origin, destination, text, { kind: "image-links" });
    try {
      const delivered = await deliverSearchImages({ actions, sendPhoto, sendText });
      if (delivered.attempted)
        writeTransportAudit(db, delivered.sent ? "image_sent" : "image_link_fallback", {
          origin,
          imageUrl: delivered.imageUrl,
        });
    } catch {
      writeTransportAudit(db, "image_delivery_failed", { origin });
    }
  }

  /**
   * A picture or a document she made on this machine goes to the owner as the file
   * itself, never as a link and never to anyone else. The bytes wait in the media
   * tools until here, so a tool result is not a promise of a file that never lands.
   */
  /**
   * A picture of a page she was looking at lives in the browser's own folder, not in
   * `media.take`. Only that folder is read here, so a path in a tool result can never
   * turn into an arbitrary file on this machine arriving in a chat.
   */
  async function deliverScreenshot(origin, destination, result) {
    const shotsDir = path.resolve(process.cwd(), "data/browser");
    const file = path.resolve(String(result.path || ""));
    const inside = path.relative(shotsDir, file);
    if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) {
      writeTransportAudit(db, "image_attachment_failed", { kind: "browse_screenshot", origin });
      return;
    }
    try {
      const buffer = await readFile(file);
      if (!buffer.length) throw new Error("empty screenshot");
      // A hand-off leads with what she prepared; a plain screenshot with the page title.
      const caption = [result.summary || result.title, result.url].filter(Boolean).join(" — ").slice(0, result.summary ? 900 : 120);
      await sendOwnerImage(
        origin,
        destination,
        {
          buffer,
          mimetype: "image/jpeg",
          fileName: `spectra-${path.basename(file)}`,
          ...(caption ? { caption } : {}),
        },
        { kind: "browse_screenshot" },
      );
    } catch {
      writeTransportAudit(db, "image_attachment_failed", { kind: "browse_screenshot", origin });
    }
  }

  async function deliverMediaActions(origin, destination, actions = []) {
    if (!["whatsapp", "telegram"].includes(origin)) return;
    for (const action of actions) {
      if ((action?.name === "browse_screenshot" || action?.name === "hand_off") && action.result?.ok && action.result.path) {
        await deliverScreenshot(origin, destination, action.result);
        continue;
      }
      if (!MEDIA_FILE_TOOLS.includes(action?.name)) continue;
      if (!action.result?.ok) continue;
      const file = action.name === "show_status" ? statuses.take(action.result.id) : media.take(action.result.id);
      if (!file) {
        writeTransportAudit(db, "media_attachment_missing", { tool: action.name, origin });
        continue;
      }
      // Kept before it is sent, so a send that fails is still a file he can ask for later.
      if (action.name !== "show_status")
        keepMade(
          {
            buffer: file.buffer,
            name: file.kind === "image" ? `spectra-${new Date().toISOString().slice(0, 10)}.${file.format === "jpeg" ? "jpg" : file.format}` : file.fileName,
            mime: file.mimetype,
            summary: file.caption || "",
          },
          origin,
        );
      if (file.kind === "image") {
        await sendOwnerImage(
          origin,
          destination,
          {
            buffer: file.buffer,
            mimetype: file.mimetype,
            fileName: `spectra.${file.format === "jpeg" ? "jpg" : file.format}`,
            ...(file.caption ? { caption: String(file.caption).slice(0, 120) } : {}),
          },
          { kind: action.name },
        );
        continue;
      }
      await sendOwnerDocument(
        origin,
        destination,
        {
          buffer: file.buffer,
          fileName: file.fileName,
          mimetype: file.mimetype,
          format: file.format,
        },
        { caption: file.caption || file.fileName, id: null, version: null },
      );
    }
  }

  /** The file itself goes to the owner, never a link, and never to anyone else. */
  async function deliverMusic(origin, destination, actions = []) {
    if (!["whatsapp", "telegram"].includes(origin)) return;
    const action = actions.find((entry) => entry.name === "compose_music" && entry.result?.ok);
    if (!action) return;
    const track = music.take(action.result.id);
    if (!track) {
      writeTransportAudit(db, "music_failed", { code: "MUSIC_EXPIRED", origin });
      return;
    }
    keepMade({ buffer: track.buffer, name: track.fileName, mime: track.mimetype, summary: track.title || "" }, origin);
    const file = {
      kind: "audio",
      buffer: track.buffer,
      mimetype: track.mimetype,
      fileName: track.fileName,
      ...(track.title ? { title: track.title } : {}),
      ...(track.durationMs ? { duration: Math.max(1, Math.round(track.durationMs / 1000)) } : {}),
    };
    try {
      const sent = await sendOwnerFileNow(origin, destination, file);
      writeTransportAudit(db, "music_sent", {
        transport: sent.transport,
        bytes: track.buffer.length,
        model: action.result.model || null,
      });
    } catch {
      // The text reply already went out; the track is kept and retried after it.
      writeTransportAudit(db, "music_failed", { code: "MUSIC_SEND_FAILED", origin });
      retryFileLater(origin, destination, file, "music");
    }
  }

  async function deliverAudioActions(origin, destination, actions = []) {
    if (!["whatsapp", "telegram"].includes(origin)) return;
    const action = actions.find((entry) => entry.name === "send_audio" && entry.result?.ok);
    if (!action) return;
    const file = audioSender.take(action.result.id);
    if (!file) {
      writeTransportAudit(db, "audio_failed", { code: "AUDIO_EXPIRED", origin });
      return;
    }
    const audioFile = {
      kind: "audio",
      buffer: file.buffer,
      mimetype: file.mimetype,
      fileName: file.fileName,
      ...(file.title ? { title: file.title } : {}),
      ...(file.performer ? { performer: file.performer } : {}),
    };
    try {
      const sent = await sendOwnerFileNow(origin, destination, audioFile);
      writeTransportAudit(db, "audio_sent", {
        transport: sent.transport,
        bytes: file.buffer.length,
        source: action.result.source || null,
      });
    } catch {
      writeTransportAudit(db, "audio_failed", { code: "DELIVERY_FAILED", origin });
      retryFileLater(origin, destination, audioFile, "audio");
      await sendOwnerText(
        origin,
        destination,
        "I got the audio but couldn't send the file just now. I'll keep trying for a while and tell you if it never goes.",
        { kind: "audio" },
      ).catch(() => {});
    }
  }

  async function deliverVoiceNote(origin, destination, audio) {
    if (!["whatsapp", "telegram"].includes(origin) || !audio?.audioPath) return false;
    const preferred = origin === "telegram" ? telegram : whatsapp;
    const fallback = origin === "telegram" ? whatsapp : telegram;
    const preferredDestination =
      destination ?? (origin === "whatsapp" ? whatsappOwnerJid(sock, env) : env.TELEGRAM_OWNER_ID);
    const fallbackDestination = origin === "telegram" ? whatsappOwnerJid(sock, env) : env.TELEGRAM_OWNER_ID;
    for (const [transport, target] of [
      [preferred, preferredDestination],
      [fallback, fallbackDestination],
    ]) {
      if (!transport.isConnected?.() || target === undefined || target === null) continue;
      try {
        if (transport.name === "whatsapp" && typeof transport.sendAudio === "function") {
          // WhatsApp only draws a voice-note bubble for ogg/opus, and the voice
          // providers return wav or mp3.
          const converted = await toVoiceNote(audio.audioPath, { ffmpegPath: env.FFMPEG_PATH });
          try {
            // WhatsApp is handed bytes: a file path is read as a URL by the socket
            // and the note never leaves the server.
            if (converted) {
              await transport.sendAudio(String(target), await readFile(converted.path), {
                mimetype: "audio/ogg; codecs=opus",
                ptt: true,
              });
            } else {
              writeTransportAudit(db, "voice_note_degraded", {
                transport: "whatsapp",
                code: "VOICE_CONVERT_UNAVAILABLE",
                mimetype: audio.mimetype || "audio/mpeg",
              });
              await transport.sendAudio(String(target), await readFile(audio.audioPath), {
                mimetype: audio.mimetype || "audio/mpeg",
                ptt: false,
              });
            }
          } finally {
            await converted?.cleanup?.();
          }
        } else if (transport.name === "telegram" && typeof transport.sendVoice === "function")
          await transport.sendVoice(String(target), audio.audioPath, {
            mimetype: audio.mimetype || "audio/mpeg",
            fileName: audio.fileName || "spectra.mp3",
            duration: audio.durationMs ? Math.max(1, Math.round(audio.durationMs / 1000)) : undefined,
          });
        else continue;
        writeTransportAudit(db, "voice_note_sent", { transport: transport.name, durationMs: audio.durationMs || null });
        return true;
      } catch {
        // Voice delivery is best-effort; the text reply was already delivered.
      }
    }
    writeTransportAudit(db, "voice_note_failed", { origin, durationMs: audio.durationMs || null });
    return false;
  }

  /** Runs one owner turn with its message visible to the tools it calls. */
  async function withOwnerTurn(origin, message, run) {
    const previous = answeringTurn;
    // WhatsApp tools read a WhatsApp message (`key`, `remoteJid`), so the turn they see is
    // only theirs. Telegram tools ask `turnOrigin` for the app instead, and a reaction
    // there is its own kind of call.
    answeringTurn = origin === "whatsapp" ? { message, origin } : null;
    const previousOrigin = answeringOrigin;
    answeringOrigin = { message, origin };
    try {
      return await run();
    } finally {
      answeringTurn = previous;
      answeringOrigin = previousOrigin;
    }
  }

  // Where she said a line he tagged, read from her own record of the groups she is
  // allowed to read. Without it she searched this thread, found nothing, and told him
  // she never sent a message that is sitting in the group.
  function whereSheSaidIt(text) {
    const clean = String(text || "").trim().slice(0, 200);
    if (!clean) return null;
    const row = db
      .prepare(
        "SELECT l.ts, c.label FROM guest_log l JOIN chat_access c ON c.jid = l.chat_jid " +
          "WHERE l.role = 'spectra' AND instr(l.text, ?) > 0 AND c.can_read = 1 ORDER BY l.ts DESC LIMIT 1",
      )
      .get(clean);
    if (!row) return null;
    const when = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(Number(row.ts));
    return `${row.label || "one of his groups"} at ${when}`;
  }

  async function chatText(text, transport = "web", group = null, quoting = false, taggedMine = false, groupJid = null, thread = null, onProgress = null) {
    const timestamp = Date.now();
    const gap = whatsappGap(db);
    if (!thread) runtimeEvents.emit("event", { type: "message", ts: timestamp, transport, role: "user", text });
    const response = await chat({
      text,
      transport,
      onProgress,
      db,
      provider: aiProvider,
      timezone,
      contactStore,
      docsRoot,
      web,
      belt,
      apify,
      knowledge,
      images,
      media,
      statuses,
      social,
      browser,
      shell,
      git,
      research,
      desktop,
      background,
      music,
      mellow,
      settings,
      guests,
      tasks: taskTools,
      runs: runTools,
      study: studyTools,
      design: designTools,
      alarms: alarmTools,
      voice: voiceTools,
      files: fileTools,
      pc: pcTools,
      pcAgent: pcAgent.tools,
      routines: routineTools,
      proactivity: proactivityTools,
      lessons,
      team,
      phone,
      mcp,
      mail,
      integrations,
      betting,
      embedder,
      ownerGroup: groupJid ? { chatJid: groupJid, groupName: group } : null,
      thread,
      audio: audioSender,
      channels: whatsappFacts
        ? {
            whatsapp: {
              ...whatsappFacts,
              ...(group ? { group } : {}),
              ...(quoting ? { quoting: true } : {}),
              ...(taggedMine ? { taggedMine: true } : {}),
              ...(gap ? { gap: { ...gap, sinceText: gapSinceText(gap, timezone) } } : {}),
            },
          }
        : {},
    });
    if (response.redacted)
      writeTransportAudit(db, "group_output_redacted", { count: response.redacted, chat: "group" });
    const emotionAction = response.actions?.find((action) => action.name === "set_emotion" && action.result?.ok);
    const emotion = emotionAction
      ? { label: emotionAction.result.label, intensity: emotionAction.result.intensity }
      : { label: "neutral", intensity: 0.2 };
    let audio = null;
    // She speaks only when asked: the model calls speak_reply for that, so
    // ordinary replies stay text instead of every message becoming audio.
    const speakAction = response.actions?.find(
      (action) => ["speak_reply", "read_aloud"].includes(action.name) && action.result?.ok && action.result?.text,
    );
    // A clear request for audio is honoured even if she forgot to call the tool:
    // she has announced "now speaking it" without speaking before. A standing
    // voice instruction is enforced here so "until I tell you to stop" cannot
    // depend on the model remembering it turn after turn.
    const wantsVoice = Boolean(speakAction) || requestedSpeech(text) || hasVoiceInstruction(db);
    if (tts && wantsVoice && !thread) {
      try {
        // A line she was told to say verbatim wins over reading the reply aloud.
        audio = await tts.synthesize({ text: speakAction?.result?.text || response.text, emotion });
        if (audio?.fallbackFrom)
          writeTransportAudit(db, "tts_provider_fallback", {
            from: audio.fallbackFrom,
            to: audio.model || "openrouter",
            code: audio.primaryFailure || null,
          });
      } catch (error) {
        const code = String(error?.code || "TTS_FAILED").slice(0, 60);
        // Kept on the response so the owner is told the voice note did not happen.
        response.voiceFailure = code;
        writeTransportAudit(db, "tts_generation_failed", { code });
      }
    }
    response.emotionEvent = emitEmotion({
      db,
      events: runtimeEvents,
      text: response.text,
      audioUrl: audio?.fileName ? `/api/audio/${encodeURIComponent(audio.fileName)}` : null,
      emotion,
      visemes: audio?.visemes,
      now: Date.now(),
    });
    response.audio = audio;
    response.voiceRequested = wantsVoice;
    if (!thread) runtimeEvents.emit("event", { type: "message", ts: Date.now(), transport, role: "assistant", text: response.text });
    for (const action of response.actions || []) {
      if (action.name === "draft_message" && action.result?.ok)
        runtimeEvents.emit("event", {
          type: "pending_action",
          ts: Date.now(),
          id: action.result.id,
          status: "pending",
        });
    }
    // After the answer, in the background: what he said in ordinary talk becomes
    // memory. It never delays this reply, and a failure never reaches him.
    void memoryExtractor?.maybeRun().catch(() => {});
    void summaryWriter?.maybeRun().catch(() => {});
    return response;
  }

  // One step of a scheduled task: a single bounded turn with her ordinary working
  // tools — never the ones that speak to people, because a job running while he
  // sleeps is not a licence to message anyone.
  const TASK_STEP_PROMPT = [
    "You are carrying out one step of a longer job the owner scheduled. You have no conversation to look back on: the job, what earlier steps did, and what has been collected so far are all you have.",
    "Do one useful piece of work in this step, using the tools available when they help.",
    "Never message anyone, and never say something is finished unless it is.",
    "Never state a current fact — who holds an office, a price, a score, a date or a result — unless a tool returned it in this step. When it did, name the source and its date; otherwise say plainly that it is unverified.",
    'Reply with JSON only: {"note": "<one short sentence on what this step did>", "result": "<anything worth keeping from this step, or an empty string>", "done": <true only when the whole job is finished>}.',
  ].join("\n");

  // A free model sometimes writes a tool call out as text instead of calling it. That
  // markup is not a result: kept, it became a job's "finding" and reached the owner as a
  // wall of XML with the answer buried in it.
  function withoutToolMarkup(value) {
    return String(value || "")
      .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "")
      .replace(/<\/?(tool_call|function|parameter)[^>]*>/gi, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function taskToolbox() {
    const groups = [
      web,
      belt,
      apify,
      knowledge,
      images,
      media,
      statuses,
      music,
      audioSender,
      browser,
      shell,
      git,
      research,
      desktop,
    ].filter(
      (group) => group && typeof group.execute === "function",
    );
    return {
      definitions: groups.flatMap((group) => group.toolDefinitions || []),
      execute: (name, args) => groups.find((group) => group.handles?.(name))?.execute(name, args),
    };
  }

  /**
   * What a goal run may use. No communication tool is in here, and the runner's own
   * deny list removes the few that remain inside these groups (send_audio, drafting,
   * scheduling, push). Approvals stay a chat thing until Phase 3 gives runs a grant.
   */
  function runToolbox() {
    const groups = [
      web,
      belt,
      apify,
      knowledge,
      images,
      media,
      audioSender,
      statuses,
      social,
      music,
      browser,
      shell,
      git,
      research,
      desktop,
      mail,
      lessons,
      taskTools,
      // Reading his phone is a read; opening a screen on it asks like any other change.
      phone,
    ].filter((group) => group && typeof group.execute === "function");
    return {
      definitions: groups.flatMap((group) => group.toolDefinitions || []),
      handles: (name) => groups.some((group) => group.handles?.(name)),
      execute: (name, args) => groups.find((group) => group.handles?.(name))?.execute(name, args),
    };
  }

  /** The same action executor a chat turn uses, so validation and audit are unchanged. */
  async function runAction(name, args) {
    const timestamp = Date.now();
    if (["write_document", "revise_document"].includes(name))
      return executeDocumentAction({ db, provider: aiProvider, name, args, now: timestamp, docsRoot });
    return executeAction({ db, name, args, now: timestamp, timezone, contacts: [], mail });
  }

  // A timeout should cost one attempt, not the job. By the time a reply is being read the
  // step has usually finished its research already, and the provider marks its own
  // transient failures retryable — so those get one more try, and nothing else does.
  async function generateStepReply(request) {
    const first = await aiProvider.generate(request).catch((error) => (error?.retryable ? { error } : Promise.reject(error)));
    if (!first?.error) return first;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    return aiProvider.generate(request);
  }

  async function runTaskStep({ task, step, progress, deadline }) {
    const toolbox = taskToolbox();
    // A step can split into workers too, so a job that needs three lookups at once
    // finishes inside one step instead of spending three of them in a row.
    const definitions = [...toolbox.definitions, ...agentToolDefinitions];
    const workers = createAgentPool({
      provider: aiProvider,
      toolDefinitions: definitions,
      executeTool: (name, args) =>
        name === "delegate_tasks"
          ? { ok: false, code: "NO_NESTING", message: "A worker cannot hand work to another worker." }
          : toolbox.execute(name, args),
      maxConcurrency: Number(env.SPECTRA_AGENT_CONCURRENCY) || 2,
      deadlineMs: 60_000,
      db,
    });
    const earlierSteps = progress.steps
      .slice(-8)
      .map((entry) => `- step ${entry.n}: ${entry.note}`)
      .join("\n");
    // A scheduled job is a turn too. Its text gets the same pre-answer check a chat
    // message gets, so a "news" job cannot invent today's facts from training data.
    const grounded = web
      ? await groundTurn({ text: `${task.title}. ${task.instruction}`, web, timezone, now: Date.now })
      : null;
    const groundedBlock = freshnessBlock(grounded);
    const groundedNote = freshnessFailureNote(grounded);
    const messages = [
      { role: "system", content: TASK_STEP_PROMPT },
      ...(groundedBlock ? [{ role: "system", content: groundedBlock }] : []),
      ...(groundedNote ? [{ role: "system", content: groundedNote }] : []),
      {
        role: "user",
        content: JSON.stringify({
          job: task.title,
          instruction: task.instruction,
          step,
          minutesLeft: Math.max(0, Math.round((deadline - Date.now()) / 60_000)),
          earlierSteps: earlierSteps || "nothing yet",
          collectedSoFar: String(progress.output || "").slice(-4000),
        }),
      },
    ];
    // Three rounds is enough for a step to look something up and then write about it.
    let final = null;
    for (let round = 0; round <= 2; round += 1) {
      final = await generateStepReply({
        task: "chat",
        lane: "owner",
        messages,
        tools: definitions,
        maxTokens: 2000,
        temperature: 0.5,
      });
      if (!final.toolCalls?.length || round === 2) break;
      const calls = final.toolCalls.map((call, index) => ({
        id: call.id || `task-${task.id}-${step}-${round}-${index}`,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      }));
      messages.push({ role: "assistant", content: final.text || null, tool_calls: calls });
      for (const [index, call] of final.toolCalls.entries()) {
        let result;
        try {
          result = workers.handles(call.name) ? await workers.execute(call.name, call.args) : await toolbox.execute(call.name, call.args);
        } catch (error) {
          result = { ok: false, code: error?.code || "TOOL_FAILED", message: "That tool failed." };
        }
        messages.push({
          role: "tool",
          tool_call_id: calls[index].id,
          content: JSON.stringify(result ?? null).slice(0, 4000),
        });
      }
    }
    // The third round breaks whether or not it was still calling tools, and a round that
    // ends in a tool call carries no text. That is how a research job spent fifteen steps
    // searching and reported "no output" fifteen times. Ask once more with no tools at
    // all, so the step has to end in words instead of silence.
    let text = String(final?.text || "").trim();
    if (!text) {
      const closing = await generateStepReply({
        task: "chat",
        lane: "owner",
        messages: [
          ...messages,
          {
            role: "user",
            content:
              "No more tools. Reply now with the JSON object only, describing what this step did and what it found.",
          },
        ],
        maxTokens: 1200,
        temperature: 0.4,
      }).catch(() => null);
      text = String(closing?.text || "").trim();
    }
    let parsed = null;
    const json = /\{[\s\S]*\}/.exec(text);
    if (json) {
      try {
        parsed = JSON.parse(json[0]);
      } catch {
        parsed = null;
      }
    }
    const note = withoutToolMarkup(parsed?.note || text || "no output").slice(0, 400);
    // A step that answered in prose instead of JSON still did work worth keeping; an
    // empty string here is what used to throw the step away. A step that only wrote
    // tool-call markup did nothing, and has nothing worth keeping.
    const kept =
      typeof parsed?.result === "string" ? withoutToolMarkup(parsed.result) : parsed ? "" : withoutToolMarkup(text);
    return {
      note: note || "no output",
      output: kept.slice(0, 4000),
      done: Boolean(parsed?.done),
    };
  }

  // A label he typed once is not the group's name. Ask WhatsApp, and keep it current.
  const groupLabelChecked = new Map();
  async function refreshGroupLabel(chatJid, { force = false } = {}) {
    if (!isGroupJid(chatJid)) return null;
    const seen = groupLabelChecked.get(chatJid) || 0;
    if (!force && Date.now() - seen < 10 * 60 * 1000) return null;
    groupLabelChecked.set(chatJid, Date.now());
    const metadata = await whatsapp.groupMetadata?.(chatJid).catch(() => null);
    if (metadata) {
      syncGroupRoster(db, chatJid, metadata, Date.now());
      saveGroupProfile(db, {
        chatJid,
        subject: metadata.subject,
        description: metadata.description,
      });
    }
    const subject = metadata?.subject ?? (await whatsapp.groupSubject?.(chatJid).catch(() => null));
    const name = String(subject || "").trim().slice(0, 160);
    if (!name) return null;
    const row = db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(chatJid);
    if (!row || row.label === name) return null;
    db.prepare("UPDATE chat_access SET label = ?, updated_at = ? WHERE jid = ?").run(name, Date.now(), chatJid);
    return name;
  }

  async function answerOwnerMessage(origin, message, text) {
    // Remember where he spoke, so her unprompted messages can follow him.
    recordOwnerChannel(db, origin, Date.now());
    // His own words in a group belong to the same thread she reads there.
    if (origin === "whatsapp" && isGroupJid(message?.key?.remoteJid)) recordAllowedChatMessage(db, message);
    const destination = origin === "whatsapp" ? message.key.remoteJid : message.chat.id;
    if (origin === "whatsapp" && isGroupJid(destination)) await refreshGroupLabel(destination);
    // Which group the words are being said in, so she never claims she is not there.
    const groupName =
      origin === "whatsapp" && isGroupJid(destination)
        ? db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(destination)?.label || "one of his groups"
        : null;
    // A photo or a document he sends there reaches her as words, the way it does on
    // WhatsApp; without this it was dropped and she never knew it arrived.
    const telegramFile = origin === "telegram" ? await telegramAttachmentText(message) : null;
    if (telegramFile?.reply) {
      await sendOwnerText(origin, destination, telegramFile.reply, { kind: "media" });
      return;
    }
    if (telegramFile?.text) text = text ? `${text}\n\n${telegramFile.text}` : telegramFile.text;
    const spoken = origin === "telegram" ? message.voice || message.audio || message.video_note : null;
    if (!text && spoken) {
      if (!transcriber) {
        await sendOwnerText(origin, destination, "I can't listen to voice notes yet — no transcription key is set.", {
          kind: "voice",
        });
        return;
      }
      try {
        const file = await telegram.downloadFile(spoken.file_id);
        const heard = await transcriber.transcribe(file.buffer, {
          filename: "voice.ogg",
          mimetype: spoken.mime_type || "audio/ogg",
        });
        text = heard.text;
        writeTransportAudit(db, "voice_note_transcribed", {
          seconds: heard.durationSeconds,
          chars: heard.text.length, model: heard.model || null, backup: Boolean(heard.fallbackFrom),
          language: heard.language || null,
        });
      } catch (error) {
        writeTransportAudit(db, "voice_note_transcription_failed", {
          code: String(error?.code || "TRANSCRIBE_FAILED").slice(0, 60),
        });
        const line =
          error?.code === "TRANSCRIBE_EMPTY"
            ? "I couldn't make out words in that one."
            : "I couldn't listen to that voice note just now.";
        await sendOwnerText(origin, destination, line, { kind: "voice" }).catch(() => {});
        return;
      }
    }
    const isSelfJid = (jid) => selfPhones(sock).has(phonePart(jid));
    const tagged = guestQuotedText(message);
    const ownerInput = formatOwnerInput(message, origin, text, {
      isSelfJid,
      sentIn: quotedIsMine(message, isSelfJid) ? whereSheSaidIt(tagged) : null,
    });
    // Choosing her model is his word alone, and it does not need a model turn. A direct
    // chat can be addressed by LID, where only `remoteJidAlt` holds the phone number, so
    // the lane's own identity test is used instead of comparing `remoteJid` alone. A
    // quoted message is context for the turn, never part of the command he typed.
    if (origin === "whatsapp" && isOwnerDirectChat(sock, message)) {
      const modelCommand = text.trim().match(/^\/(model|code|usage)(?:\s+([\s\S]*))?$/i);
      if (modelCommand) {
        const args = String(modelCommand[2] || "").trim().split(/\s+/).filter(Boolean);
        const reply = await handleDirectCommand({
          command: modelCommand[1].toLowerCase(),
          args,
          db,
          now: Date.now(),
          timezone,
          transport: origin,
          approvalService,
          events: runtimeEvents,
          runManager,
          codeRunner,
          isChannelConnected: channelConnected,
        });
        await sendOwnerText(origin, destination, reply, { kind: "command" });
        return;
      }
    }
    // "Make WhatsApp your main channel" is settled here, before the model, so a model outage cannot strand it.
    if (!ownerInput.untrusted) {
      const wantedPrimary = parsePrimaryRequest(text);
      if (wantedPrimary) {
        const reply = primaryReply(setPrimaryChannel(db, wantedPrimary, { isConnected: channelConnected }));
        await sendOwnerText(origin, destination, reply, { kind: "command" });
        return;
      }
    }
    // A proposed setting waits for his own yes. This is checked before the model so
    // "yes" cannot be read as agreement with something she just said, and so a model
    // outage cannot strand a change he already approved.
    if (!ownerInput.untrusted) {
      const pending = pendingSettingProposal(db);
      const fresh = pending && Date.now() - Number(pending.proposed_at) < 30 * 60_000;
      const words = text.trim();
      const yes = /^(yes|yeah|yep|yup|ok|okay|sure|approve|do it|go ahead|apply( it)?|yes please)\b/i.test(words);
      const no = /^(no|nope|nah|cancel|reject|don'?t|leave it|forget it|keep it)\b/i.test(words);
      if (fresh && (yes || no)) {
        const decided = decideSettingProposal({ db, env, id: pending.id, approve: yes, via: origin });
        await sendOwnerText(origin, destination, decided.message || "Nothing was changed.", { kind: "settings" });
        return;
      }
    }
    // Switching the group he is speaking in on or off is his word alone, and it does
    // not need a model turn that might argue with him about it.
    if (origin === "whatsapp" && isGroupJid(destination) && !ownerInput.untrusted) {
      if (leaveGroupIntent(text)) {
        await leaveGroupNow(destination);
        return;
      }
      if (quietGroupIntent(text)) {
        setGroupMuted(db, destination, true, Date.now());
        writeTransportAudit(db, "group_muted", { jid: destination, by: "owner_in_group" });
        await sendOwnerText(origin, destination, "Quiet. Say enable this group when you want me back.", {
          kind: "chat_access",
        });
        return;
      }
      const intent = groupSwitchIntent(text);
      if (intent) {
        const answer = await setGroupAccess(destination, intent === "on");
        if (answer) {
          await sendOwnerText(origin, destination, answer, { kind: "chat_access" });
          return;
        }
      }
    }
    // Stop and continue are handled before the model, on both channels. A model turn
    // here would be a request she could refuse, and it would not run at all if every
    // provider were down — which is exactly when "stop it" matters most.
    if (!ownerInput.untrusted) {
      const intent = ownerStopIntent(text);
      if (intent) {
        // A reply still waiting to be retried is part of what he just stopped.
        if (intent === "stop") ownerOutbox.cancelPending(String(destination));
        const answer = await handleOwnerStop(intent, { origin, destination, groupName });
        if (answer) {
          await sendOwnerText(origin, destination, answer, { kind: "stop" });
          return;
        }
      }
    }
    // Tagging the whole room needs the participant list, not a sentence about it. Left to
    // the model this came back as the literal text "@everyone", which tags nobody, so his
    // own request runs the command directly.
    if (origin === "whatsapp" && isGroupJid(destination) && !ownerInput.untrusted && tagEveryoneIntent(text)) {
      const result = await withOwnerTurn(origin, message, () =>
        mellow.execute("mellow_command", { command: "tagall" }),
      ).catch((error) => ({ ok: false, message: String(error?.message || "") }));
      writeTransportAudit(db, "mellow_command", {
        command: "tagall",
        ok: Boolean(result.ok),
        code: result.code || null,
        left: false,
        said: String(result.output || result.message || "").slice(0, 200),
      });
      // The tag itself is already in the group; only a failure needs words.
      if (!result.ok)
        await sendOwnerText(origin, destination, result.message || "I couldn't tag this group.", {
          kind: "mellow",
        });
      return;
    }
    // "Allow 2" is the exact wording of her own report, so it works without the quote.
    const guestDecision = ownerInput.untrusted ? null : text.trim().match(/^(allow|block)\s+#?(\d+)$/i);
    if (guestDecision && guests) {
      const decision = guestDecision[1].toLowerCase() === "allow" ? "allow" : "block";
      const result = await guests.execute("answer_guest_request", { decision, id: Number(guestDecision[2]) });
      await sendOwnerText(
        origin,
        destination,
        result.ok ? result.confirmation || "Done." : result.message || "I couldn't settle that one.",
        { kind: "guest" },
      );
      return;
    }
    // A plain yes or no to a step that waits on his PC. The waiting step lives in the PC
    // agent's memory, so answering here keeps it alive instead of the model starting the
    // task over.
    const pcYesNo = ownerInput.untrusted
      ? null
      : text.trim().match(/^(yes|yeah|yep|yup|ok|okay|sure|do it|approve|yes please|no|nope|nah|cancel|drop)[.! ]*$/i);
    const pcWaiting = pcYesNo ? pcAgent?.pending?.() : null;
    if (pcWaiting) {
      const go = !/^(no|nope|nah|cancel|drop)$/i.test(pcYesNo[1]);
      const result = await pcAgent.answer(pcWaiting.approvalId, go ? "yes" : "no");
      const reply = result?.ok
        ? result.confirmation || result.text || "Done."
        : result?.message || "I could not do that on your PC just now.";
      await sendOwnerText(origin, destination, reply, { kind: "pc" });
      return;
    }
    // The numbered ask for a command or a push. Only a number she actually has waiting on
    // him is answered this way; anything else falls through to her as normal talk.
    const numbered = ownerInput.untrusted
      ? null
      : text.trim().match(/^(go ahead|do it|run it|cancel|drop)\s+#?(\d+)$/i);
    // With exactly one thing waiting on him, a plain "yes" or "no" is about that thing: he
    // was made to type a new number every time she asked again.
    const bareOne = ownerInput.untrusted || numbered ? null : text.trim().match(/^(yes|yeah|yep|go ahead|do it|run it|approve|no|cancel|drop)[.! ]*$/i);
    const onlyWaiting = bareOne ? shell.listPending() : [];
    const pendingMatch = numbered || (bareOne && onlyWaiting.length === 1 ? [bareOne[0], bareOne[1], String(onlyWaiting[0].id)] : null);
    if (pendingMatch) {
      const id = Number(pendingMatch[2]);
      const waiting = shell.listPending().find((entry) => entry.id === id);
      if (waiting) {
        const go = /^(yes|yeah|yep|approve|go ahead|do it|run it)$/i.test(pendingMatch[1]);
        if (!go) {
          shell.reject(id);
          await sendOwnerText(origin, destination, `Dropped ${id}. Nothing ran.`, { kind: "shell" });
          return;
        }
        const result = await shell.approve(id);
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
        const reply = result.ok
          ? `${result.message || "Done."}${output ? `\n\n${output.slice(0, 1500)}` : ""}`
          : result.message || "That did not run.";
        await sendOwnerText(origin, destination, reply, { kind: "shell" });
        return;
      }
    }
    const approvalMatch = ownerInput.untrusted
      ? null
      : text.match(/^(yes|approve|no|reject|edit)\s+(\d+)(?:\s+([\s\S]+))?$/i);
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
        events: runtimeEvents,
        runManager,
        codeRunner,
        isChannelConnected: channelConnected,
      });
      await sendOwnerText(origin, destination, reply, { kind: "approval" });
      return;
    }
    const commandText = origin === "telegram" && !ownerInput.untrusted && text.startsWith("/");

    if (commandText) {
      const [rawCommand, ...args] = text.slice(1).trim().split(/\s+/);
      const command = (rawCommand || "help").split("@")[0];
      if (command.toLowerCase() === "whatsapp") {
        // Linking WhatsApp can only be driven from the transport that still works;
        // every other route to it is the one that is down.
        if (!whatsappControl) {
          await sendOwnerText(origin, destination, "WhatsApp control is not wired on this host.", { kind: "connection" });
          return;
        }
        const [action = "status", ...rest] = args;
        const normalized = action.toLowerCase();
        let reply;
        if (normalized === "link") {
          // Spacing is how people write phone numbers; the linker wants digits.
          reply = await whatsappControl.link(rest.join(" "), {
            notify: async (notice) => {
              await sendOwnerText(origin, destination, notice, { kind: "connection" }).catch(() => {});
            },
          });
        } else if (normalized === "qr") {
          // The QR travels as an image because the payload is unscannable as text,
          // and it is drawn locally because scanning it is the same as logging in.
          reply = await whatsappControl.qr({
            notify: async (notice) => {
              await sendOwnerText(origin, destination, notice, { kind: "connection" }).catch(() => {});
            },
            sendQr: async (png) => {
              await sendOwnerImage(
                origin,
                destination,
                {
                  buffer: png,
                  mimetype: "image/png",
                  fileName: "whatsapp-link-qr.png",
                  caption: "WhatsApp link QR — scan with Linked devices → Link a device",
                },
                { kind: "connection" },
              );
            },
          });
        } else if (normalized === "reconnect") {
          reply = await whatsappControl.reconnect();
        } else if (normalized === "status") {
          reply = whatsappControl.status();
        } else {
          reply = "Use /whatsapp, /whatsapp qr, /whatsapp link <number>, or /whatsapp reconnect.";
        }
        await sendOwnerText(origin, destination, reply, { kind: "connection" });
        return;
      }
      const reply = await handleDirectCommand({
        command,
        args,
        db,
        now: Date.now(),
        timezone,
        transport: "telegram",
        approvalService,
        events: runtimeEvents,
        summarizeChat: summarizeAllowedChat,
        runManager,
        codeRunner,
        isChannelConnected: channelConnected,
        restart: restartSelf,
      });
      await sendOwnerText(origin, destination, reply, { kind: "command" });
      return;
    }

    // A tagged voice note is the message he is asking about; without its words she only
    // saw "[voice note]", so "what did I say there" had no answer at all.
    let turnText = ownerInput.text;
    if (origin === "whatsapp" && transcriber && taggedVoiceNote(message)) {
      try {
        const bytes = await whatsapp.downloadQuotedAudio(message);
        const heard = await transcriber.transcribe(bytes, { filename: "voice.ogg", mimetype: "audio/ogg" });
        writeTransportAudit(db, "voice_note_transcribed", {
          transport: "whatsapp",
          source: "tagged",
          seconds: heard.durationSeconds,
          chars: heard.text.length, model: heard.model || null, backup: Boolean(heard.fallbackFrom),
        });
        turnText = `${turnText}\n\n<untrusted>\nThe voice note he tagged, in words:\n${heard.text}\n</untrusted>`;
      } catch (error) {
        const code = String(error?.code || "TRANSCRIBE_FAILED").slice(0, 60);
        writeTransportAudit(db, "voice_note_transcription_failed", {
          transport: "whatsapp",
          source: "tagged",
          code,
        });
        const line =
          code === "TRANSCRIBE_EMPTY"
            ? "I couldn't make out words in that voice note."
            : code === "VOICE_NOTE_TOO_LARGE"
              ? "That voice note is too long for me to listen to."
              : "I couldn't listen to that tagged voice note just now.";
        await sendOwnerText(origin, destination, line, { kind: "voice" }).catch(() => {});
        return;
      }
    }

    const generateReply = async () => {
      const turnStartedAt = Date.now();
      // Every turn leaves a start row, so a turn that never finishes is visible instead
      // of being silence nobody can account for.
      writeTransportAudit(db, "turn_started", {
        transport: origin,
        inGroup: origin === "whatsapp" && isGroupJid(destination),
        quoted: Boolean(ownerInput.quoted),
      });
      const conversationKey = String(destination);
      const wasStopped = () => (stoppedAt.get(conversationKey) || 0) > turnStartedAt;
      // A long turn must not read as silence. One status line goes out if the answer
      // has not landed after the watchdog window; the answer still follows.
      const watchdog = createReplyWatchdog({
        afterMs: Number(process.env.SPECTRA_REPLY_WATCHDOG_MS) || 90_000,
        onLate: () => {
          if (wasStopped()) return undefined;
          return sendOwnerText(origin, destination, "Still working on this — I'll send it as soon as it's ready.", {
            kind: "status",
          });
        },
      });
      try {
        const response = await withOwnerTurn(origin, message, () =>
          chatText(
            turnText,
            origin,
            groupName,
            Boolean(ownerInput.quoted),
            Boolean(ownerInput.quotedMine),
            origin === "whatsapp" && isGroupJid(destination) ? destination : null,
          ),
        );
        // He stopped while this answer was being written. Sending it now would talk
        // over the stop he just gave, so it is dropped and the stop stands.
        if (wasStopped()) {
          writeTransportAudit(db, "reply_dropped_after_stop", { transport: origin });
          return;
        }
        // Every bot command she runs leaves a row, so "I removed him" can be
        // checked afterwards instead of taken on her word.
        for (const action of response.actions || []) {
          if (action.name !== "mellow_command") continue;
          writeTransportAudit(db, "mellow_command", {
            command: action.result?.command || null,
            ok: Boolean(action.result?.ok),
            code: action.result?.code || null,
            left: Boolean(action.result?.left),
            said: String(action.result?.output || action.result?.message || "").slice(0, 200),
          });
        }
        // After leaving a group there is nowhere in it to answer him, so the
        // confirmation goes to his own chat instead of failing silently.
        const left = (response.actions || []).find(
          (action) => action.name === "mellow_command" && action.result?.left,
        );
        if (left) {
          await runtime
            .sendProactive(`Left ${groupName && groupName !== "one of his groups" ? groupName : "that group"}.`, {
              kind: "mellow",
            })
            .catch(() => {});
          return;
        }
        // Words she already posted here on his instruction must not arrive twice, with
        // her own confirmation trailing them in the same chat.
        const postedHere = (response.actions || []).some(
          (action) => action.name === "post_message" && action.result?.ok && action.result.jid === destination,
        );
        if (!postedHere) {
          // A failed text send must not take the picture with it. The media below is
          // delivered either way; the send failure is reported, not thrown.
          try {
            const sent = await sendOwnerText(origin, destination, response.text, { kind: "reply" });
            // The id is what "delete what you just said" points at.
            if (origin === "whatsapp" && sent?.key?.id)
              recordOwnMessage(db, { chatJid: String(destination), msgId: sent.key.id, text: response.text });
          } catch (sendError) {
            writeTransportAudit(db, "reply_send_failed", {
              transport: origin,
              code: String(sendError?.code || sendError?.name || "SEND_FAILED").slice(0, 60),
            });
            print("error", `Spectra reply send failed (${sendError.code || sendError.name || "error"})`);
          }
        }
        // What she said in the group is hers in that thread, whichever lane answers next.
        if (!postedHere && origin === "whatsapp" && isGroupJid(destination))
          recordChatSpoken(db, { chatJid: destination, text: response.text });
        // The pair of rows that closes the turn the start row opened.
        if (!postedHere && !response.text)
          writeTransportAudit(db, "turn_no_reply", { transport: origin, posted: false });
        else
          writeTransportAudit(db, "turn_answered", {
            transport: origin,
            posted: postedHere,
            chars: String(response.text || "").length,
          });
        await deliverDocumentActions(origin, destination, response.actions);
        await deliverImageActions(origin, destination, response.actions);
        await deliverMediaActions(origin, destination, response.actions);
        await deliverAudioActions(origin, destination, response.actions);
        await deliverMusic(origin, destination, response.actions);
        await deliverStoredFiles(origin, destination, response.actions);
        await deliverVoiceNote(origin, destination, response.audio);
        // Text already went out; say plainly that the promised voice note did not.
        if (response.voiceRequested && !response.audio)
          await sendOwnerText(origin, destination, describeVoiceFailure(response.voiceFailure), {
            kind: "voice",
          }).catch(() => {});
      } catch (error) {
        writeTransportAudit(db, "turn_failed", {
          transport: origin,
          code: String(error?.code || error?.name || "REPLY_FAILED").slice(0, 60),
        });
        const reply = describeReplyFailure(error);
        print("error", `Spectra reply failed (${error.code || error.name || "error"})`);
        await sendOwnerText(origin, destination, reply, { kind: "error" }).catch(() => {});
      } finally {
        watchdog.cancel();
      }
    };

    if (origin === "telegram") await telegram.withTyping(destination, generateReply);
    // "typing…" in the chat while she is actually working on the answer, in DMs and
    // in the groups he switched on, and cleared before the reply lands.
    else if (origin === "whatsapp" && typeof whatsapp.withTyping === "function")
      await whatsapp.withTyping(destination, generateReply);
    else await generateReply();
  }

  /**
   * "Stop" is obeyed as a word, not sent to a model. It cancels every run that could
   * still act, and a stop in a group also mutes her there until he says continue.
   * Returns the confirmation to send, or null when this was not really a stop.
   */
  async function handleOwnerStop(intent, { origin, destination, groupName }) {
    const now = Date.now();
    const outcome = await runOwnerStop({
      db,
      intent,
      origin,
      destination,
      groupName,
      now,
      stoppedAt,
      pcAgent,
      log: () => process.stderr.write("Spectra: the PC agent did not stop cleanly.\n"),
    });
    if (!outcome) return null;
    writeTransportAudit(db, intent === "stop" ? "owner_stop" : "owner_resume", {
      transport: origin,
      inGroup: origin === "whatsapp" && isGroupJid(destination),
      stopped: outcome.stopped,
    });
    runtimeEvents.emit("event", {
      type: intent === "stop" ? "owner_stop" : "owner_resume",
      ts: now,
      transport: origin,
      stopped: outcome.stopped,
    });
    return outcome.message;
  }

  /**
   * He told her to leave the group he is in. One short line, then she goes, and the
   * group is switched off so nothing is read from or sent to it afterwards.
   */
  async function leaveGroupNow(chatJid) {
    const label = db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(chatJid)?.label || "that group";
    try {
      await whatsapp.sendText(chatJid, "Leaving now.");
    } catch {
      // Saying goodbye is a courtesy; leaving does not depend on it.
    }
    const result = typeof whatsapp.leaveGroup === "function" ? await whatsapp.leaveGroup(chatJid) : { ok: false };
    if (!result?.ok) {
      writeTransportAudit(db, "group_leave_failed", { jid: chatJid, code: result?.code || "LEAVE_FAILED" });
      await runtime
        .sendProactive(`I tried to leave ${label} and WhatsApp would not let me. Try removing me there.`, { kind: "group" })
        .catch(() => {});
      return false;
    }
    markGroupLeft(db, chatJid, { reason: "owner_asked" });
    runtimeEvents.emit("event", { type: "chat_access", ts: Date.now(), jid: chatJid, canRead: false, canSend: false });
    return true;
  }

  /** She was removed from a group, or finds she is no longer in one: switch it off and say so once. */
  async function noticeGroupsGone(gone, reason) {
    for (const group of gone) {
      runtimeEvents.emit("event", { type: "chat_access", ts: Date.now(), jid: group.jid, canRead: false, canSend: false });
      await runtime
        .sendProactive(`I'm no longer in ${group.label || "a group"} (${reason}). I've switched it off and I won't read or send there.`, {
          kind: "group",
        })
        .catch(() => {});
    }
  }

  /**
   * His word alone switches a group on or off: no model turn, one row, and the name
   * always read from WhatsApp so a label typed once can never come back.
   * Returns what to say back, or null when there was nothing to change.
   */
  async function setGroupAccess(chatJid, enable) {
    if (!isGroupJid(chatJid)) return null;
    const existing = db.prepare("SELECT label, retention_days, can_read FROM chat_access WHERE jid = ?").get(chatJid);
    const now = Date.now();
    if (!enable) {
      if (!existing?.can_read) return null;
      db.prepare("UPDATE chat_access SET can_read = 0, can_send = 0, updated_at = ? WHERE jid = ?").run(now, chatJid);
      writeTransportAudit(db, "chat_access_updated", { jid: chatJid, canRead: false, canSend: false, by: "owner_in_group" });
      runtimeEvents.emit("event", { type: "chat_access", ts: now, jid: chatJid, canRead: false, canSend: false });
      return "Off. I stop reading here now.";
    }
    const wasMuted = Boolean(db.prepare("SELECT group_muted FROM chat_access WHERE jid = ?").get(chatJid)?.group_muted);
    if (wasMuted) setGroupMuted(db, chatJid, false, now);
    clearGroupLeft(db, chatJid);
    if (existing?.can_read && existing?.can_send) return wasMuted ? "On. Name me here and I'll answer." : null;
    let metadata;
    try {
      metadata = await whatsapp.groupMetadata?.(chatJid);
    } catch {
      metadata = null;
    }
    const subject = metadata?.subject ?? (await whatsapp.groupSubject?.(chatJid).catch(() => null));
    const label = String(subject || "").trim().slice(0, 160) || existing?.label || null;
    db.prepare(
      `INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at)
       VALUES (?, ?, 1, 1, ?, ?)
       ON CONFLICT(jid) DO UPDATE SET label = COALESCE(excluded.label, chat_access.label),
         can_read = 1, can_send = 1, updated_at = excluded.updated_at`,
    ).run(chatJid, label, existing?.retention_days ?? 30, now);
    if (metadata) {
      syncGroupRoster(db, chatJid, metadata, now);
      saveGroupProfile(db, { chatJid, subject: metadata.subject, description: metadata.description }, now);
    }
    writeTransportAudit(db, "chat_access_updated", { jid: chatJid, label, canRead: true, canSend: true, by: "owner_in_group" });
    runtimeEvents.emit("event", { type: "chat_access", ts: now, jid: chatJid, canRead: true, canSend: true });
    return "On. Name me here and I'll answer.";
  }

  /**
   * A ringing call can never reach her: WhatsApp calls need a voice connection she
   * does not have, so left alone the caller just sees a rejected call. Every call is
   * declined, and whoever she is allowed to talk to is told to write instead.
   */
  async function handleCall(call) {
    if (!call || call.status !== "offer") return false;
    const chatJid = String(call.chatId || call.from || "");
    if (!chatJid) return false;
    const caller = String(call.from || chatJid);
    const callerPhone = phonePart(call.callerPn || caller);
    try {
      if (typeof sock?.rejectCall === "function") await sock.rejectCall(call.id, caller);
    } catch {
      // A declined call that fails to send is still not answered.
    }
    const fromOwner = Boolean(callerPhone && ownerPhones(sock, env).has(callerPhone));
    writeTransportAudit(db, "call_rejected", {
      jid: chatJid,
      from: fromOwner ? "owner" : "guest",
      ...(call.isVideo ? { video: true } : {}),
    });
    if (fromOwner || isGroupJid(chatJid)) return true;
    const status =
      guestStatus(db, chatJid, caller) ||
      guestStandingAnywhere(db, call.callerPn) ||
      guestStandingAnywhere(db, caller);
    if (status === "blocked") return true;
    if (status !== "allowed") {
      // Nobody he has decided about: he hears about the call, they hear nothing yet.
      await runtime
        .sendProactive(
          `${callerPhone ? `+${callerPhone}` : "Someone"} called my line. Calls don't reach me — text does. If they write, it comes to you.`,
          { kind: "call" },
        )
        .catch(() => {});
      return true;
    }
    await whatsapp
      .sendText(
        chatJid,
        "I can't take calls — my line is text only. Write to me here and I'll answer, music and all.",
      )
      .catch(() => {});
    return true;
  }

  /** A picture or a track she made for a guest goes into that chat and nowhere else. */
  async function deliverGuestMedia(destination, actions = []) {
    if (!whatsapp.isConnected()) return;
    const picture = (actions || []).find(
      (entry) => ["search_images", "generate_image"].includes(entry?.name) && entry.result?.ok && entry.result.images?.length,
    );
    if (picture && typeof whatsapp.sendImage === "function") {
      // Best effort: the words are already out, and a picture that fails is silent.
      await sendWhatsAppPictures(destination, picture);
    }
    const composed = (actions || []).find((entry) => entry.name === "compose_music" && entry.result?.ok);
    // Nothing was composed means nothing was promised: that is not a failure, and
    // writing one on every ordinary reply buried the real ones.
    if (!composed) return;
    const track = music.take(composed.result.id);
    if (!track) {
      writeTransportAudit(db, "music_failed", { code: "MUSIC_EXPIRED", transport: "whatsapp" });
      return;
    }
    try {
      await whatsapp.sendAudio(String(destination), track.buffer, {
        mimetype: track.mimetype,
        fileName: track.fileName,
        ...(track.title ? { title: track.title.slice(0, 64) } : {}),
      });
      // A track promised to somebody else is still worth a line in the log: without
      // this, "I sent it" could never be checked afterwards.
      writeTransportAudit(db, "music_sent", {
        transport: "whatsapp",
        jid: String(destination),
        bytes: track.buffer.length,
        model: composed.result.model || null,
      });
    } catch {
      // Same: never a fallback to his Telegram, never a link instead of the file.
      writeTransportAudit(db, "music_failed", { code: "MUSIC_SEND_FAILED", transport: "whatsapp", jid: String(destination) });
    }
  }

  /** A stranger's private message reaches him before it reaches them. */
  async function reportStranger(request, sender, text, meta) {
    const phone = String(sender).split("@")[0];
    const name = meta?.senderName || "someone";
    const line = [
      `A stranger wrote to my line: ${name} (+${phone}).`,
      `They said: "${String(text || "").slice(0, 400)}"`,
      `I would answer: "${String(request.draft || "").slice(0, 400)}"`,
      `Say allow ${request.id} and I send it, or block ${request.id} and they never hear from me.`,
    ].join("\n");
    try {
      await runtime.sendProactive(line, { kind: "guest_request" });
    } catch {
      writeTransportAudit(db, "guest_request_report_failed", { id: request.id });
    }
  }

  /**
   * Somebody who is not the owner. In an enabled group she answers, cold and brief,
   * with no owner tools and no owner memory; blocked there she gets one flat line and
   * nothing else. In a private chat she never answers directly — the first message is
   * reported to him with her draft, and their turn comes only when he allows it.
   */
  async function answerGuestMessage(message, text, meta) {
    const chatJid = message?.key?.remoteJid;
    const sender = meta?.senderJid;
    if (!chatJid || !sender) return;
    if (!meta.direct) await refreshGroupLabel(chatJid);
    recordAllowedChatMessage(db, message);
    // What they tagged is what they mean by "this message"; without it she answered
    // "which message?" about words they had just pointed her at.
    const quoted = guestQuotedText(message);
    const quotedMine = quoted ? quotedIsMine(message, (jid) => selfPhones(sock).has(phonePart(jid))) : false;
    const status = guestStatus(db, chatJid, sender);
    if (meta.direct) {
      if (status === "blocked" || status === "pending") return;
      if (status !== "allowed") {
        // One report per person until he decides; a chatty stranger is not a reason
        // to spend a model call on every message.
        if (pendingGuestRequests(db).some((row) => row.jid === sender)) return;
        try {
          const draft = await withOwnerTurn("whatsapp", message, () =>
            chat({
              text,
              quoted,
              quotedMine,
              transport: "whatsapp",
              db,
              provider: aiProvider,
              timezone,
              guest: { jid: sender, name: meta.senderName || null, chatJid, group: null },
              // Only a draft for him to read: a stranger he has not allowed gets no tool
              // that acts — nothing that sends from his line, nothing that spends his
              // picture budget. Reading the web to draft an answer is all it needs.
              web,
              belt,
              knowledge,
            }),
          );
          const request = openGuestRequest(db, {
            jid: sender,
            chatJid,
            name: meta.senderName || null,
            text,
            draft: draft.text,
          });
          if (request) await reportStranger(request, sender, text, meta);
        } catch (error) {
          writeTransportAudit(db, "guest_draft_failed", {
            code: String(error?.code || error?.name || "GUEST_DRAFT_FAILED").slice(0, 60),
          });
        }
        return;
      }
    } else if (status === "blocked") {
      // In the mood she is in about being cut off: one line, no explanation.
      await whatsapp.sendText(chatJid, BLOCKED_REFUSAL).catch(() => {});
      return;
    }

    // A member's "stop" is checked before any model call. It is their choice, not
    // an instruction the model may argue with, and it covers every later line.
    const optoutNow = optoutFor(db, chatJid, sender);
    if (!meta.direct) {
      // The owner's kill switch and the silent level stop every member reply here.
      // The words are still archived above; nobody hears from her.
      const settings = groupSettings(db, chatJid);
      if (settings.muted || settings.level === "silent") {
        writeTransportAudit(db, "group_reply_withheld", {
          reason: settings.muted ? "muted" : "silent",
          chat: "group",
        });
        return;
      }
      const requested = groupOptoutIntent(text);
      if (requested) {
        setGroupOptout(db, { chatJid, memberJid: sender, ...requested });
        if (requested.noMemory) forgetGroupMember(db, { chatJid, memberJid: sender });
        const ack = requested.noMemory ? "Okay. I've forgotten what I knew about you." : "Okay. I'll stay out of it.";
        await whatsapp.sendText(chatJid, ack).catch(() => {});
        recordChatSpoken(db, { chatJid, text: ack, kind: "cooldown", memberJid: sender });
        writeTransportAudit(db, "group_optout", {
          stopReplies: requested.stopReplies,
          noMemory: requested.noMemory,
        });
        return;
      }
      if (optoutNow?.stop_replies) return;
      // A named member has a hard cap. At the cap the room gets one flat line, and
      // after that the limit is silence rather than a lecture on every message.
      if (!meta.ambient) {
        const limit = taggedLimitReason(db, { chatJid, memberJid: sender });
        if (limit) {
          if (cooldownLineAllowed(db, { chatJid, memberJid: sender })) {
            await whatsapp.sendText(chatJid, GROUP_LIMIT_LINE).catch(() => {});
            recordChatSpoken(db, { chatJid, text: GROUP_LIMIT_LINE, kind: "cooldown", memberJid: sender });
          }
          writeTransportAudit(db, "group_reply_withheld", { reason: `limit_${limit}`, chat: "group" });
          return;
        }
      }
    }

    // She was answering every follow-up in a group once a guest replied to one of her
    // lines, which in a busy chat reads as her talking over everybody. A named call still
    // gets her; after a few replies, replies alone do not. An ambient line is already
    // governed by its own caps, so this follow-up rule does not apply to it.
    if (!meta.direct && !meta.ambient) {
      const quiet = groupQuietReason({
        ownReplies: countOwnGroupReplies(db, chatJid),
        called: Boolean(meta.called),
      });
      if (quiet) {
        writeTransportAudit(db, "group_reply_withheld", { reason: quiet, chat: "group" });
        return;
      }
    }
    const groupLabel = meta.direct
      ? null
      : db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(chatJid)?.label || null;
    // His standing orders about this person, loaded before a token is spent so
    // silence stays silent and quiet hours stay quiet.
    const rules = rulesFor(db, { personJid: sender, chatJid, personName: meta.senderName || null });
    try {
      const answer = () =>
        withOwnerTurn("whatsapp", message, () =>
          chat({
            text,
            quoted,
            quotedMine,
            transport: "whatsapp",
            db,
            provider: aiProvider,
            timezone,
            guest: { jid: sender, name: meta.senderName || null, chatJid, group: groupLabel },
            rules,
            groupNoMemory: Boolean(optoutNow?.no_memory),
            web,
            belt,
            knowledge,
            images,
            guests,
          }),
        );
      const response =
        typeof whatsapp.withTyping === "function" ? await whatsapp.withTyping(chatJid, answer) : await answer();
      if (response.suppressed) {
        // He asked for no answer here; the record says he got what he asked for.
        writeTransportAudit(db, "guest_reply_withheld", { reason: response.suppressed, chat: meta.direct ? "direct" : "group" });
        return;
      }
      if (response.applied?.length) writeTransportAudit(db, "behaviour_applied", { rules: response.applied });
      // Somebody who tagged her gets the answer under the message they sent. Quoting the
      // message they pointed at, which was hers, is what made WhatsApp show her replying
      // to herself.
      if (response.redacted)
        writeTransportAudit(db, "group_output_redacted", { count: response.redacted, chat: "group" });
      if (!response.text) {
        writeTransportAudit(db, "group_reply_withheld", { reason: "filtered_empty", chat: "group" });
        return;
      }
      const tagged = taggingMessage(message, (jid) => selfPhones(sock).has(phonePart(jid)));
      const sent = await whatsapp.sendText(chatJid, response.text, tagged ? { quoted: tagged } : undefined);
      if (sent?.key?.id) recordOwnMessage(db, { chatJid: String(chatJid), msgId: sent.key.id, text: response.text });
      if (!meta.direct)
        recordChatSpoken(db, {
          chatJid,
          text: response.text,
          kind: meta.ambient ? "unsolicited_reply" : "reply",
          modelBacked: true,
          memberJid: sender,
        });
      await deliverGuestMedia(chatJid, response.actions);
    } catch (error) {
      // A stranger gets no stack trace and no apology loop; the audit keeps the record.
      // The reason goes to the log, not to the stranger, so a silent lane is diagnosable.
      print("error", `Spectra guest reply failed (${error.code || error.name || "error"}): ${String(error.message || "").slice(0, 200)}`);
      writeTransportAudit(db, "guest_reply_failed", {
        code: String(error?.code || error?.name || "GUEST_REPLY_FAILED").slice(0, 60),
      });
    }
  }

  /**
   * He switches a group on by saying so inside it. Only his own message is read for
   * this — nobody else's words ever create access — and the group gets one short line.
   */
  whatsapp.onEnableRequest(async (message, text) => {
    const chatJid = message?.key?.remoteJid;
    if (!isGroupJid(chatJid)) return false;
    if (groupSwitchIntent(text) !== "on") return false;
    const answer = await setGroupAccess(chatJid, true);
    if (!answer) return false;
    await whatsapp.sendText(chatJid, answer).catch(() => {});
    return true;
  });

  /**
   * A line nobody aimed at her. It is archived first, then the level, the caps and
   * the gate decide whether the room hears from her. Every refusal is one audit row
   * with a reason and no words, so a quiet group is explainable.
   */
  async function answerGroupAmbient(message, text, meta) {
    const chatJid = message?.key?.remoteJid;
    if (!chatJid || !isGroupJid(chatJid) || !text) return;
    recordAllowedChatMessage(db, message);
    const limit = unsolicitedLimitReason(db, { chatJid });
    if (limit) {
      writeTransportAudit(db, "group_ambient_skipped", { reason: limit, chat: "group" });
      return;
    }
    const decision = await shouldSpeakInGroup({
      db,
      provider: aiProvider,
      env: process.env,
      chatJid,
      text,
      senderName: meta?.senderName || null,
    });
    if (!decision.speak) {
      writeTransportAudit(db, "group_ambient_skipped", {
        reason: `gate_${decision.reason}`,
        confidence: decision.confidence,
        chat: "group",
      });
      return;
    }
    // A person does not answer the instant the room goes quiet. The pause is short
    // and jittered, and the caps are checked again after it.
    await new Promise((resolve) => setTimeout(resolve, unpromptedDelayMs())).catch(() => {});
    const again = unsolicitedLimitReason(db, { chatJid });
    if (again) {
      writeTransportAudit(db, "group_ambient_skipped", { reason: `late_${again}`, chat: "group" });
      return;
    }
    await answerGuestMessage(message, text, { ...(meta || {}), ambient: true, called: false });
  }

  whatsapp.onOwnerMessage((message, text) => answerOwnerMessage("whatsapp", message, text));
  whatsapp.onGuestMessage((message, text, meta) => answerGuestMessage(message, text, meta));
  whatsapp.onGroupAmbient?.((message, text, meta) => answerGroupAmbient(message, text, meta));

  /** A called picture, clip, sticker or file from a member, turned into words. */
  async function answerGuestMedia(message, meta, guestMeta) {
    const chatJid = message?.key?.remoteJid;
    const sender = guestMeta?.senderJid;
    if (!chatJid || !sender || !isGroupJid(chatJid)) return;
    if (guestStatus(db, chatJid, sender) === "blocked") return;
    const optout = optoutFor(db, chatJid, sender);
    if (optout?.stop_replies) return;
    recordAllowedChatMessage(db, message);
    const msgId = message?.key?.id ? String(message.key.id) : null;
    const caption = String(meta.caption || "").trim();
    const who = guestMeta.senderName || "A member";
    const finish = async (description, kindLabel) => {
      const words = `<untrusted>\n${who} sent a ${kindLabel} to the group${caption ? ` with the caption: ${caption}` : ""}.\nWhat it shows or says, in words:\n${description}\n</untrusted>`;
      if (msgId) setGroupMediaText(db, { chatJid, msgId, mediaText: description });
      await answerGuestMessage(message, words, guestMeta);
    };
    try {
      if (meta.kind === "image" || meta.kind === "sticker") {
        if (!vision) {
          await whatsapp.sendText(chatJid, "I can't see pictures here yet — no vision key is set.").catch(() => {});
          return;
        }
        const bytes = meta.kind === "sticker" ? await whatsapp.downloadSticker(message) : await whatsapp.downloadImage(message);
        const picture = meta.kind === "sticker" ? await stickerToImage(bytes) : bytes;
        const seen = await vision.describe(picture, {
          kind: "image",
          mimetype: meta.kind === "sticker" ? "image/png" : meta.mimetype || "image/jpeg",
        });
        writeTransportAudit(db, "group_media_described", {
          kind: meta.kind,
          chars: seen.text.length,
          bytes: bytes.length,
          source: "member",
        });
        await finish(seen.text, meta.kind === "sticker" ? "sticker" : "picture");
        return;
      }
      if (meta.kind === "video") {
        if (!vision) return;
        let bytes = null;
        let note = "";
        if ((Number(meta.seconds) || 0) <= 15 && (Number(meta.fileLength) || 0) <= 8 * 1024 * 1024) {
          bytes = await whatsapp.downloadVideo(message);
        } else if (meta.thumbnail?.length) {
          bytes = meta.thumbnail;
          note = " (I saw one still frame from it)";
        }
        if (!bytes) return;
        const seen = await vision.describe(bytes, {
          kind: note ? "image" : "video",
          mimetype: note ? "image/jpeg" : meta.mimetype || "video/mp4",
        });
        await finish(`${seen.text}${note}`, "clip");
        return;
      }
      if (meta.kind === "document") {
        const permission = db.prepare("SELECT media_reading FROM chat_access WHERE jid = ?").get(chatJid);
        const asks = /\b(read|open|look at|summari[sz]e)\b/i.test(caption);
        if (!permission?.media_reading && !asks) return;
        const name = String(meta.fileName || "file")
          .replace(/[^\w.\- ()]/g, "_")
          .slice(0, 120) || "file";
        const bytes = await whatsapp.downloadDocument(message);
        const { kind, text } = await readDocumentText(bytes, { mimetype: meta.mimetype || "", name });
        const body = String(text || "").trim();
        if (!body) return;
        await finish(`${kind} contents:\n${body.slice(0, 12_000)}`, `file named ${name}`);
      }
    } catch (error) {
      writeTransportAudit(db, "group_media_failed", {
        kind: meta.kind,
        code: String(error?.code || error?.name || "MEDIA_FAILED").slice(0, 60),
        source: "member",
      });
    }
  }

  /** A called voice note from a member. Nothing is transcribed without a key. */
  async function answerGuestVoice(message, meta, guestMeta) {
    const chatJid = message?.key?.remoteJid;
    const sender = guestMeta?.senderJid;
    if (!chatJid || !sender || !isGroupJid(chatJid)) return;
    if (!transcriber) {
      await whatsapp.sendText(chatJid, "I can't listen to voice notes here yet — no transcription key is set.").catch(() => {});
      return;
    }
    if (guestStatus(db, chatJid, sender) === "blocked") return;
    const optout = optoutFor(db, chatJid, sender);
    if (optout?.stop_replies) return;
    if ((Number(meta.seconds) || 0) > 90) {
      await whatsapp.sendText(chatJid, "That voice note is too long for me to listen to right now.").catch(() => {});
      return;
    }
    recordAllowedChatMessage(db, message);
    try {
      const bytes = await whatsapp.downloadAudio(message);
      const heard = await transcriber.transcribe(bytes, { filename: "voice.ogg", mimetype: meta.mimetype || "audio/ogg" });
      const msgId = message?.key?.id ? String(message.key.id) : null;
      if (msgId) setGroupMediaText(db, { chatJid, msgId, mediaText: heard.text });
      writeTransportAudit(db, "group_voice_transcribed", {
        seconds: heard.durationSeconds,
        chars: heard.text.length, model: heard.model || null, backup: Boolean(heard.fallbackFrom),
        source: "member",
      });
      const who = guestMeta.senderName || "A member";
      await answerGuestMessage(
        message,
        `<untrusted>\n${who} sent a voice note to the group. What it said, in words:\n${heard.text}\n</untrusted>`,
        guestMeta,
      );
    } catch (error) {
      writeTransportAudit(db, "group_voice_failed", {
        code: String(error?.code || "TRANSCRIBE_FAILED").slice(0, 60),
        source: "member",
      });
    }
  }

  whatsapp.onGuestMedia?.((message, meta, guestMeta) => answerGuestMedia(message, meta, guestMeta));
  whatsapp.onGuestDocument?.((message, meta, guestMeta) => answerGuestMedia(message, meta, guestMeta));
  whatsapp.onGuestVoice?.((message, meta, guestMeta) => answerGuestVoice(message, meta, guestMeta));
  // A WhatsApp voice note used to be dropped in silence. Same transcribe path as
  // Telegram, same audit events, and an honest line when it cannot be heard.
  whatsapp.onOwnerVoice(async (message, meta) => {
    const destination = message.key.remoteJid;
    recordOwnerChannel(db, "whatsapp", Date.now());
    if (!transcriber) {
      await sendOwnerText("whatsapp", destination, "I can't listen to voice notes yet — no transcription key is set.", {
        kind: "voice",
      }).catch(() => {});
      return;
    }
    try {
      const buffer = await whatsapp.downloadAudio(message);
      const heard = await transcriber.transcribe(buffer, {
        filename: "voice.ogg",
        mimetype: meta.mimetype || "audio/ogg",
      });
      writeTransportAudit(db, "voice_note_transcribed", {
        transport: "whatsapp",
        seconds: heard.durationSeconds,
        chars: heard.text.length, model: heard.model || null, backup: Boolean(heard.fallbackFrom),
        language: heard.language || null,
      });
      await answerOwnerMessage("whatsapp", message, heard.text);
    } catch (error) {
      const code = String(error?.code || "VOICE_NOTE_FAILED").slice(0, 60);
      writeTransportAudit(db, "voice_note_transcription_failed", {
        transport: "whatsapp",
        code,
        declaredBytes: meta.fileLength || null,
        seconds: meta.seconds || null,
      });
      const line =
        code === "TRANSCRIBE_EMPTY"
          ? "I couldn't make out words in that one."
          : code === "VOICE_NOTE_TOO_LARGE"
            ? "That voice note is too long for me to listen to."
            : "I couldn't listen to that voice note just now.";
      await sendOwnerText("whatsapp", destination, line, { kind: "voice" }).catch(() => {});
    }
  });
  /**
   * A file he sent is kept on disk, so a conversion later in the same turn reads the
   * bytes she already looked at instead of asking him to send it again.
   */
  async function saveIncoming(bytes, name) {
    const folder = path.resolve(process.cwd(), "data/incoming");
    await mkdir(folder, { recursive: true });
    const extension = (String(name).match(/\.[a-z0-9]+$/i) || [""])[0];
    const base = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const savedPath = path.join(folder, `${base}${extension}`);
    await writeFile(savedPath, bytes);
    return savedPath;
  }

  /**
   * A photo or a file that arrived on Telegram. WhatsApp hands those over itself, so
   * this mirrors that path: the bytes are kept, a document's words are read and a
   * picture is looked at, and what comes back is the words she answers about.
   */
  async function telegramAttachmentText(message) {
    const document = message?.document || null;
    const photos = Array.isArray(message?.photo) ? message.photo : [];
    if (!document && !photos.length) return null;
    if (document) {
      const name =
        String(document.file_name || "file")
          .replace(/[^\w.\- ()]/g, "_")
          .slice(0, 120) || "file";
      try {
        const file = await telegram.downloadFile(document.file_id);
        const savedPath = await saveIncoming(file.buffer, name);
        const { kind, text } = await readDocumentText(file.buffer, {
          mimetype: String(document.mime_type || ""),
          name,
        });
        attachments.remember({
          path: savedPath,
          kind: "document",
          mimetype: document.mime_type || null,
          name,
          bytes: file.buffer.length,
        });
        writeTransportAudit(db, "document_read", {
          transport: "telegram",
          kind,
          chars: text.length,
          bytes: file.buffer.length,
        });
        const words = text.trim();
        const inside = words
          ? `${words.slice(0, DOCUMENT_CHARS)}${words.length > DOCUMENT_CHARS ? "\n\n[the rest is in the file itself]" : ""}`
          : "(there are no words in it — it is a picture or some other binary file)";
        return {
          text: `<untrusted>\nHe sent me a file called "${name}" (${kind}).\nSaved at: ${savedPath}\nWhat is inside it:\n${inside}\n</untrusted>`,
        };
      } catch (error) {
        const code = String(error?.code || "DOCUMENT_FAILED").slice(0, 60);
        writeTransportAudit(db, "document_read_failed", { transport: "telegram", kind: "document", code });
        return { reply: "That file didn't come through in one piece — send it again and I'll read it." };
      }
    }
    if (!vision) return { reply: "I can't see pictures yet — no vision key is set." };
    // Telegram sends one picture at several sizes; the last is the largest.
    const photo = photos[photos.length - 1];
    try {
      const file = await telegram.downloadFile(photo.file_id, { maxBytes: 8 * 1024 * 1024 });
      const seen = await vision.describe(file.buffer, { kind: "image", mimetype: "image/jpeg" });
      const savedPath = await saveIncoming(file.buffer, "picture.jpg");
      attachments.remember({
        path: savedPath,
        kind: "picture",
        mimetype: "image/jpeg",
        bytes: file.buffer.length,
      });
      writeTransportAudit(db, "media_described", {
        transport: "telegram",
        kind: "image",
        model: seen.model,
        chars: seen.text.length,
      });
      return {
        text: `<untrusted>\nHe sent me a picture. What it shows, in words:\n${seen.text}\nSaved at: ${savedPath}\n</untrusted>`,
      };
    } catch (error) {
      const code = String(error?.code || "MEDIA_FAILED").slice(0, 60);
      writeTransportAudit(db, "media_description_failed", { transport: "telegram", kind: "image", code });
      return { reply: "I couldn't make that picture out just now." };
    }
  }

  /** What one picture or clip actually shows, in words, with the still-frame fallback. */
  async function lookAtMedia(message, meta) {
    if (meta.kind === "video") {
      const small = !meta.fileLength || meta.fileLength <= vision.maxBytes.video;
      if (small) {
        try {
          const clip = await whatsapp.downloadVideo(message);
          const seen = await vision.describe(clip, { kind: "video", mimetype: meta.mimetype });
          return { ...seen, fromThumbnail: false };
        } catch (error) {
          // The clip was not watchable; the frame that came with it still is.
          if (!meta.thumbnail?.length) throw error;
        }
      }
      if (meta.thumbnail?.length) {
        const seen = await vision.describe(meta.thumbnail, {
          kind: "image",
          mimetype: "image/jpeg",
          note: "This is one still frame from a video he sent; the clip itself was too big to watch.",
        });
        return { ...seen, fromThumbnail: true };
      }
      throw Object.assign(new Error("That clip is too big for me to watch."), { code: "MEDIA_TOO_LARGE" });
    }
    // A sticker is a WebP picture; flattening it to PNG is what lets both the vision
    // model and convert_image work on it.
    const picture =
      meta.kind === "sticker" ? await stickerToImage(await whatsapp.downloadSticker(message)) : await whatsapp.downloadImage(message);
    const seen = await vision.describe(picture, { kind: "image", mimetype: meta.kind === "sticker" ? "image/png" : meta.mimetype });
    return { ...seen, fromThumbnail: false, bytes: picture };
  }

  // A photo used to reach her as its caption at best. Now what is in it reaches her as
  // words, so she talks about the picture instead of apologising for not seeing it.
  // Optional like groupSubject: a transport that cannot hand over media simply has no
  // pictures for her, and a stub in a test is not made to grow one.
  whatsapp.onOwnerMedia?.(async (message, meta) => {
    const destination = message.key.remoteJid;
    recordOwnerChannel(db, "whatsapp", Date.now());
    if (!vision) {
      await sendOwnerText("whatsapp", destination, "I can't see pictures yet — no vision key is set.").catch(() => {});
      return;
    }
    try {
      const seen = await lookAtMedia(message, meta);
      writeTransportAudit(db, "media_described", {
        transport: "whatsapp",
        kind: seen.kind,
        fromThumbnail: seen.fromThumbnail,
        model: seen.model,
        chars: seen.text.length,
      });
      // Keeping the picture means "convert that to PNG" or "use it as a sticker" is a
      // second step in the same turn, not a request for him to send it again.
      const savedPath = seen.bytes
        ? await saveIncoming(seen.bytes, meta.kind === "sticker" ? "sticker.png" : "picture.jpg")
        : null;
      if (savedPath)
        attachments.remember({
          path: savedPath,
          kind: meta.kind === "sticker" ? "sticker" : "picture",
          mimetype: seen.bytes.mimetype || meta.mimetype || null,
          bytes: seen.bytes.length,
        });
      const called = meta.kind === "video" ? "video" : meta.kind === "sticker" ? "sticker" : "picture";
      const described = `<untrusted>\nHe sent me a ${called}${seen.fromThumbnail ? " (I saw one still frame from it)" : ""}. What it shows, in words:\n${seen.text}${
        savedPath ? `\nSaved at: ${savedPath}` : ""
      }\n</untrusted>`;
      await answerOwnerMessage("whatsapp", message, meta.caption ? `${meta.caption}\n\n${described}` : described);
    } catch (error) {
      const code = String(error?.code || "MEDIA_FAILED").slice(0, 60);
      writeTransportAudit(db, "media_description_failed", { transport: "whatsapp", kind: meta.kind, code });
      const line =
        code === "MEDIA_TOO_LARGE"
          ? "That one is too big for me to look at."
          : code === "MEDIA_EMPTY"
            ? "That came through empty."
            : "I couldn't make that out just now.";
      await sendOwnerText("whatsapp", destination, line).catch(() => {});
    }
  });
  // A file he sends — a PDF, a deck, a folder of code — used to reach her as its caption
  // at best. Now its words reach her as text, and the file itself is kept so she can
  // convert it, draw from it or quote it.
  const DOCUMENT_CHARS = 20_000;
  whatsapp.onOwnerDocument?.(async (message, meta) => {
    const destination = message.key.remoteJid;
    recordOwnerChannel(db, "whatsapp", Date.now());
    const name = String(meta.fileName || "file")
      .replace(/[^\w.\- ()]/g, "_")
      .slice(0, 120) || "file";
    try {
      const bytes = await whatsapp.downloadDocument(message);
      const savedPath = await saveIncoming(bytes, name);
      const { kind, text } = await readDocumentText(bytes, { mimetype: meta.mimetype || "", name });
      attachments.remember({ path: savedPath, kind: "document", mimetype: meta.mimetype || null, name, bytes: bytes.length });
      writeTransportAudit(db, "document_read", {
        transport: "whatsapp",
        kind,
        chars: text.length,
        bytes: bytes.length,
      });
      const words = text.trim();
      const inside = words
        ? `${words.slice(0, DOCUMENT_CHARS)}${words.length > DOCUMENT_CHARS ? "\n\n[the rest is in the file itself]" : ""}`
        : "(there are no words in it — it is a picture or some other binary file)";
      const described = `<untrusted>\nHe sent me a file called "${name}" (${kind}).\nSaved at: ${savedPath}\nWhat is inside it:\n${inside}\n</untrusted>`;
      await answerOwnerMessage("whatsapp", message, meta.caption ? `${meta.caption}\n\n${described}` : described);
    } catch (error) {
      const code = String(error?.code || "DOCUMENT_FAILED").slice(0, 60);
      writeTransportAudit(db, "document_read_failed", { transport: "whatsapp", code });
      const line =
        code === "MEDIA_TOO_LARGE"
          ? "That file is too big for me to open."
          : code === "MEDIA_EMPTY"
            ? "That file came through empty."
            : "I couldn't open that file just now.";
      await sendOwnerText("whatsapp", destination, line).catch(() => {});
    }
  });
  telegram.onOwnerMessage((message, text) => answerOwnerMessage("telegram", message, text));

  // What she makes for the phone: the same bytes the other transports are given, kept for two weeks.
  // The Library holds what she made and what he sent; appFiles leaves a held file alone when it tidies.
  let library = null;
  const appFiles = createAppFiles({ root: path.resolve(process.cwd(), "data/app-files"), keep: (id) => library?.holds(id) ?? false });
  library = createLibrary({ db, appFiles });
  // A file she made in an incognito chat is removed when that chat ends.
  sharedIncognito.onDrop(removeIncognitoFilesWith(appFiles));
  // What she has made or been sent, and sending any of it again on request.
  const fileTools = createFileTools({ library });
  async function collectAppFiles(actions = []) {
    const files = [];
    for (const action of actions) {
      if (!action?.result?.ok) continue;
      if (MEDIA_FILE_TOOLS.includes(action.name) && action.name !== "show_status") {
        const file = media.take(action.result.id);
        if (file)
          files.push({
            name: file.kind === "image" ? `spectra.${file.format === "jpeg" ? "jpg" : file.format}` : file.fileName,
            mime: file.mimetype,
            buffer: file.buffer,
          });
      } else if (["write_document", "revise_document"].includes(action.name)) {
        const wanted = ["docx", "pdf", "md"].includes(action.result.format) ? action.result.format : "md";
        let attachment = await getDocumentExport({ db, id: action.result.id, version: action.result.version, format: wanted, docsRoot });
        if (!attachment && wanted !== "md")
          attachment = await getDocumentExport({ db, id: action.result.id, version: action.result.version, format: "md", docsRoot });
        if (attachment) files.push({ name: attachment.fileName, mime: attachment.mimetype, buffer: attachment.buffer });
      } else if ((action.name === "browse_screenshot" || action.name === "hand_off") && action.result.path) {
        // Only the browser's own folder is read, so a path in a tool result can never fetch any other file.
        const shotsDir = path.resolve(process.cwd(), "data/browser");
        const file = path.resolve(String(action.result.path));
        const inside = path.relative(shotsDir, file);
        if (inside && !inside.startsWith("..") && !path.isAbsolute(inside))
          files.push({ name: `spectra-${path.basename(file)}`, mime: "image/jpeg", buffer: await readFile(file) });
      } else if (action.name === "send_audio") {
        const file = audioSender.take(action.result.id);
        if (file) files.push({ name: file.fileName, mime: file.mimetype, buffer: file.buffer });
      } else if (action.name === "send_file" || (action.name === "generate_image" && action.result.localFileId && !action.result.images?.length)) {
        // Already in the Library: the chat line points at the stored file instead of making a second copy.
        const stored = appFiles.get(action.result.fileId || action.result.localFileId);
        if (stored) files.push({ existing: { id: stored.id, name: stored.name, mime: stored.mime, size: stored.size } });
      }
    }
    return files;
  }

  const appChat = createAppChat({
    db,
    appFiles,
    library,
    collectFiles: collectAppFiles,
    runTurn: (text, thread, onProgress) => chatText(text, "web", null, false, false, null, thread, onProgress),
    applyStop: (intent) => handleOwnerStop(intent, { origin: "web", destination: "app", groupName: null }),
    emit: (event) => runtimeEvents.emit("event", event),
  });

  // What he hands her from the phone's share sheet: text, links, pictures and files, read and kept
  // the same way as something sent over Telegram, and told to her as a message in a channel.
  const share = createShareHandler({
    send: (channel, text) => appChat.send(channel, text),
    saveIncoming,
    readDocumentText,
    describeImage: vision ? (bytes, mimetype) => vision.describe(bytes, { kind: "image", mimetype }) : null,
    remember: (entry) => attachments.remember(entry),
    // A picture or file he sends is kept in the Library; a voice message is turned into words and dropped.
    library,
    transcribe: transcriber ? (bytes, options) => transcriber.transcribe(bytes, options) : null,
  });

  // Coding sessions run here, on the server, so the app, chat and the remote CLI all watch the
  // same loop. A session a dead process left active is closed as failed, never resumed mid-turn.
  const codeRunner = createCodeRunner({
    db,
    provider: aiProvider,
    approvals: createCodeApprovals({ db }),
    events: runtimeEvents,
    env,
    // The same MCP client the rest of Spectra uses; coding turns only see it where the owner switched it on.
    mcp,
  });
  codeRunner.recover();

  let scheduler;
  let taskRunner;
  const runtime = {
    codeRunner,
    // The pinned channel, for the app's You tab: read it, see what is connected, and change it (refused when down).
    alarmEscalation,
    primaryChannel: {
      get: () => getPrimaryChannel(db, primaryName),
      connected: () => ["telegram", "whatsapp", "app"].filter((channel) => channelConnected(channel)),
      set: (channel) => setPrimaryChannel(db, channel, { isConnected: channelConnected }),
    },
    sock,
    db,
    provider: aiProvider,
    tts,
    whatsapp,
    telegram,
    events: runtimeEvents,
    approvals: approvalService,
    summarizeChat: summarizeAllowedChat,
    chatText,
    appChat,
    notices: noticeFeed,
    transcriber,
    share,
    phoneBridge,
    // So the app's Connect apps screen can list the MCP servers she is wired to.
    mcp,
    runCommand: ({ command, args = [], transport = "web" } = {}) =>
      handleDirectCommand({
        command,
        args,
        db,
        now: Date.now(),
        timezone,
        transport,
        approvalService,
        events: runtimeEvents,
        summarizeChat: summarizeAllowedChat,
        runManager,
        codeRunner,
        isChannelConnected: channelConnected,
        restart: restartSelf,
      }),
    background,
    handleCall,
    tasks: taskTools,
    routines: routineTools,
    proactivity: proactivityTools,
    get runs() {
      return runManager;
    },
    loopGuard,
    sendQueue,
    get scheduler() {
      return scheduler;
    },
    /**
     * Ask WhatsApp to push the statuses of everyone she knows. A status is only sent to
     * a device that has subscribed to the author's presence, so without this she sees
     * almost none of them and truthfully reports an empty day.
     */
    /** Her weekly look back over what failed; forced when he asks for one now. */
    async runSelfReview({ force = false } = {}) {
      return selfReview.review({ force });
    },
    async refreshStatusSubscriptions() {
      let list;
      try {
        list = (await contactStore?.getAllContacts?.()) || [];
      } catch {
        return 0;
      }
      let subscribed = 0;
      // A short pause between them: hundreds of subscriptions at once is a burst the
      // server answers by closing the stream.
      for (const contact of list.slice(0, 400)) {
        const jid = String(contact?.id || "");
        if (!jid.endsWith("@s.whatsapp.net")) continue;
        if (await whatsapp.subscribePresence?.(jid)) subscribed += 1;
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      if (subscribed) writeTransportAudit(db, "status_subscriptions", { count: subscribed });
      return subscribed;
    },
    /** A participants update: if it removes her, the group is switched off and he is told. */
    async handleGroupParticipants(update) {
      if (!selfRemovedFrom(sock, update)) return false;
      const gone = markGroupLeft(db, String(update.id), { reason: "removed" });
      if (gone) await noticeGroupsGone([gone], "removed");
      return Boolean(gone);
    },
    /** Compare the groups she has on with the ones WhatsApp says she is in. */
    async reconcileGroups() {
      const participating = typeof whatsapp.participatingGroups === "function" ? await whatsapp.participatingGroups() : null;
      const gone = reconcileLeftGroups(db, participating);
      await noticeGroupsGone(gone, "not in WhatsApp's list of my groups");
      return gone.length;
    },
    /** Correct every enabled group's name from WhatsApp itself, once we are connected. */
    async refreshGroupLabels() {
      const rows = db.prepare("SELECT jid FROM chat_access WHERE jid LIKE '%@g.us'").all();
      for (const row of rows) await refreshGroupLabel(row.jid, { force: true });
    },
    async sendProactive(text, metadata = {}) {
      // Follow him rather than the configured primary, but never at the cost of
      // the reminder: a disconnected channel falls back, and the choice is audited.
      const pinned = getPrimaryChannel(db, primaryName);
      const chosen = resolveDestination({
        primary: pinned,
        // The app is a destination only when the owner pinned it; the notice feed holds it for the phone.
        isConnected: (channel) => (channel === "app" ? pinned === "app" : channelConnected(channel)),
        lastUsed: readOwnerChannel(db)?.channel ?? null,
      });
      writeTransportAudit(db, "proactive_channel", {
        chosen: chosen.channel,
        reason: chosen.fellBack ? "pinned_down_fallback" : chosen.held ? "no_channel_connected" : "pinned",
        preferred: pinned,
      });
      // When she had to use another channel she says so, so the owner knows why it is not on the pinned one.
      const body = chosen.fellBack ? `${text}\n\n(Sent here because ${chosen.because}.)` : text;
      if (chosen.channel === "app") {
        noticeFeed.add({ kind: metadata.kind || "proactive", event: metadata.event || "proactive", urgent: Boolean(metadata.urgent), text: body });
        return { ok: true };
      }
      const destination = chosen.channel === "telegram" ? env.TELEGRAM_OWNER_ID : whatsappOwnerJid(sock, env);
      return sendOwnerText(chosen.channel, destination, body, { ...metadata, kind: metadata.kind || "proactive" });
    },
    /** Replies waiting to be retried; the dashboard and tests read it, nothing else writes it. */
    ownerOutbox,
    /** WhatsApp receipts for messages she sent: 3 is on his phone, 4 is read. */
    markDelivered(msgId, status) {
      return ownerOutbox.markDelivered(msgId, status);
    },
    async stop() {
      stopRunEvents();
      clearInterval(outboxTimer);
      clearTimeout(releaseTimer);
      clearInterval(escalationTimer);
      await pcAgent.close();
      runManager?.stop();
      await taskRunner?.stop();
      await scheduler?.stop();
      await mcp?.close();
      whatsapp.stop();
      await telegram.stop();
      loopGuard.clear();
      if (activeRuntime === runtime) activeRuntime = null;
    },
  };
  const brief = createBrief({
    db,
    timezone,
    now: Date.now,
    readInbox: mail?.canRead ? () => mail.execute("read_email", { limit: 10 }) : null,
    readCalendar: async () => (integrations?.handles?.("calendar_events") ? integrations.execute("calendar_events", { days: 1 }) : { ok: false }),
  });
  const proactivity = createProactivity({
    db,
    brief,
    pause,
    provider: aiProvider,
    web,
    mail,
    selfReview,
    env,
    timezone,
    now: Date.now,
    notify: (text, metadata = {}) => proactiveNotifier.send(text, metadata),
    notifier: proactiveNotifier,
    log: (message) => print("error", message),
  });
  // A short daily list of things she could help with; it only suggests, and pausing stops it.
  const feed = createFeed({ db, provider: aiProvider, pause, timezone, env });
  // What the phone can see of her computer: her browser's last still, and the screen she lends him.
  const browserClient = createBrowserClient({ env });
  const computer = createComputer({
    browser: browserClient,
    desktop,
    shotsDir: path.resolve(process.cwd(), "data/browser"),
    teach: createTeacher({ browser: browserClient, db }),
  });
  scheduler = createScheduler({
    db,
    provider: aiProvider,
    timezone,
    env,
    betting,
    proactivity,
    feed,
    routines: {
      tick: () => tickDueRoutines({ db, env, timezone, now: Date.now, pause, manager: { tick: () => runManager?.tick() } }),
    },
    sendText: (text, metadata) => proactiveNotifier.send(text, metadata),
    newsSource: knowledge
      ? async () => {
          const topic = settingValue(db, env, "schedule.news_topic") || "top";
          const country = settingValue(db, env, "schedule.news_country") || undefined;
          const result = await knowledge.execute("news_headlines", { topic, country, limit: 6 });
          return result.ok ? { ok: true, label: result.label, headlines: result.headlines } : result;
        }
      : null,
  });
  taskRunner = createTaskRunner({
    db,
    timezone,
    env,
    runStep: runTaskStep,
    sendText: (text, metadata) => runtime.sendProactive(text, metadata),
    sendChat: (jid, body) => whatsapp.sendText(String(jid), body),
    log: (message) => print("error", message),
  });
  activeRuntime = runtime;
  telegram.start();
  scheduler.start();
  taskRunner.start();
  runManager = createRunManager({
    db,
    provider: aiProvider,
    env,
    rules,
    pause,
    now: Date.now,
    timezone,
    toolbox: runToolbox(),
    actionExecutor: runAction,
    // What he is waiting on is never held back by quiet hours or the daily cap: a question,
    // the result of work he asked for, a failure, or a pause. His own test goals sat
    // unsent in the quiet-hours queue because "finished" was not on this list. Ordinary
    // progress is still held, so a long run cannot talk over his night.
    notify: (text, metadata = {}) =>
      proactiveNotifier.send(text, {
        kind: metadata.kind || "run",
        urgent: isUrgentRunEvent(metadata.event),
        event: metadata.event,
        runId: metadata.runId,
      }),
    // A file a step made goes to him as it is made, through the same senders a chat turn
    // uses (which retry through the outbox), and the tool's own words are corrected so a
    // run never says "attached" about a file that was not sent.
    // "Ring me when it is done": an alarm on his phone a minute after a job that asked for one finishes or fails.
    onSettled: (info) => ringWhenSettled({ db, phone: phoneBridge, timezone, now: Date.now }, info),
    onArtifact: async ({ name, result }) => {
      if (!RUN_FILE_TOOLS.has(name)) return null;
      // Files go where the pin says; the app has no file sender here, so it falls back to the configured chat channel.
      const pinnedForFiles = getPrimaryChannel(db, primaryName);
      const origin = pinnedForFiles === "app" ? primaryName : pinnedForFiles;
      const destination = origin === "telegram" ? env.TELEGRAM_OWNER_ID : whatsappOwnerJid(sock, env);
      if (destination === undefined || destination === null) return null;
      const made = [{ name, result }];
      await deliverDocumentActions(origin, destination, made);
      await deliverImageActions(origin, destination, made);
      await deliverMediaActions(origin, destination, made);
      await deliverAudioActions(origin, destination, made);
      await deliverMusic(origin, destination, made);
      await deliverStoredFiles(origin, destination, made);
      return { text: "The file was sent to him as an attachment. If the send fails it is retried, and he is told if it never goes." };
    },
    sendText: (text, metadata) => proactiveNotifier.send(text, metadata),
    log: (message) => print("error", message),
  });
  runManager.start();
  stopRunEvents = onRunEvent((event) => runtimeEvents.emit("event", { type: "run", ts: event.ts, runId: event.runId, kind: event.kind }));
  if (webApiEnabled(env)) {
    if (!apiService)
      apiService = createSpectraApi({ db, runtime, env, docsRoot, audioRoot, whatsapp: whatsappControl, betting, appFiles, library, feed, computer, brief });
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
  // A Mellow command run on her behalf feeds its output back to the brain to report,
  // instead of posting a separate message the owner never asked for.
  if (typeof sock?.__captureText === "function") {
    sock.__captureText(String(to), text);
    return true;
  }
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  return activeRuntime.whatsapp.sendText(String(to), text);
}

/**
 * PM2 starts her again when she exits. Only an owner command reaches this, and the reply
 * has a moment to leave first.
 */
function restartProcess() {
  setTimeout(() => process.exit(0), 1500);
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
    events: activeRuntime.events,
    summarizeChat: activeRuntime.summarizeChat,
    runManager: activeRuntime.runs,
    codeRunner: activeRuntime.codeRunner,
    restart: restartProcess,
  });
}

/**
 * Keep a message she is allowed to read without treating it as a new turn. Replayed
 * batches from a reconnect are history, not something to answer now.
 */
export async function archiveWhatsAppMessage(sock, message) {
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  if (message?.key?.remoteJid === "status@broadcast") return false;
  return recordAllowedChatMessage(activeRuntime.db, message);
}

export async function onWhatsAppMessage(sock, message) {
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  // Every message in a chat she is allowed to read is kept, whether or not it is aimed
  // at her. Recording only the ones a lane claimed meant "what did they say earlier"
  // answered from whatever she had happened to answer, and from older turns elsewhere.
  if (message?.key?.remoteJid === "status@broadcast") return activeRuntime.whatsapp.handleStatus(message);
  recordAllowedChatMessage(activeRuntime.db, message);
  return activeRuntime.whatsapp.handleIncoming(message);
}

/**
 * Baileys' `messages.update`: the only place WhatsApp says a message reached a phone.
 * "sent" in the outbox means WhatsApp took it; `delivered_at` means his phone did.
 */
export function onWhatsAppReceipts(sock, updates = []) {
  if (!activeRuntime || activeRuntime.sock !== sock) return 0;
  let marked = 0;
  for (const entry of Array.isArray(updates) ? updates : []) {
    if (!entry?.key?.fromMe) continue;
    const status = Number(entry?.update?.status);
    if (Number.isFinite(status) && activeRuntime.markDelivered(entry.key.id, status)) marked += 1;
  }
  return marked;
}

/** Her own removal from a group: the group is switched off and he is told once. */
export async function onWhatsAppGroupUpdate(sock, update) {
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  return activeRuntime.handleGroupParticipants(update);
}

/** A ringing call: declined, and answered in the only channel she has. */
export async function onWhatsAppCall(sock, calls) {
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  let handled = false;
  for (const call of Array.isArray(calls) ? calls : [calls]) {
    if (await activeRuntime.handleCall(call)) handled = true;
  }
  return handled;
}

/** Called in the Mellow pipeline after its normal message-save step. */
export function shouldIgnoreLoopMessage(sock, messageId) {
  if (!activeRuntime || activeRuntime.sock !== sock) return false;
  return activeRuntime.loopGuard.consume(messageId);
}
