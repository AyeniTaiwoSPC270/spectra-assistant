import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { estimateMp3DurationMs } from "./tts/elevenlabs.js";

/**
 * Music and sound generation through OpenRouter's audio output on the chat
 * endpoint. The result is a real file in the chat, held here and collected by id
 * so megabytes of base64 never enter the conversation.
 *
 * The default models are Google's Lyria 3 previews, which are free but are
 * previews by name: a retired model produces a plain sentence, never silence.
 */

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_SHORT_MODEL = "google/lyria-3-clip-preview";
const DEFAULT_FULL_MODEL = "google/lyria-3-pro-preview";
const MAX_BYTES = 30 * 1024 * 1024;
const TIMEOUT_MS = 240_000;
const PENDING_TTL_MS = 30 * 60 * 1000;
const RETRY_DELAY_MS = 2_000;

export class MusicError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MusicError";
    this.code = code;
  }
}

const musicSchema = z
  .object({
    prompt: z.string().trim().min(3).max(600),
    length: z.enum(["short", "full"]).optional(),
  })
  .strict();

export const musicToolDefinitions = [
  {
    type: "function",
    function: {
      name: "compose_music",
      description:
        "Make a piece of music or a sound from a description, and send it as an audio file in the chat. Only for music, beats, jingles or sound effects — for anything spoken use speak_reply instead. A short piece takes about ten seconds to make.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description: "What it should sound like: instruments, mood, tempo, genre, whether there are vocals.",
          },
          length: {
            type: "string",
            enum: ["short", "full"],
            description: "short for roughly half a minute, full for a longer piece. Short by default.",
          },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
    },
  },
];

/** The stream is the only way this endpoint returns audio: base64 in delta.audio.data. */
export function collectStreamedAudio(text) {
  let base64 = "";
  let words = "";
  let failure = "";
  for (const line of String(text).split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim();
    if (!payload || payload === "[DONE]") continue;
    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      continue;
    }
    // A failed upstream turn arrives mid-stream as an error object, not a status code.
    if (chunk?.error) {
      const said = chunk.error?.message ?? chunk.error;
      if (typeof said === "string" && said.trim()) failure = said.trim();
      continue;
    }
    const delta = chunk?.choices?.[0]?.delta;
    if (delta?.audio?.data) base64 += delta.audio.data;
    if (typeof delta?.content === "string") words += delta.content;
  }
  return { base64, words: words.trim(), failure };
}

export function createMusicTools({ env = process.env, db = null, fetchImpl = fetch, now = Date.now, audioRoot } = {}) {
  const apiKey = String(env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) return null;
  const root = audioRoot || path.resolve(process.cwd(), "data/audio");
  const shortModel = String(env.MUSIC_MODEL_SHORT || "").trim() || DEFAULT_SHORT_MODEL;
  const fullModel = String(env.MUSIC_MODEL_FULL || "").trim() || DEFAULT_FULL_MODEL;
  // A file is kept only long enough for the transport to pick it up.
  const pending = new Map();

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // Losing an audit row must not lose the music.
    }
  }

  function remember(file) {
    const id = randomUUID();
    for (const [key, value] of pending) if (Number(now()) - value.createdAt > PENDING_TTL_MS) pending.delete(key);
    pending.set(id, { ...file, createdAt: Number(now()) });
    return id;
  }

  function take(id) {
    const file = pending.get(String(id));
    if (!file) return null;
    pending.delete(String(id));
    return file;
  }

  /**
   * One request to the model. A Lyria preview now and then answers with a sentence
   * and no audio at all, which is why callers retry rather than report it broken.
   */
  async function attempt(prompt, model) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      let response;
      try {
        response = await fetchImpl(ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: prompt }],
            modalities: ["text", "audio"],
            audio: { format: "mp3" },
            stream: true,
          }),
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError")
          throw new MusicError("MUSIC_SLOW", "That piece took too long to make.");
        throw new MusicError("MUSIC_UNREACHABLE", "I couldn't reach the music service.");
      }
      if (response.status === 402) throw new MusicError("MUSIC_BILLING", "The music account is out of credit.");
      if (response.status === 404) {
        audit("music_failed", { code: "MODEL_GONE", model });
        throw new MusicError(
          "MUSIC_MODEL_GONE",
          "The music model is gone, so music needs a different MUSIC_MODEL_SHORT or MUSIC_MODEL_FULL.",
        );
      }
      if (response.status === 429) throw new MusicError("MUSIC_BUSY", "The music service is busy right now.");
      if (!response.ok)
        throw new MusicError("MUSIC_FAILED", `The music service answered with HTTP ${response.status}.`);

      let raw = "";
      try {
        raw = await response.text();
      } catch {
        throw new MusicError("MUSIC_PAYLOAD", "The music service returned something unreadable.");
      }
      const { base64, words, failure } = collectStreamedAudio(raw);
      if (!base64) {
        // Say what the service actually said; "no audio" alone hides a rate limit or an outage.
        const empty = failure
          ? new MusicError("MUSIC_PROVIDER_ERROR", "The music service refused that request.")
          : new MusicError("MUSIC_EMPTY", "That request came back without any audio.");
        empty.words = words || failure;
        throw empty;
      }
      const audio = Buffer.from(base64, "base64");
      if (!audio.length) throw new MusicError("MUSIC_EMPTY", "That request came back without any audio.");
      if (audio.length > MAX_BYTES) throw new MusicError("MUSIC_TOO_LARGE", "That piece came out too large to send.");
      return audio;
    } finally {
      clearTimeout(timer);
    }
  }

  async function generate(prompt, length) {
    const primary = length === "full" ? fullModel : shortModel;
    const secondary = length === "full" ? shortModel : fullModel;
    // Lyria previews answer with a sentence and no audio now and then, and the pro
    // model also refuses perfectly ordinary prompts as PROHIBITED_CONTENT. One silent
    // repeat on the same model, then the other model: repeating a blocked prompt only
    // gets blocked again, and a different model is the only thing that can change it.
    const models = [...new Set([primary, secondary].filter(Boolean))];
    let lastError = null;
    for (const [index, model] of models.entries()) {
      const maxTries = index === 0 ? 2 : 1;
      for (let tries = 1; tries <= maxTries; tries += 1) {
        try {
          return { audio: await attempt(prompt, model), model };
        } catch (error) {
          lastError = error;
          const blocked =
            error instanceof MusicError &&
            error.code === "MUSIC_PROVIDER_ERROR" &&
            /PROHIBITED_CONTENT|blocked/i.test(String(error.words || ""));
          audit("music_failed", {
            code: error.code || error.name || "ERROR",
            model,
            tries,
            ...(blocked ? { blocked: true } : {}),
            ...(error.words ? { said: String(error.words).slice(0, 200) } : {}),
          });
          const retryable =
            error instanceof MusicError &&
            (error.code === "MUSIC_EMPTY" || error.code === "MUSIC_PROVIDER_ERROR") &&
            !blocked;
          if (!retryable) break;
          // A momentary refusal deserves a pause; the other model gets its own turn.
          if (tries < maxTries) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        }
      }
    }
    throw lastError || new MusicError("MUSIC_FAILED", "I couldn't make that one.");
  }

  async function compose(args) {
    const { prompt, length } = musicSchema.parse(args);
    const started = Date.now();
    const { audio, model } = await generate(prompt, length);
    const fileName = `${randomUUID()}.mp3`;
    const audioPath = path.resolve(root, fileName);
    await mkdir(path.dirname(audioPath), { recursive: true });
    await writeFile(audioPath, audio, { mode: 0o600, flag: "wx" });
    const durationMs = estimateMp3DurationMs(audio);
    audit("music_generated", {
      prompt: prompt.slice(0, 160),
      model,
      bytes: audio.length,
      durationMs,
      ms: Date.now() - started,
    });
    const id = remember({
      buffer: audio,
      fileName,
      mimetype: "audio/mpeg",
      title: prompt.slice(0, 60),
      durationMs,
    });
    return {
      ok: true,
      id,
      model,
      bytes: audio.length,
      durationSeconds: durationMs ? Math.round(durationMs / 1000) : null,
      message: "The track is being sent to him now.",
    };
  }

  return {
    toolDefinitions: musicToolDefinitions,
    handles: (name) => name === "compose_music",
    take,
    models: { short: shortModel, full: fullModel },
    async execute(name, args) {
      if (name !== "compose_music")
        return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await compose(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof MusicError) return { ok: false, code: error.code, message: error.message };
        return { ok: false, code: "TOOL_FAILED", message: "That tool could not complete safely." };
      }
    },
  };
}
