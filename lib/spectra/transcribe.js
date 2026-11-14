import { z } from "zod";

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

export function createTranscriber({ env = process.env, fetchImpl = fetch } = {}) {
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
      return {
        ok: true,
        text,
        language: String(payload?.language || language || ""),
        durationSeconds: Number(payload?.duration) || null,
        model,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { transcribe, model, enabled: true };
}
