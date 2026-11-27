import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/**
 * People's status updates: kept while WhatsApp still shows them, so "what did
 * Chidi post?" has an answer instead of a shrug. A status lives for a day, so
 * this keeps nothing longer than that.
 */

export const STATUS_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_STATUS_BYTES = 16 * 1024 * 1024;
const MAX_HELD_FILES = 6;
const HELD_TTL_MS = 5 * 60_000;
const TEXT_LIMIT = 4000;

export const statusMimeTypes = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/ogg",
  sticker: "image/webp",
};

// Kinds that are only words: they need no download and no file on disk. A location
// and a poll are something somebody posted, and were being dropped as "unsupported".
const TEXT_KINDS = new Set(["text", "location", "poll"]);

function extensionFor(kind, mimetype) {
  const type = String(mimetype || "");
  if (type.includes("png")) return "png";
  if (type.includes("webp")) return "webp";
  if (type.includes("mp4")) return "mp4";
  if (type.includes("mpeg") && kind === "audio") return "mp3";
  if (type.includes("ogg")) return "ogg";
  return kind === "image" ? "jpg" : kind === "audio" ? "ogg" : "mp4";
}

/** What kind of status this message carries, or null when it is not one we keep. */
export function statusKind(message) {
  const content = message?.message || {};
  if (content.protocolMessage || content.senderKeyDistributionMessage) return null;
  if (content.imageMessage) return "image";
  if (content.videoMessage) return "video";
  if (content.audioMessage) return "audio";
  if (content.stickerMessage) return "sticker";
  if (content.locationMessage || content.liveLocationMessage) return "location";
  if (content.pollCreationMessage || content.pollCreationMessageV3) return "poll";
  if (content.conversation || content.extendedTextMessage?.text) return "text";
  return null;
}

export function statusMedia(message, kind) {
  const content = message?.message || {};
  if (kind === "image") return content.imageMessage;
  if (kind === "video") return content.videoMessage;
  if (kind === "audio") return content.audioMessage;
  if (kind === "sticker") return content.stickerMessage;
  return null;
}

export function statusCaption(message) {
  const content = message?.message || {};
  const location = content.locationMessage || content.liveLocationMessage;
  const poll = content.pollCreationMessage || content.pollCreationMessageV3;
  const pollText = poll
    ? [poll.name, ...(poll.options || []).map((option) => `- ${option.optionName}`)].filter(Boolean).join("\n")
    : null;
  const text =
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    location?.name ||
    location?.address ||
    pollText ||
    "";
  return String(text).trim().slice(0, TEXT_LIMIT) || null;
}

export function statusAuthor(message) {
  const participant = message?.key?.participant || message?.participant;
  const jid = participant || (message?.key?.remoteJid === "status@broadcast" ? null : message?.key?.remoteJid);
  return jid ? String(jid) : null;
}

// A clock is a function in most of this codebase and a number in tests; both work.
function stamp(now) {
  return Number(typeof now === "function" ? now() : now);
}

/** Old statuses are gone from WhatsApp, so keeping them here would be a lie. */
export async function pruneStatuses({ db, root, now = Date.now }) {
  const at = stamp(now);
  const expired = db.prepare("SELECT id, file_path FROM saved_statuses WHERE expires_at <= ?").all(at);
  if (!expired.length) return 0;
  for (const row of expired) {
    if (row.file_path) await rm(path.resolve(String(row.file_path)), { force: true }).catch(() => {});
  }
  db.prepare("DELETE FROM saved_statuses WHERE expires_at <= ?").run(at);
  void root;
  return expired.length;
}

/**
 * Keep one status. Anything that cannot be kept is reported as a plain code and
 * never thrown into the transport, where it would break the message pipeline.
 */
export async function saveStatus({
  db,
  root = path.resolve(process.cwd(), "data/statuses"),
  message,
  meta = {},
  download = null,
  now = Date.now,
} = {}) {
  const messageId = message?.key?.id ? String(message.key.id) : null;
  if (!messageId) return { saved: false, reason: "NO_ID" };
  const authorJid = statusAuthor(message);
  if (!authorJid || authorJid === "status@broadcast") return { saved: false, reason: "NO_AUTHOR" };
  const kind = statusKind(message);
  if (!kind) return { saved: false, reason: "UNSUPPORTED" };
  const at = stamp(now);
  const postedAt = Number(message?.messageTimestamp) > 0 ? Number(message.messageTimestamp) * 1000 : at;
  const expiresAt = postedAt + STATUS_TTL_MS;
  // History sync replays yesterday's statuses; those are already over.
  if (expiresAt <= at) return { saved: false, reason: "EXPIRED" };

  const caption = statusCaption(message);
  let filePath = null;
  let mimetype = TEXT_KINDS.has(kind) ? null : statusMimeTypes[kind];
  if (!TEXT_KINDS.has(kind)) {
    if (typeof download !== "function") return { saved: false, reason: "NO_DOWNLOAD" };
    let buffer;
    try {
      buffer = await download(kind);
    } catch (error) {
      return { saved: false, reason: String(error?.code || "DOWNLOAD_FAILED").slice(0, 60) };
    }
    if (!buffer?.length) return { saved: false, reason: "EMPTY" };
    if (buffer.length > MAX_STATUS_BYTES) return { saved: false, reason: "TOO_LARGE" };
    const declared = statusMedia(message, kind)?.mimetype;
    if (declared) mimetype = String(declared);
    await mkdir(root, { recursive: true });
    filePath = path.join(root, `${messageId}.${extensionFor(kind, mimetype)}`);
    await writeFile(filePath, buffer, { mode: 0o600 });
  }

  db.prepare(
    `INSERT INTO saved_statuses
       (message_id, author_jid, author_name, kind, caption, file_path, mimetype, posted_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(message_id) DO UPDATE SET
       caption = excluded.caption, file_path = excluded.file_path,
       mimetype = excluded.mimetype, expires_at = excluded.expires_at`,
  ).run(
    messageId,
    authorJid,
    meta.authorName ? String(meta.authorName).slice(0, 200) : null,
    kind,
    caption,
    filePath,
    mimetype,
    postedAt,
    expiresAt,
  );

  await pruneStatuses({ db, root, now: at });
  return {
    saved: true,
    id: Number(db.prepare("SELECT id FROM saved_statuses WHERE message_id = ?").get(messageId)?.id) || null,
    kind,
    authorJid,
  };
}

function personFilter(author) {
  const needle = String(author || "").trim();
  if (!needle) return null;
  const digits = needle.replace(/[^\d]/g, "");
  return { needle: `%${needle.toLowerCase()}%`, digits: digits.length >= 5 ? `%${digits}%` : null };
}

export function listStatuses(db, { author = null, hours = 24, limit = 20, now = Date.now } = {}) {
  const at = stamp(now);
  const since = at - Math.max(1, Math.min(24, Number(hours) || 24)) * 60 * 60 * 1000;
  const filter = personFilter(author);
  let sql =
    "SELECT id, author_jid, author_name, kind, caption, file_path, mimetype, posted_at, expires_at " +
    "FROM saved_statuses WHERE expires_at > ?";
  const values = [at];
  if (filter) {
    sql += " AND (lower(coalesce(author_name, '')) LIKE ? OR author_jid LIKE ?" + (filter.digits ? " OR author_jid LIKE ?" : "") + ")";
    values.push(filter.needle, filter.digits ? filter.digits : filter.needle);
    if (filter.digits) values.push(filter.digits);
  }
  sql += " AND posted_at >= ? ORDER BY posted_at DESC LIMIT ?";
  values.push(since, Math.max(1, Math.min(50, Number(limit) || 20)));
  return db.prepare(sql).all(...values);
}

function when(ts, timezone) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(Number(ts)));
}

export const statusToolDefinitions = [
  {
    type: "function",
    function: {
      name: "read_statuses",
      description:
        "What people posted as a WhatsApp status in the last day. Use when he asks what somebody put up, or whether anyone posted today. Only statuses she was online to receive are here.",
      parameters: {
        type: "object",
        properties: {
          person: { type: "string", description: "Name or number. Leave it out for everyone." },
          hours: { type: "integer", description: "How far back to look, 24 by default and never more than a day." },
          limit: { type: "integer", description: "How many to list, 20 by default." },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "show_status",
      description:
        "Send him the picture, clip or voice note of a saved status. Use after read_statuses when he wants to see one.",
      parameters: {
        type: "object",
        properties: {
          person: { type: "string", description: "Whose status to send; the newest one from them." },
          id: { type: "integer", description: "A status id from read_statuses instead of a person." },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
];

const readSchema = z
  .object({
    person: z.string().trim().max(80).optional(),
    hours: z.number().int().min(1).max(24).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const showSchema = z
  .object({ person: z.string().trim().max(80).optional(), id: z.number().int().min(1).optional() })
  .strict();

export function createStatusTools({ db, root = path.resolve(process.cwd(), "data/statuses"), timezone = "Africa/Lagos", now = Date.now } = {}) {
  const held = new Map();

  function keep(file, caption) {
    const key = `${stamp(now).toString(36)}-${held.size}`;
    const at = stamp(now);
    for (const [id, value] of held) if (at - value.at > HELD_TTL_MS) held.delete(id);
    held.set(key, { ...file, caption, at });
    while (held.size > MAX_HELD_FILES) held.delete(held.keys().next().value);
    return key;
  }

  async function readStatuses(args) {
    const input = readSchema.parse(args);
    const at = stamp(now);
    await pruneStatuses({ db, root, now: at });
    const rows = listStatuses(db, { author: input.person || null, hours: input.hours || 24, limit: input.limit || 20, now: at });
    if (!rows.length) {
      return {
        ok: true,
        statuses: [],
        text: input.person
          ? `Nothing from ${input.person} in the last day.`
          : "Nobody's status was saved in the last day.",
      };
    }
    const lines = rows.map((row) => {
      const who = row.author_name || String(row.author_jid).split("@")[0];
      const caption = row.caption ? ` — "${row.caption.slice(0, 160)}"` : "";
      return `#${row.id} ${who} — ${row.kind}, ${when(row.posted_at, timezone)}${caption}`;
    });
    return {
      ok: true,
      statuses: rows.map((row) => ({
        id: row.id,
        who: row.author_name || String(row.author_jid).split("@")[0],
        kind: row.kind,
        caption: row.caption,
        at: when(row.posted_at, timezone),
      })),
      text: `Saved statuses\n<untrusted>\n${lines.join("\n").slice(0, TEXT_LIMIT)}\n</untrusted>`,
    };
  }

  async function showStatus(args) {
    const input = showSchema.parse(args);
    const rows = listStatuses(db, { author: input.person || null, hours: 24, limit: input.id ? 50 : 1, now: stamp(now) });
    // Without a name, the newest one that actually has something to send.
    const row = input.id
      ? rows.find((entry) => Number(entry.id) === input.id)
      : input.person
        ? rows[0]
        : rows.find((entry) => entry.file_path);
    if (!row) return { ok: false, code: "NOT_FOUND", message: "I have no saved status like that." };
    if (!row.file_path) return { ok: false, code: "NO_MEDIA", message: "That status was words only, so there is nothing to send." };
    let buffer;
    try {
      buffer = await readFile(path.resolve(String(row.file_path)));
    } catch {
      return { ok: false, code: "FILE_GONE", message: "That status is no longer on disk." };
    }
    const id = keep(
      { buffer, mimetype: row.mimetype || statusMimeTypes[row.kind] || "image/jpeg", format: String(row.file_path).split(".").pop() },
      row.caption || null,
    );
    return {
      ok: true,
      id,
      kind: row.kind === "video" ? "video" : row.kind === "audio" ? "audio" : "image",
      format: String(row.file_path).split(".").pop(),
      text: `${row.author_name || String(row.author_jid).split("@")[0]}'s ${row.kind}, from ${when(row.posted_at, timezone)}. It is attached.`,
    };
  }

  const handlers = { read_statuses: readStatuses, show_status: showStatus };

  return {
    toolDefinitions: statusToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    take(id) {
      const file = held.get(String(id));
      if (!file) return null;
      held.delete(String(id));
      return file;
    },
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError) return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        return { ok: false, code: "TOOL_FAILED", message: "I couldn't read the saved statuses just then." };
      }
    },
  };
}

