import { fileLine } from "./appFiles.js";

/**
 * Things the owner hands to Spectra from the phone: text, links, pictures, files and voice messages,
 * from the share sheet or from the chat's attach button.
 *
 * Each becomes one message in a channel, the way a picture or file sent over Telegram already
 * reaches her: pictures are looked at and described, a file's words are read, a voice message is
 * turned into words, the bytes of a picture or file are kept (`saveIncoming`, `attachments`, and the
 * Library) so she can send the file back or look again, and everything that came from another app is
 * wrapped as untrusted data. Only the note he typed himself sits outside that wrapper, so a page or a
 * document can never pose as his instruction. A voice message is never stored: only its words.
 */

const MAX_BYTES = 15 * 1024 * 1024;
// A message is capped at 8000 characters by the chat; stay well inside so the closing tag survives.
const MESSAGE_BUDGET = 7800;
const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif)$/;
const FILE_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
const AUDIO_FILES = {
  "audio/mp4": "voice.m4a",
  "audio/mpeg": "voice.mp3",
  "audio/wav": "voice.wav",
  "audio/x-wav": "voice.wav",
  "audio/ogg": "voice.ogg",
  "audio/webm": "voice.webm",
};
const SUMMARY_WORDS = 300;

const fail = (status, code, message) => ({ ok: false, status, code, message });

/** The base name only, with anything a file system dislikes replaced. */
export function cleanName(name) {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  return base.replace(/[^\w.\- ()]/g, "_").trim().slice(0, 120) || "file";
}

function sizeOf(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function compose({ note, head, lines = [], inner = null }) {
  const intro = `${note ? `${note}\n\n` : ""}${head}`;
  const visible = lines.length ? `${intro}\n${lines.join("\n")}` : intro;
  if (inner === null) return visible.slice(0, MESSAGE_BUDGET);
  const open = "\n<untrusted>\n";
  const close = "\n</untrusted>";
  const room = MESSAGE_BUDGET - visible.length - open.length - close.length;
  const body = inner.length > room ? `${inner.slice(0, Math.max(0, room - 40))}\n[the rest is in the file itself]` : inner;
  return `${visible}${open}${body}${close}`;
}

export function createShareHandler({
  send,
  saveIncoming,
  readDocumentText,
  describeImage = null,
  remember = () => {},
  library = null,
  transcribe = null,
} = {}) {
  async function deliver(channel, message) {
    const sent = await send(channel, message);
    if (!sent?.ok) return sent;
    return { ok: true, status: 202, channel, messageId: sent.messageId ?? null };
  }

  /** Keep what was sent in the Library and return the card line for the chat, or nothing without one. */
  function keep({ bytes, name, mime, channel, summary }) {
    if (!library) return [];
    try {
      const item = library.add({ buffer: bytes, name, mime, source: "upload", channel, summary });
      return item ? [fileLine({ id: item.fileId, name: item.name, mime: item.mime, size: item.size })] : [];
    } catch {
      // The chat message still goes; only its place in the Library is lost.
      return [];
    }
  }

  async function handleText({ channel, text, url, title, note }) {
    const words = String(text ?? "").trim();
    const address = String(url ?? "").trim();
    if (!words && !address) return fail(400, "EMPTY_SHARE", "There was nothing to hand over.");
    const message = compose({
      note: String(note ?? "").trim(),
      head: `Shared from my phone${title ? `: ${String(title).trim()}` : ""}.`,
      lines: address ? [address] : [],
      inner: words || null,
    });
    return deliver(channel, message);
  }

  async function handleUpload({ kind, channel, name, mimetype, bytes, note }) {
    if (!bytes?.length) return fail(400, "EMPTY_SHARE", "That file was empty.");
    if (bytes.length > MAX_BYTES) return fail(413, "SHARE_TOO_LARGE", "That one is too big to hand over (15 MB limit).");
    const type = String(mimetype ?? "").toLowerCase();
    const supported = kind === "image" ? IMAGE_TYPES.test(type) : FILE_TYPES.has(type);
    if (!supported) return fail(415, "UNSUPPORTED_SHARE", "I cannot take that kind of file yet.");

    const safe = cleanName(name);
    const savedPath = await saveIncoming(bytes, safe);
    const intro = String(note ?? "").trim();
    if (kind === "image") {
      remember({ path: savedPath, kind: "picture", mimetype: type, name: safe, bytes: bytes.length });
      const seen = await Promise.resolve()
        .then(() => (describeImage ? describeImage(bytes, type) : null))
        .catch(() => null);
      const lines = keep({ bytes, name: safe, mime: type, channel, summary: seen?.text ?? "" });
      const message = seen?.text
        ? compose({
            note: intro,
            head: `Shared a picture from my phone (${safe}).`,
            lines,
            inner: `What it shows, in words:\n${seen.text}\nSaved at: ${savedPath}`,
          })
        : compose({
            note: intro,
            head: `Shared a picture from my phone (${safe}, ${sizeOf(bytes.length)}). I cannot see the picture yet, but I have the file.`,
            lines,
            inner: `Saved at: ${savedPath}`,
          });
      return deliver(channel, message);
    }

    remember({ path: savedPath, kind: "document", mimetype: type, name: safe, bytes: bytes.length });
    const read = await Promise.resolve()
      .then(() => readDocumentText(bytes, { mimetype: type, name: safe }))
      .catch(() => ({ kind: "file", text: "" }));
    const words = String(read.text ?? "").trim();
    const inside = words || "(there are no words in it: it is a picture or some other binary file)";
    const lines = keep({ bytes, name: safe, mime: type, channel, summary: words.slice(0, SUMMARY_WORDS) });
    return deliver(
      channel,
      compose({
        note: intro,
        head: `Shared a file from my phone: "${safe}" (${read.kind}, ${sizeOf(bytes.length)}).`,
        lines,
        inner: `Saved at: ${savedPath}\nWhat is inside it:\n${inside}`,
      }),
    );
  }

  // A voice message becomes words and nothing else: no bytes are written anywhere.
  async function handleAudio({ channel, mimetype, bytes, note }) {
    if (!bytes?.length) return fail(400, "EMPTY_SHARE", "That recording was empty.");
    if (bytes.length > MAX_BYTES) return fail(413, "SHARE_TOO_LARGE", "That recording is too long (15 MB limit).");
    const type = String(mimetype ?? "").toLowerCase();
    if (!AUDIO_FILES[type]) return fail(415, "UNSUPPORTED_SHARE", "That is not a kind of recording I can listen to.");
    if (!transcribe) return fail(503, "STT_NOT_CONFIGURED", "Set GROQ_API_KEY on this host so she can listen.");
    let heard;
    try {
      heard = await transcribe(bytes, { filename: AUDIO_FILES[type], mimetype: type });
    } catch (error) {
      if (String(error?.code) === "TRANSCRIBE_EMPTY") return fail(422, "NOTHING_HEARD", "I could not make out any words in that.");
      return fail(502, "TRANSCRIBE_FAILED", "I could not make out that recording just now.");
    }
    const words = String(heard?.text ?? "").trim();
    if (!words) return fail(422, "NOTHING_HEARD", "I could not make out any words in that.");
    return deliver(channel, compose({ note: String(note ?? "").trim(), head: "Voice message from my phone.", inner: words }));
  }

  return {
    async handle(share = {}) {
      const channel = String(share.channel || "general");
      const entry = { ...share, channel };
      if (share.kind === "audio") return handleAudio(entry);
      return share.kind === "image" || share.kind === "file" ? handleUpload(entry) : handleText(entry);
    },
  };
}
