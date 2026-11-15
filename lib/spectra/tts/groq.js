import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Groq Orpheus text-to-speech. Free tier, OpenAI-compatible speech endpoint.
 *
 * Used only when the owner asks for a spoken reply, which the owner layer gates
 * on the speak_reply action — never for every message.
 */

export class TtsProviderError extends Error {
  constructor(code, status = null) {
    super(code);
    this.name = "TtsProviderError";
    this.code = code;
    this.status = status;
  }
}

const MAX_TEXT_LENGTH = 1200;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const DEFAULT_MODEL = "canopylabs/orpheus-v1-english";
const DEFAULT_VOICE = "autumn";
const MAX_QUOTA_RETRIES = 2;
const MAX_RETRY_WAIT_MS = 15_000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Groq's 429 is a moving rate limit that clears in seconds, so wait and retry. */
function retryDelayMs(response, attempt) {
  const header = response?.headers?.get?.("retry-after");
  const seconds = Number.parseFloat(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(MAX_RETRY_WAIT_MS, Math.round(seconds * 1000));
  return Math.min(MAX_RETRY_WAIT_MS, 2000 * 2 ** attempt);
}

/** WAV duration from the byte rate in the header, or null if it isn't a WAV. */
export function wavDurationMs(buffer) {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") return null;
  const byteRate = buffer.readUInt32LE(28);
  if (!byteRate) return null;
  return Math.round(((buffer.length - 44) / byteRate) * 1000);
}

export function createGroqTts({
  env = process.env,
  fetchImpl = fetch,
  audioRoot = path.resolve(process.cwd(), "data/audio"),
  wait = sleep,
} = {}) {
  return {
    name: "groq",
    async synthesize({ text, voice, signal } = {}) {
      const apiKey = String(env.GROQ_API_KEY || "").trim();
      if (!apiKey) throw new TtsProviderError("TTS_NOT_CONFIGURED");
      if (typeof text !== "string" || !text.trim() || text.length > MAX_TEXT_LENGTH)
        throw new TtsProviderError("INVALID_TTS_TEXT");
      const model = String(env.GROQ_TTS_MODEL || "").trim() || DEFAULT_MODEL;
      const chosenVoice = String(voice || env.GROQ_TTS_VOICE || "").trim() || DEFAULT_VOICE;
      const timeoutMs = Math.max(
        1000,
        Math.min(30_000, Number.parseInt(env.SPECTRA_TTS_TIMEOUT_MS || "12000", 10) || 12000),
      );
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

      let response;
      for (let attempt = 0; ; attempt += 1) {
        try {
          response = await fetchImpl("https://api.groq.com/openai/v1/audio/speech", {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
            body: JSON.stringify({ model, voice: chosenVoice, input: text.trim(), response_format: "wav" }),
            signal: requestSignal,
          });
        } catch (error) {
          throw new TtsProviderError(
            error?.name === "TimeoutError" || error?.name === "AbortError" ? "TTS_TIMEOUT" : "TTS_NETWORK_ERROR",
          );
        }
        if (response.status === 401 || response.status === 403)
          throw new TtsProviderError("TTS_UNAUTHORIZED", response.status);
        if (response.status === 429) {
          if (attempt >= MAX_QUOTA_RETRIES) throw new TtsProviderError("TTS_QUOTA", response.status);
          await wait(retryDelayMs(response, attempt));
          continue;
        }
        if (!response.ok) throw new TtsProviderError("TTS_UPSTREAM_ERROR", response.status);
        break;
      }

      let audio;
      try {
        audio = Buffer.from(await response.arrayBuffer());
      } catch {
        throw new TtsProviderError("TTS_INVALID_RESPONSE", response.status);
      }
      if (!audio.length || audio.length > MAX_AUDIO_BYTES) throw new TtsProviderError("TTS_AUDIO_SIZE_INVALID");

      const filename = `${randomUUID()}.wav`;
      const audioPath = path.resolve(audioRoot, filename);
      await mkdir(path.dirname(audioPath), { recursive: true });
      await writeFile(audioPath, audio, { mode: 0o600, flag: "wx" });
      return {
        audioPath,
        fileName: filename,
        durationMs: wavDurationMs(audio),
        mimetype: "audio/wav",
        visemes: null,
        model,
        voice: chosenVoice,
      };
    },
  };
}
