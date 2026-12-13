import { z } from "zod";
import { recordModelCall } from "./modelUsage.js";

/**
 * Voice-note transcription through Groq's OpenAI-compatible audio endpoint.
 *
 * Telegram hands over an OGG/Opus file; Whisper reads it directly. Without a
 * key the transcriber is null and the transport says it can't listen, rather
 * than silently ignoring a voice note.
 */

const ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
const DEFAULT_MODEL = "whisper-large-v3-turbo";
const MAX_BYTES = 24 * 1024 * 1024;
const TIMEOUT_MS = 90_000;

export class TranscribeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "TranscribeError";
    this.code = code;
  }
}

const optionsSchema = z
  .object({
    filename: z.string().trim().min(1).max(120).optional(),
    mimetype: z.string().trim().min(1).max(80).optional(),
    language: z.string().trim().min(2).max(8).optional(),
  })
  .strict();

export function createTranscriber({ env = process.env, fetchImpl = fetch, db = null } = {}) {
  const apiKey = String(env.GROQ_API_KEY || "").trim();
  if (!apiKey) return null;
  const model = String(env.GROQ_TRANSCRIBE_MODEL || "").trim() || DEFAULT_MODEL;

  async function transcribe(buffer, options = {}) {
    const { filename = "voice.ogg", mimetype = "audio/ogg", language } = optionsSchema.parse(options);
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (!bytes.length) throw new TranscribeError("EMPTY_AUDIO", "That voice note was empty.");
    if (bytes.length > MAX_BYTES)
      throw new TranscribeError("AUDIO_TOO_LARGE", "That voice note is too long for me to listen to.");

    const form = new FormData();
    form.append("file", new Blob([bytes], { type: mimetype }), filename);
    form.append("model", model);
    form.append("response_format", "verbose_json");
    if (language) form.append("language", language);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      let response;
      try {
        response = await fetchImpl(ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError")
          throw new TranscribeError("TRANSCRIBE_SLOW", "That voice note took too long to transcribe.");
        throw new TranscribeError("TRANSCRIBE_UNREACHABLE", "I couldn't reach the transcription service.");
      }
      if (response.status === 401 || response.status === 403)
        throw new TranscribeError("TRANSCRIBE_AUTH", "The transcription key was rejected.");
      if (response.status === 413) throw new TranscribeError("AUDIO_TOO_LARGE", "That voice note is too long.");
      if (response.status === 429)
        throw new TranscribeError("TRANSCRIBE_QUOTA", "The transcription quota is used up for now.");
      if (!response.ok)
        throw new TranscribeError("TRANSCRIBE_FAILED", `Transcription answered with HTTP ${response.status}.`);
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new TranscribeError("TRANSCRIBE_PAYLOAD", "The transcription service returned something unreadable.");
      }
      const text = String(payload?.text || "").trim();
      if (!text) throw new TranscribeError("TRANSCRIBE_EMPTY", "I couldn't make out any words in that voice note.");
      const result = {
        ok: true,
        text,
        language: String(payload?.language || language || ""),
        durationSeconds: Number(payload?.duration) || null,
        model,
      };
      recordModelCall(db, { route: `groq:${model}`, audioSeconds: result.durationSeconds, env });
      return result;
    } catch (error) {
      if (error instanceof TranscribeError && !["EMPTY_AUDIO", "AUDIO_TOO_LARGE"].includes(error.code))
        recordModelCall(db, { route: `groq:${model}`, ok: false, env });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return { transcribe, model, enabled: true };
}

const FISH_ENDPOINT = "https://openrouter.ai/api/v1/audio/transcriptions";
const FISH_DEFAULT_MODEL = "fish-audio/transcribe-2-pro:free";

/**
 * Fish Audio's transcription through OpenRouter. It labels speakers with inline
 * `<|speaker:0|>` markers, which are removed here: a voice note is one person, and the
 * markers would otherwise be read as part of what he said. Seconds heard and the cost
 * come back with the text and are counted.
 */
export function createFishTranscriber({ env = process.env, fetchImpl = fetch, db = null } = {}) {
  const apiKey = String(env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) return null;
  const model = String(env.FISH_STT_MODEL || "").trim() || FISH_DEFAULT_MODEL;
  const timeoutMs = Math.max(5_000, Math.min(120_000, Number(env.FISH_STT_TIMEOUT_MS) || 30_000));

  async function transcribe(buffer, options = {}) {
    const { filename = "voice.ogg", mimetype = "audio/ogg", language } = optionsSchema.parse(options);
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (!bytes.length) throw new TranscribeError("EMPTY_AUDIO", "That voice note was empty.");
    if (bytes.length > MAX_BYTES) throw new TranscribeError("AUDIO_TOO_LARGE", "That voice note is too long for me to listen to.");

    const form = new FormData();
    form.append("file", new Blob([bytes], { type: mimetype }), filename);
    form.append("model", model);
    if (language) form.append("language", language);

    const route = model;
    const fail = (code, message) => {
      recordModelCall(db, { route, ok: false, env });
      return new TranscribeError(code, message);
    };
    let response;
    try {
      response = await fetchImpl(FISH_ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError")
        throw fail("TRANSCRIBE_SLOW", "That voice note took too long to transcribe.");
      throw fail("TRANSCRIBE_UNREACHABLE", "I couldn't reach the transcription service.");
    }
    if (response.status === 401 || response.status === 403) throw fail("TRANSCRIBE_AUTH", "The transcription key was rejected.");
    if (response.status === 402 || response.status === 429) throw fail("TRANSCRIBE_QUOTA", "The transcription quota is used up for now.");
    if (response.status === 413) throw fail("AUDIO_TOO_LARGE", "That voice note is too long.");
    if (!response.ok) throw fail("TRANSCRIBE_FAILED", `Transcription answered with HTTP ${response.status}.`);
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw fail("TRANSCRIBE_PAYLOAD", "The transcription service returned something unreadable.");
    }
    const text = String(payload?.text || "")
      .replace(/<\|speaker:\d+\|>\s*/g, "")
      .trim();
    if (!text) throw fail("TRANSCRIBE_EMPTY", "I couldn't make out any words in that voice note.");
    const seconds = Number(payload?.usage?.seconds);
    recordModelCall(db, {
      route,
      result: { costUsd: Number(payload?.usage?.cost) },
      audioSeconds: Number.isFinite(seconds) ? seconds : 0,
      env,
    });
    return {
      ok: true,
      text,
      language: String(payload?.language || language || ""),
      durationSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
      model,
    };
  }

  return { transcribe, model, enabled: true, name: "fish" };
}

/**
 * Fish first, Groq behind it. A voice note is only lost when both fail, and then he is
 * told about the one that was meant to listen. An empty or oversized file would fail on
 * either, so it is not tried twice.
 */
export function createTranscriberChain({ primary, fallback = null }) {
  if (!primary) throw new Error("A primary transcriber is required.");
  const NOT_WORTH_RETRYING = new Set(["EMPTY_AUDIO", "AUDIO_TOO_LARGE"]);
  return {
    enabled: true,
    model: primary.model,
    hasFallback: Boolean(fallback),
    async transcribe(buffer, options = {}) {
      try {
        return await primary.transcribe(buffer, options);
      } catch (error) {
        if (!fallback || NOT_WORTH_RETRYING.has(error?.code)) throw error;
        try {
          const heard = await fallback.transcribe(buffer, options);
          return { ...heard, fallbackFrom: primary.model, primaryFailure: String(error?.code || "TRANSCRIBE_FAILED") };
        } catch {
          throw error;
        }
      }
    },
  };
}

/** The transcriber she uses everywhere: Groq alone, or Fish first with Groq behind it. */
export function createVoiceTranscriber({ env = process.env, fetchImpl = fetch, db = null } = {}) {
  const groq = createTranscriber({ env, fetchImpl, db });
  if (String(env.SPECTRA_STT_PROVIDER || "").trim().toLowerCase() !== "fish") return groq;
  const fish = createFishTranscriber({ env, fetchImpl, db });
  if (!fish) return groq;
  return createTranscriberChain({ primary: fish, fallback: groq });
}
