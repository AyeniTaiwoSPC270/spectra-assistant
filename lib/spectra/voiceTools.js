import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { runHandler } from "./invalidArgs.js";
import { extractPdfText } from "./toolbelt.js";

/**
 * Two things she does with voice that are not a reply: listening to a recording he sent her, and
 * reading something to him aloud, one voice note at a time.
 *
 * Listening reads only files he sent through a chat, which are kept in the incoming folder; nothing
 * outside it can be opened. Reading aloud keeps the rest of a long text here, so "continue" does not
 * send it through the model again.
 */

const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
const MAX_TEXT_CHARS = 20_000;
const SEGMENT_CHARS = 1_100;
const STATE_KEY = "readaloud:current";

const AUDIO_TYPES = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/ogg",
  ".flac": "audio/flac",
  ".webm": "audio/webm",
};

const transcribeSchema = z
  .object({ path: z.string().trim().min(1).max(500), language: z.string().trim().min(2).max(8).optional() })
  .strict();
const readSchema = z
  .object({
    text: z.string().max(MAX_TEXT_CHARS * 2).optional(),
    path: z.string().trim().min(1).max(500).optional(),
    title: z.string().trim().max(120).optional(),
    continue: z.boolean().optional(),
  })
  .strict();

const fn = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

const definitions = [
  fn(
    "transcribe_audio",
    "Listen to an audio recording he sent (a meeting, lecture, interview or voice file) and return the words, so you can summarise it or list action items when he asks. Give the path the chat showed as 'Saved at'. Recordings of up to about ten minutes work best. Say plainly when it could not be read; never invent what was said.",
    { path: { type: "string" }, language: { type: "string" } },
    ["path"],
  ),
  fn(
    "read_aloud",
    "Read something out loud to him as a voice note, about a minute and a half at a time. Start with text (what to read, up to 20000 characters, already fetched with another tool when it is an email or a web page) or with path (a text, markdown, HTML or PDF file he sent). When he says continue or next part, call it again with continue true and nothing else. Tell him which part was read and that there is more.",
    { text: { type: "string" }, path: { type: "string" }, title: { type: "string" }, continue: { type: "boolean" } },
  ),
];

/** The next stretch of `text` from `start`, cut at the end of a sentence where there is one. */
export function nextSegment(text, start, size = SEGMENT_CHARS) {
  const rest = text.slice(start);
  if (rest.length <= size) return { segment: rest.trim(), end: text.length };
  const window = rest.slice(0, size);
  const marks = [...window.matchAll(/[.!?…]["')\]]?(\s|$)|\n\n/g)];
  const last = marks.at(-1);
  const cut = last && last.index + last[0].length >= size * 0.4 ? last.index + last[0].length : window.lastIndexOf(" ") > 0 ? window.lastIndexOf(" ") : size;
  return { segment: window.slice(0, cut).trim(), end: start + cut };
}

function tidy(text) {
  return String(text || "")
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function createVoiceTools({ db, transcriber = null, incomingRoot, now = Date.now }) {
  const insideIncoming = async (given) => {
    const root = await realpath(incomingRoot).catch(() => null);
    if (!root) return null;
    const candidate = path.isAbsolute(given) ? given : path.join(root, given);
    const real = await realpath(candidate).catch(() => null);
    if (!real) return null;
    return real === root || real.startsWith(root + path.sep) ? real : null;
  };

  const handlers = {
    async transcribe_audio(args) {
      const input = transcribeSchema.parse(args);
      if (!transcriber)
        return { ok: false, code: "STT_NOT_CONFIGURED", message: "I can't listen to recordings yet: no transcription is set up." };
      const file = await insideIncoming(input.path);
      if (!file) return { ok: false, code: "FILE_NOT_FOUND", message: "I can only listen to files he sent me in a chat, and I can't find that one." };
      const type = AUDIO_TYPES[path.extname(file).toLowerCase()];
      if (!type) return { ok: false, code: "NOT_AUDIO", message: "That is not an audio file I can listen to (mp3, m4a, wav, ogg, opus, aac, flac or webm)." };
      const size = (await stat(file)).size;
      if (size > MAX_AUDIO_BYTES) return { ok: false, code: "AUDIO_TOO_LARGE", message: "That recording is too long for me to listen to in one go (about 24 MB at most)." };
      try {
        const heard = await transcriber.transcribe(await readFile(file), {
          filename: path.basename(file),
          mimetype: type,
          ...(input.language ? { language: input.language } : {}),
        });
        const text = heard.text.slice(0, 30_000);
        return {
          ok: true,
          text,
          truncated: heard.text.length > text.length,
          seconds: heard.durationSeconds ?? null,
          model: heard.model,
          confirmation: `I listened to it${heard.durationSeconds ? ` (${Math.round(heard.durationSeconds)} seconds)` : ""}.`,
        };
      } catch (error) {
        return { ok: false, code: String(error?.code || "TRANSCRIBE_FAILED"), message: String(error?.message || "I couldn't make out that recording.").slice(0, 200) };
      }
    },

    async read_aloud(args) {
      const input = readSchema.parse(args);
      const saved = () => {
        try {
          return JSON.parse(db.prepare("SELECT value FROM state WHERE key = ?").get(STATE_KEY)?.value || "null");
        } catch {
          return null;
        }
      };
      const keep = (value) => db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(STATE_KEY, JSON.stringify(value));

      let current;
      if (input.continue && !input.text && !input.path) {
        current = saved();
        if (!current || current.offset >= current.text.length)
          return { ok: false, code: "NOTHING_TO_CONTINUE", message: "There is nothing left to read. Tell me what to read and I'll start." };
        // A reading left alone for a day is not what "continue" means.
        if (Number(now()) - Number(current.ts) > 6 * 3_600_000) {
          keep(null);
          return { ok: false, code: "READING_EXPIRED", message: "That reading is too old to pick up. Tell me what to read again." };
        }
      } else {
        let body = input.text ? String(input.text) : "";
        let title = input.title || "";
        if (!body && input.path) {
          const file = await insideIncoming(input.path);
          if (!file) return { ok: false, code: "FILE_NOT_FOUND", message: "I can only read files he sent me in a chat, and I can't find that one." };
          const ext = path.extname(file).toLowerCase();
          const bytes = await readFile(file);
          if (ext === ".pdf") body = await extractPdfText(bytes);
          else if ([".txt", ".md", ".csv", ".json", ".html", ".htm"].includes(ext)) body = ext.startsWith(".htm") ? tidy(bytes.toString("utf8")) : bytes.toString("utf8");
          else return { ok: false, code: "NOT_READABLE", message: "I can read text, markdown, HTML and PDF files aloud. For other kinds, send the text." };
          title ||= path.basename(file);
        }
        body = tidy(body).slice(0, MAX_TEXT_CHARS);
        if (!body) return { ok: false, code: "NOTHING_TO_READ", message: "There were no words to read." };
        current = { title, text: body, offset: 0, part: 0, ts: Number(now()) };
      }

      const { segment, end } = nextSegment(current.text, current.offset);
      current = { ...current, offset: end, part: current.part + 1, ts: Number(now()) };
      const left = current.text.length - current.offset;
      keep(current);
      const parts = current.part + Math.ceil(left / SEGMENT_CHARS);
      return {
        ok: true,
        spoken: true,
        text: segment,
        part: current.part,
        parts,
        more: left > 0,
        title: current.title || null,
        confirmation: left > 0 ? `Reading part ${current.part} of about ${parts}. There is more: he says continue for the next part.` : `Reading the last part${current.part > 1 ? ` (part ${current.part})` : ""}.`,
      };
    },
  };

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.hasOwn(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
  };
}
