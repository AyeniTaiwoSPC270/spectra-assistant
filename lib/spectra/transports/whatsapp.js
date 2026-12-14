import { downloadMediaMessage } from "@whiskeysockets/baileys";
import pino from "pino";
import {
  addressedToHer,
  namedOrMentioned,
  asksAboutTaggedMessage,
  isGroupJid,
  isOwnerSelfChat,
  isOwnerSender,
} from "../ownerIdentity.js";
import { senderJidOf } from "../guestAccess.js";
import normaliseJidToPN from "../../normaliseJidToPN.js";

export { isOwnerSelfChat };

const MAX_VOICE_BYTES = 24 * 1024 * 1024;
// What she will look at. A video above this is not downloaded whole; the still
// frame WhatsApp already sent with it is used instead.
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;
// WhatsApp expires the typing state after roughly ten seconds of silence.
const TYPING_PULSE_MS = 5000;
// How long she stays marked online after the last message she handled. Long
// enough to read as somebody who was there, short enough that she is not
// permanently online — that is what ALWAYS_ONLINE is for.
const PRESENCE_IDLE_MS = 90_000;
// A text status is white words on a colour the sender chooses. WhatsApp has no
// default for a post sent from a linked device, so the colour has to be given.
const STATUS_BACKGROUND = "#111b21";
const STATUS_FONT = 2;

function bytesFromMedia(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  // Some decoders hand the thumbnail over as base64 rather than raw bytes.
  if (typeof value === "string") return Buffer.from(value, "base64");
  return null;
}

function textFromMessage(message) {
  return (message?.conversation || message?.extendedTextMessage?.text || "").trim();
}

/**
 * WhatsApp may name the sender of a group message only by LID. The owner allowlist is
 * phone numbers, so the number is resolved once here and put beside the LID, where the
 * identity checks already look — a LID alone made him a stranger in his own group.
 */
async function withOwnerPhoneForm(sock, message, inGroup) {
  const key = message?.key;
  if (!key || key.fromMe === true) return message;
  try {
    if (inGroup) {
      if (!String(key.participant || "").endsWith("@lid")) return message;
      if (key.participantAlt || key.participantPn) return message;
      const phone = await normaliseJidToPN(sock, key.participant);
      return phone ? { ...message, key: { ...key, participantAlt: `${phone}@s.whatsapp.net` } } : message;
    }
    if (!String(key.remoteJid || "").endsWith("@lid") || key.remoteJidAlt) return message;
    const phone = await normaliseJidToPN(sock, key.remoteJid);
    return phone ? { ...message, key: { ...key, remoteJidAlt: `${phone}@s.whatsapp.net` } } : message;
  } catch {
    return message;
  }
}

/**
 * WhatsApp does not hand every message over bare. A file sent from a phone with a
 * caption arrives as `documentWithCaptionMessage.message.documentMessage`, a
 * disappearing one inside `ephemeralMessage`, and so on — and the fields below used
 * to be read from the outer shell, so those messages looked empty and were dropped.
 */
function bodyOf(message) {
  let body = message?.message;
  for (let depth = 0; depth < 4 && body; depth += 1) {
    const inner =
      body.ephemeralMessage?.message ||
      body.viewOnceMessage?.message ||
      body.viewOnceMessageV2?.message ||
      body.documentWithCaptionMessage?.message ||
      body.editedMessage?.message;
    if (!inner) break;
    body = inner;
  }
  return body;
}

export function createWhatsAppTransport({
  sock,
  sendQueue,
  loopGuard,
  downloadMedia = null,
  env = process.env,
  // Only shortened by tests; the runtime uses the constant above.
  presenceIdleMs = PRESENCE_IDLE_MS,
  // Groups are opt-in per chat: index supplies this from `chat_access`.
  isGroupAllowed = async () => false,
  // His own words that must be read even without naming her, because they are about
  // this group itself — switching it off is no use if it needs a tag to be heard.
  isAboutThisChat = () => false,
  // Who may see a status she posts. WhatsApp delivers a status to `statusJidList`
  // and to nobody without it, which is why her posts used to look sent and be unseen.
  statusRecipients = null,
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
  // A member who names her with a picture, a file or a voice note. These are only
  // opened for the guest lane in an enabled group, never for a private stranger.
  const guestMediaHandlers = new Set();
  const guestDocumentHandlers = new Set();
  const guestVoiceHandlers = new Set();
  // Every ordinary line in an enabled group, addressed or not. This is what lets
  // the participation gate see a room conversation without opening a reply lane.
  const ambientGroupHandlers = new Set();
  const ownerMediaHandlers = new Set();
  // A file he sends — a PDF, a spreadsheet, a zip of code. Pictures and clips go to the
  // media lane; a document is read, so it has its own handler.
  const ownerDocumentHandlers = new Set();
  // People's status updates. WhatsApp expires them after a day, so the only way
  // to keep one is to take it as it arrives.
  const statusHandlers = new Set();
  // Groups she has not been switched on in. His one request there is the only thing
  // that gets through, so he can hand her a group from inside it instead of hunting
  // for its id.
  const enableRequestHandlers = new Set();
  let presenceTimer = null;

  /** A feature switch is stored as the string "true"; anything else is off. */
  function featureEnabled(name) {
    return env[name] === "true";
  }

  /**
   * Presence is account-wide in WhatsApp, not per-chat: marking available shows
   * her online to everybody who has the number. So it is only sent while she is
   * actually attending to a message, and withdrawn again after a quiet spell.
   */
  async function markActive() {
    if (!connected || env.ALWAYS_ONLINE === "true") return false;
    if (!featureEnabled("ACTIVE_PRESENCE") || typeof sock.sendPresenceUpdate !== "function") return false;
    if (presenceTimer) clearTimeout(presenceTimer);
    presenceTimer = setTimeout(() => {
      presenceTimer = null;
      if (!connected) return;
      void Promise.resolve(sock.sendPresenceUpdate("unavailable")).catch(() => {});
    }, presenceIdleMs);
    presenceTimer.unref?.();
    try {
      await sock.sendPresenceUpdate("available");
      return true;
    } catch {
      return false;
    }
  }

  /**
   * A read receipt, which is what turns the sender's ticks blue. Only for messages
   * that came from somebody else: receipts for her own outgoing messages are not
   * honoured by WhatsApp, so a self-chat message will not tick no matter what.
   * Turning the account's read-receipt privacy off also suppresses these.
   */
  async function markSeen(message) {
    const key = message?.key;
    if (!featureEnabled("READ_RECEIPTS")) return false;
    if (!key?.id || key.fromMe === true || key.remoteJid === "status@broadcast") return false;
    if (typeof sock.readMessages !== "function") return false;
    try {
      await sock.readMessages([key]);
      return true;
    } catch {
      return false;
    }
  }

  /** Voice notes arrive as audioMessage with no text; the bytes have to be fetched. */
  async function downloadAudio(message) {
    const audio = bodyOf(message)?.audioMessage;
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

  /** The sticker he sent, as bytes — a WebP picture with an alpha channel. */
  async function downloadSticker(message) {
    return downloadMediaOf(message, "stickerMessage", "STICKER");
  }

  /** A file he sent, as bytes. Same ceiling as a picture. */
  async function downloadDocument(message) {
    return downloadMediaOf(message, "documentMessage", "DOCUMENT");
  }

  /** A picture he sent, as bytes. */
  async function downloadImage(message) {
    return downloadMediaOf(message, "imageMessage", "IMAGE");
  }

  /** A clip he sent, as bytes. Only ever asked for when it is small enough. */
  async function downloadVideo(message) {
    return downloadMediaOf(message, "videoMessage", "VIDEO");
  }

  /** The content he tagged inside a reply, whatever kind of message carried the reply. */
  function quotedOf(message) {
    const body = bodyOf(message) || {};
    return (
      body.extendedTextMessage?.contextInfo?.quotedMessage ||
      body.imageMessage?.contextInfo?.quotedMessage ||
      body.videoMessage?.contextInfo?.quotedMessage ||
      body.documentMessage?.contextInfo?.quotedMessage ||
      body.audioMessage?.contextInfo?.quotedMessage ||
      null
    );
  }

  /**
   * The picture he tagged. WhatsApp sends its key and url along with the reply, so the
   * bytes are downloadable from the quote itself — which is what makes "use this one"
   * work without asking him to send it again.
   */
  async function downloadQuotedImage(message) {
    const quoted = quotedOf(message);
    if (!quoted?.imageMessage)
      throw Object.assign(new Error("There is no tagged picture in that message."), { code: "MEDIA_EMPTY" });
    if (!quoted.imageMessage.mediaKey)
      throw Object.assign(new Error("That tagged picture cannot be fetched any more."), { code: "MEDIA_GONE" });
    return downloadMediaOf({ key: message?.key, message: quoted }, "imageMessage", "IMAGE");
  }

  /** A file he tagged, for the same reason a tagged picture is downloadable. */
  async function downloadQuotedDocument(message) {
    const quoted = quotedOf(message);
    if (!quoted?.documentMessage)
      throw Object.assign(new Error("There is no tagged file in that message."), { code: "MEDIA_EMPTY" });
    if (!quoted.documentMessage.mediaKey)
      throw Object.assign(new Error("That tagged file cannot be fetched any more."), { code: "MEDIA_GONE" });
    return downloadMediaOf({ key: message?.key, message: quoted }, "documentMessage", "DOCUMENT");
  }

  /** The voice note he tagged. Its words are what he is asking about. */
  async function downloadQuotedAudio(message) {
    const quoted = quotedOf(message);
    if (!quoted?.audioMessage)
      throw Object.assign(new Error("There is no tagged voice note in that message."), { code: "VOICE_NOTE_EMPTY" });
    if (!quoted.audioMessage.mediaKey)
      throw Object.assign(new Error("That tagged voice note cannot be fetched any more."), { code: "MEDIA_GONE" });
    const declared = Number(quoted.audioMessage.fileLength) || 0;
    if (declared > MAX_VOICE_BYTES)
      throw Object.assign(new Error("That voice note is too long to listen to."), { code: "VOICE_NOTE_TOO_LARGE" });
    return downloadAudio({ key: message?.key, message: quoted });
  }

  async function downloadMediaOf(message, field, label) {
    const media = bodyOf(message)?.[field];
    if (!media) throw Object.assign(new Error(`That message has no ${label.toLowerCase()}.`), { code: `MEDIA_EMPTY` });
    const declared = Number(media.fileLength) || 0;
    if (declared > MAX_MEDIA_BYTES)
      throw Object.assign(new Error("That is too big for me to look at."), { code: "MEDIA_TOO_LARGE" });
    const fetchBytes =
      downloadMedia ||
      ((msg) =>
        downloadMediaMessage(msg, "buffer", {}, { logger: pino({ level: "fatal" }), reuploadRequest: sock.updateMediaMessage }));
    const bytes = await fetchBytes(message);
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes?.buffer || bytes || []);
    if (!buffer.length) throw Object.assign(new Error("That came through empty."), { code: "MEDIA_EMPTY" });
    if (buffer.length > MAX_MEDIA_BYTES)
      throw Object.assign(new Error("That is too big for me to look at."), { code: "MEDIA_TOO_LARGE" });
    return buffer;
  }

  /** A status from somebody: a picture, a clip, a voice note or words. */
  async function handleStatus(message) {
    if (message?.key?.remoteJid !== "status@broadcast") return false;
    if (message.key.fromMe === true) return false;
    const statusBody = bodyOf(message);
    if (!statusBody || statusBody.protocolMessage) return false;
    if (!statusHandlers.size) return false;
    const meta = {
      authorJid: message.key.participant || message.participant || null,
      authorName: typeof message.pushName === "string" ? message.pushName.slice(0, 200) : null,
    };
    // The handler reads `message.message`, so it gets the unwrapped body.
    const unwrapped = statusBody === message.message ? message : { ...message, message: statusBody };
    for (const handler of statusHandlers) await handler(unwrapped, meta);
    return true;
  }

  async function handleIncoming(message) {
    const body = bodyOf(message);
    if (!body || body.protocolMessage || message.key?.remoteJid === "status@broadcast") return false;
    if (loopGuard?.consume(message.key?.id)) return false;
    const text = textFromMessage(body);
    // Everything below reads the bare body, whichever wrapper carried it.
    if (body !== message.message) message = { ...message, message: body };
    const inGroup = isGroupJid(message.key?.remoteJid);
    message = await withOwnerPhoneForm(sock, message, inGroup);
    // Who is speaking decides the lane. In a group the owner is the participant, or
    // his own phone typing from her account; anybody else is a guest, and a guest
    // still has to be in an enabled group and name her.
    let lane = null;
    let called = false;
    let ambientOnly = false;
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
        // A question about the message he tagged is for her, even when he never says
        // her name and the message he replied to was somebody else's.
        if (!addressedToHer(sock, message, text) && !isAboutThisChat(text) && !asksAboutTaggedMessage(message, text))
          return false;
        lane = "owner";
      } else {
        const invited = addressedToHer(sock, message, text);
        if (!invited && !ambientGroupHandlers.size) return false;
        lane = "guest";
        ambientOnly = !invited;
      }
      // A tag or her name is an invitation; a reply to her last line is not, once she has
      // already been answering in there. The difference is kept for the guest lane.
      called = !ambientOnly && namedOrMentioned(sock, message, text);
    } else if (isOwnerSelfChat(sock, message) || isOwnerSender(sock, message, env)) {
      lane = "owner";
    } else if (message.key?.fromMe !== true) {
      // A private stranger. Policy is the caller's: she does not answer them by default.
      lane = "guest";
    }
    if (!lane) return false;
    // She is at the phone for this one: online while she deals with it, and a read
    // receipt for the message she is about to answer. A private stranger is the
    // exception for receipts — she does not answer them until he allows it, and a
    // blue tick would tell a stranger she looked. Both are best-effort and gated
    // behind their own setting.
    if (!ambientOnly) await markActive();
    if (!ambientOnly && !(lane === "guest" && !inGroup)) await markSeen(message);
    const meta = {
      lane,
      direct: !inGroup,
      senderJid: lane === "guest" ? senderJidOf(message) : null,
      senderName: typeof message.pushName === "string" ? message.pushName.slice(0, 200) : null,
      groupJid: inGroup ? message.key.remoteJid : null,
      called,
      addressed: !ambientOnly,
    };
    const picture = body.imageMessage;
    const clip = body.videoMessage;
    // A sticker is a picture with no caption, and used to reach her as nothing at all.
    const sticker = body.stickerMessage;
    const document = body.documentMessage;
    const audio = body.audioMessage;
    // Ambient conversation is text-only by default. A line nobody aimed at her is
    // handed to the participation gate, which may still choose silence.
    if (ambientOnly) {
      for (const handler of ambientGroupHandlers) await handler(message, text, meta);
      return true;
    }
    // A picture or a clip from him is not text, and used to reach her as its caption
    // at best. His own media goes to whatever is looking at it; a stranger's does not.
    if (lane === "owner" && (picture || clip || sticker) && ownerMediaHandlers.size) {
      const media = picture || clip || sticker;
      const declared = Number(media.fileLength) || 0;
      const mediaMeta = {
        kind: picture ? "image" : sticker ? "sticker" : "video",
        mimetype: media.mimetype || (picture ? "image/jpeg" : sticker ? "image/webp" : "video/mp4"),
        caption: typeof media.caption === "string" ? media.caption.trim().slice(0, 2000) : "",
        fileLength: declared || null,
        seconds: Number(media.seconds) || null,
        // WhatsApp sends a still frame with every video; it is free to look at when
        // the clip itself is too large to hand to a model.
        thumbnail: bytesFromMedia(media.jpegThumbnail),
      };
      for (const handler of ownerMediaHandlers) await handler(message, mediaMeta);
      return true;
    }
    // A member who names her with media gets the same treatment in the guest lane,
    // but only after the access check above. No owner handler is ever reused here.
    if (lane === "guest" && meta.direct === false && (picture || clip || sticker) && guestMediaHandlers.size) {
      const media = picture || clip || sticker;
      const mediaMeta = {
        kind: picture ? "image" : sticker ? "sticker" : "video",
        mimetype: media.mimetype || (picture ? "image/jpeg" : sticker ? "image/webp" : "video/mp4"),
        caption: typeof media.caption === "string" ? media.caption.trim().slice(0, 2000) : "",
        fileLength: Number(media.fileLength) || null,
        seconds: Number(media.seconds) || null,
        thumbnail: bytesFromMedia(media.jpegThumbnail),
      };
      for (const handler of guestMediaHandlers) await handler(message, mediaMeta, meta);
      return true;
    }
    if (lane === "guest" && meta.direct === false && document && guestDocumentHandlers.size) {
      const documentMeta = {
        kind: "document",
        fileName: typeof document.fileName === "string" ? document.fileName.slice(0, 200) : null,
        mimetype: typeof document.mimetype === "string" ? document.mimetype : null,
        fileLength: Number(document.fileLength) || null,
        caption: typeof document.caption === "string" ? document.caption.trim().slice(0, 2000) : "",
      };
      for (const handler of guestDocumentHandlers) await handler(message, documentMeta, meta);
      return true;
    }
    // A document he sent, for whatever is meant to read it. Without a handler the
    // caption below is still his words, so nothing is lost.
    if (lane === "owner" && document && ownerDocumentHandlers.size) {
      const documentMeta = {
        kind: "document",
        fileName: typeof document.fileName === "string" ? document.fileName.slice(0, 200) : null,
        mimetype: typeof document.mimetype === "string" ? document.mimetype : null,
        fileLength: Number(document.fileLength) || null,
        caption: typeof document.caption === "string" ? document.caption.trim().slice(0, 2000) : "",
      };
      for (const handler of ownerDocumentHandlers) await handler(message, documentMeta);
      return true;
    }
    // Nobody is looking at media: his caption is still his words, and used to be
    // dropped along with the picture.
    const caption = String((picture || clip || sticker)?.caption || "").trim();
    if (!text && caption && lane === "owner" && ownerMessageHandlers.size) {
      for (const handler of ownerMessageHandlers) await handler(message, caption, meta);
      return true;
    }
    if (text) {
      const handlers = lane === "guest" ? guestMessageHandlers : ownerMessageHandlers;
      if (!handlers.size) return false;
      for (const handler of handlers) await handler(message, text, meta);
      return true;
    }
    // A member's voice note is listened to only in an enabled group, and only after
    // the same addressing check. A private stranger's audio is still not listened to.
    if (lane === "guest") {
      if (!inGroup || !guestVoiceHandlers.size) return false;
      const voiceMeta = {
        mimetype: audio.mimetype || "audio/ogg",
        seconds: Number(audio.seconds) || null,
        fileLength: Number(audio.fileLength) || null,
        ptt: Boolean(audio.ptt),
      };
      for (const handler of guestVoiceHandlers) await handler(message, voiceMeta, meta);
      return true;
    }
    // A voice note used to die here with no reply and no audit row. It is only
    // claimed as handled when something is actually listening for it.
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
      if (presenceTimer) clearTimeout(presenceTimer);
      presenceTimer = null;
      ownerMessageHandlers.clear();
      ownerVoiceHandlers.clear();
      ownerMediaHandlers.clear();
      ownerDocumentHandlers.clear();
      statusHandlers.clear();
      guestMessageHandlers.clear();
      guestMediaHandlers.clear();
      guestDocumentHandlers.clear();
      guestVoiceHandlers.clear();
      ambientGroupHandlers.clear();
      enableRequestHandlers.clear();
    },
    isConnected: () => connected,
    setConnected: (value) => {
      connected = Boolean(value);
      if (!connected && presenceTimer) {
        clearTimeout(presenceTimer);
        presenceTimer = null;
      }
    },
    /**
     * Every group she is still a member of, as WhatsApp itself lists them. Null when
     * that cannot be read, so a caller never treats "unknown" as "left".
     */
    async participatingGroups() {
      if (typeof sock.groupFetchAllParticipating !== "function") return null;
      try {
        const all = await sock.groupFetchAllParticipating();
        return Object.keys(all || {});
      } catch {
        return null;
      }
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
    /** The roster and description WhatsApp already gives a member. */
    async groupMetadata(jid) {
      if (!isGroupJid(jid)) return null;
      try {
        const metadata = await sock.groupMetadata(jid);
        if (!metadata) return null;
        return {
          id: metadata.id || jid,
          subject: metadata.subject || null,
          description: metadata.desc || metadata.description || null,
          participants: (metadata.participants || []).map((participant) => ({
            id: participant.id || null,
            phoneNumber: participant.phoneNumber || null,
            lid: participant.lid || null,
            admin: participant.admin || null,
            name: participant.name || participant.notify || participant.verifiedName || null,
          })),
        };
      } catch {
        return null;
      }
    },
    /** Leave a group for good. Never throws: the caller needs to know whether it worked. */
    async leaveGroup(jid) {
      if (!isGroupJid(jid) || typeof sock.groupLeave !== "function") return { ok: false, code: "LEAVE_UNAVAILABLE" };
      try {
        await sock.groupLeave(jid);
        return { ok: true };
      } catch (error) {
        return { ok: false, code: String(error?.output?.statusCode || error?.code || "LEAVE_FAILED").slice(0, 40) };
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
    onOwnerMedia(handler) {
      if (typeof handler !== "function") throw new TypeError("Owner media handler must be a function");
      ownerMediaHandlers.add(handler);
      return () => ownerMediaHandlers.delete(handler);
    },
    onOwnerDocument(handler) {
      if (typeof handler !== "function") throw new TypeError("Owner document handler must be a function");
      ownerDocumentHandlers.add(handler);
      return () => ownerDocumentHandlers.delete(handler);
    },
    /** Anybody's status update, so it can be kept before WhatsApp forgets it. */
    onStatus(handler) {
      if (typeof handler !== "function") throw new TypeError("Status handler must be a function");
      statusHandlers.add(handler);
      return () => statusHandlers.delete(handler);
    },
    /** Somebody who is not the owner: a named member of an enabled group, or a private stranger. */
    onGuestMessage(handler) {
      if (typeof handler !== "function") throw new TypeError("Guest message handler must be a function");
      guestMessageHandlers.add(handler);
      return () => guestMessageHandlers.delete(handler);
    },
    /** A member of an enabled group who named her with a picture, clip or sticker. */
    onGuestMedia(handler) {
      if (typeof handler !== "function") throw new TypeError("Guest media handler must be a function");
      guestMediaHandlers.add(handler);
      return () => guestMediaHandlers.delete(handler);
    },
    /** A member who named her with a file. The handler decides whether to read it. */
    onGuestDocument(handler) {
      if (typeof handler !== "function") throw new TypeError("Guest document handler must be a function");
      guestDocumentHandlers.add(handler);
      return () => guestDocumentHandlers.delete(handler);
    },
    /** A member who named her with a voice note. */
    onGuestVoice(handler) {
      if (typeof handler !== "function") throw new TypeError("Guest voice handler must be a function");
      guestVoiceHandlers.add(handler);
      return () => guestVoiceHandlers.delete(handler);
    },
    /** Every ordinary line in an enabled group, whether or not it named her. */
    onGroupAmbient(handler) {
      if (typeof handler !== "function") throw new TypeError("Group ambient handler must be a function");
      ambientGroupHandlers.add(handler);
      return () => ambientGroupHandlers.delete(handler);
    },
    /** The owner asking, from inside a group that is not on yet, to switch it on. */
    onEnableRequest(handler) {
      if (typeof handler !== "function") throw new TypeError("Enable request handler must be a function");
      enableRequestHandlers.add(handler);
      return () => enableRequestHandlers.delete(handler);
    },
    /**
     * WhatsApp only pushes somebody's status to a device that has subscribed to their
     * presence. Without this her linked device waits to be told nothing arrives.
     */
    async subscribePresence(jid) {
      if (!connected || !jid || typeof sock.presenceSubscribe !== "function") return false;
      try {
        await sock.presenceSubscribe(jid);
        return true;
      } catch {
        return false;
      }
    },
    downloadAudio,
    downloadDocument,
    downloadImage,
    downloadQuotedDocument,
    downloadQuotedAudio,
    downloadQuotedImage,
    downloadSticker,
    downloadVideo,
    /** A reaction on the message she is answering, or taking one back with an empty text. */
    async react(message, emoji) {
      if (!connected) throw new Error("WhatsApp is not connected");
      const key = message?.key;
      if (!key?.id || !key.remoteJid) throw new Error("There is no message to react to");
      const target = { remoteJid: key.remoteJid, fromMe: Boolean(key.fromMe), id: key.id };
      if (key.participant) target.participant = key.participant;
      // A reaction is not a chat message: it belongs on the stanza, immediately.
      return sock.sendMessage(key.remoteJid, { react: { text: String(emoji || ""), key: target } });
    },
    /** A status of her own, for the day. `statusJidList` is who may see it. */
    async postStatus(content, { jids = [] } = {}) {
      if (!connected) throw new Error("WhatsApp is not connected");
      let list = Array.isArray(jids) ? jids.filter(Boolean) : [];
      if (!list.length && statusRecipients) {
        try {
          list = (await statusRecipients()) || [];
        } catch {
          list = [];
        }
      }
      // The address book is the fallback, so a failed lookup is not a status nobody sees.
      if (!list.length) list = Object.keys(sock?.store?.contacts || {});
      // A person reaches WhatsApp either by phone number or by the id WhatsApp uses for
      // them now (`@lid`), and the address book holds both. Keeping only the numbers
      // left out everyone the app knows by their lid.
      const people = list
        .map((jid) => String(jid || ""))
        .filter((jid) => jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid"));
      const device = (jid) => String(jid || "").replace(/:\d+@/, "@");
      const own = device(sock?.user?.id);
      if (own.endsWith("@s.whatsapp.net")) people.push(own);
      // Her own number in both forms: the post is addressed to the account, so her own
      // phone has to be able to decrypt what it is shown as its own status.
      const ownLid = device(sock?.user?.lid || sock?.authState?.creds?.me?.lid);
      if (ownLid.endsWith("@lid")) people.push(ownLid);
      const options = people.length ? { statusJidList: [...new Set(people)] } : {};
      // A text status is drawn by the phone against a background that travels with the
      // message. Sent without one, WhatsApp has nothing to paint and the post stays
      // invisible however many people are in the list.
      if (content && typeof content.text === "string" && !content.image) {
        options.backgroundColor = content.backgroundColor || STATUS_BACKGROUND;
        options.font = Number.isInteger(content.font) ? content.font : STATUS_FONT;
      }
      const sent = await sock.sendMessage("status@broadcast", content, Object.keys(options).length ? options : undefined);
      // The audience is on the record so "posted" can be checked against "seen".
      return {
        ...(sent || {}),
        audience: new Set(people).size,
        audienceLid: new Set(people.filter((jid) => jid.endsWith("@lid"))).size,
      };
    },
    /** A new WhatsApp Channel with her as its owner. */
    async createChannel(name, description) {
      if (!connected) throw new Error("WhatsApp is not connected");
      if (typeof sock.newsletterCreate !== "function") throw new Error("WhatsApp cannot make a channel here");
      return sock.newsletterCreate(name, description);
    },
    /** A channel by its invite code (the end of its link) or by its own id. */
    async channelInfo(key) {
      if (!connected) throw new Error("WhatsApp is not connected");
      if (typeof sock.newsletterMetadata !== "function") throw new Error("WhatsApp cannot look up a channel here");
      const isJid = String(key).endsWith("@newsletter");
      return sock.newsletterMetadata(isJid ? "jid" : "invite", String(key));
    },
    /** Follow a channel, as a person following it from the app would. */
    async followChannel(jid) {
      if (!connected) throw new Error("WhatsApp is not connected");
      if (typeof sock.newsletterFollow !== "function") throw new Error("WhatsApp cannot follow a channel here");
      return sock.newsletterFollow(jid);
    },
    /** A post in a channel. Channels carry plain, unencrypted posts, so no audience is needed. */
    async postChannel(jid, content) {
      if (!connected) throw new Error("WhatsApp is not connected");
      if (!String(jid).endsWith("@newsletter")) throw new Error("That is not a channel");
      return sock.sendMessage(jid, content);
    },
    /** The picture on her own profile, from bytes. */
    async setProfilePicture(buffer) {
      if (!connected) throw new Error("WhatsApp is not connected");
      const jid = sock?.user?.id;
      if (!jid || typeof sock.updateProfilePicture !== "function") throw new Error("WhatsApp cannot change the picture here");
      return sock.updateProfilePicture(jid, buffer);
    },
    sendSticker(to, buffer, options) {
      if (capturing) {
        capturing.push({ to: String(to), text: "[sticker]" });
        return Promise.resolve();
      }
      if (!connected) return Promise.reject(new Error("WhatsApp is not connected"));
      return sendQueue.sendSticker(to, buffer, options);
    },
    handleIncoming,
    handleStatus,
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
    /**
     * "typing…" in the chat, the way a person shows they are still working on an
     * answer. WhatsApp drops the state after about ten seconds, so it is pulsed
     * while the turn takes longer than that, and cleared before the reply lands.
     */
    async sendTyping(to) {
      if (!connected || typeof sock.sendPresenceUpdate !== "function") return false;
      try {
        await sock.sendPresenceUpdate("composing", String(to));
        return true;
      } catch {
        return false;
      }
    },
    async stopTyping(to) {
      if (!connected || typeof sock.sendPresenceUpdate !== "function") return;
      try {
        await sock.sendPresenceUpdate("paused", String(to));
      } catch {
        // A presence update failing is not worth a reply of its own.
      }
    },
    async withTyping(to, operation) {
      if (!connected || typeof sock.sendPresenceUpdate !== "function") return operation();
      await this.sendTyping(to).catch(() => {});
      const chat = String(to);
      const pulse = setInterval(() => void this.sendTyping(chat).catch(() => {}), TYPING_PULSE_MS);
      pulse.unref?.();
      try {
        return await operation();
      } finally {
        clearInterval(pulse);
        await this.stopTyping(chat).catch(() => {});
      }
    },
    /**
     * Delete a message for everybody. WhatsApp only allows this for her own
     * messages, or for anybody's when she is an admin of the group.
     */
    async deleteMessage(chatJid, key) {
      if (!connected) return { ok: false, code: "NOT_CONNECTED" };
      if (!chatJid || !key?.id) return { ok: false, code: "NOTHING_TO_DELETE" };
      try {
        await sock.sendMessage(String(chatJid), { delete: key });
        return { ok: true, id: key.id };
      } catch (error) {
        return { ok: false, code: String(error?.code || "DELETE_FAILED").slice(0, 60) };
      }
    },
    /** Whether her own number is an admin in that group, read from the group itself. */
    async isGroupAdmin(chatJid) {
      if (typeof sock.groupMetadata !== "function" || !isGroupJid(chatJid)) return false;
      try {
        const metadata = await sock.groupMetadata(String(chatJid));
        const own = new Set(
          [sock?.user?.id, sock?.user?.lid]
            .map((value) => String(value || "").split("@")[0].split(":")[0])
            .filter(Boolean),
        );
        return (metadata?.participants || []).some((participant) => {
          const forms = [participant?.id, participant?.lid].filter(Boolean);
          const matches = forms.some((form) => {
            const phone = String(form).split("@")[0].split(":")[0];
            return own.has(phone);
          });
          return matches && Boolean(participant?.admin);
        });
      } catch {
        return false;
      }
    },
  };
}
