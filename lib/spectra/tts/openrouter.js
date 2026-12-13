import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { estimateMp3DurationMs } from "./elevenlabs.js";
import { recordModelCall } from "../modelUsage.js";

/**
 * A second free voice, through OpenRouter's OpenAI-compatible speech endpoint.
 *
 * Groq's free tier is the primary voice, but it runs out of quota and when it
 * does she can only apologise. This exists so a spoken reply still happens on
 * that day: same request shape as Groq, different free model. It is deliberately
 * never the primary — the voice should not change from message to message.
 */

export class TtsProviderError extends Error {
  constructor(code, status = null) {
    super(code);
    this.name = "TtsProviderError";
    this.code = code;
    this.status = status;
  }
}

const ENDPOINT = "https://openrouter.ai/api/v1/audio/speech";
const DEFAULT_MODEL = "fish-audio/s2.1-pro-free:free";
const DEFAULT_VOICE = "alloy";
const MAX_TEXT_LENGTH = 1200;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

export const OPENROUTER_TTS_MODEL = DEFAULT_MODEL;

export function createOpenRouterTts({ env = process.env, fetchImpl = fetch, audioRoot, db = null } = {}) {
  const apiKey = String(env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) return null;
  const root = audioRoot || path.resolve(process.cwd(), "data/audio");

  const model = () => String(env.OPENROUTER_TTS_MODEL || "").trim() || DEFAULT_MODEL;
  // What was spoken is counted in characters; the model is free, so its cost is zero.
  async function synthesizeCounted(args = {}) {
    try {
      const spoken = await synthesize(args);
      recordModelCall(db, { route: model(), result: { costUsd: 0 }, chars: String(args.text || "").trim().length, env });
      return spoken;
    } catch (error) {
      if (error?.code !== "INVALID_TTS_TEXT") recordModelCall(db, { route: model(), ok: false, env });
      throw error;
    }
  }

  async function synthesize({ text, voice, signal } = {}) {
    {
      if (typeof text !== "string" || !text.trim() || text.length > MAX_TEXT_LENGTH)
        throw new TtsProviderError("INVALID_TTS_TEXT");
      const model = String(env.OPENROUTER_TTS_MODEL || "").trim() || DEFAULT_MODEL;
      const chosenVoice = String(voice || env.OPENROUTER_TTS_VOICE || "").trim() || DEFAULT_VOICE;
      const timeoutMs = Math.max(
        1000,
        Math.min(60_000, Number.parseInt(env.SPECTRA_TTS_TIMEOUT_MS || "12000", 10) || 12000),
      );
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

      let response;
      try {
        response = await fetchImpl(ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model, voice: chosenVoice, input: text.trim(), response_format: "mp3" }),
          signal: requestSignal,
        });
      } catch (error) {
        throw new TtsProviderError(
          error?.name === "TimeoutError" || error?.name === "AbortError" ? "TTS_TIMEOUT" : "TTS_NETWORK_ERROR",
        );
      }
      if (response.status === 401 || response.status === 403) throw new TtsProviderError("TTS_UNAUTHORIZED", response.status);
      if (response.status === 429 || response.status === 402) throw new TtsProviderError("TTS_QUOTA", response.status);
      if (!response.ok) throw new TtsProviderError("TTS_UPSTREAM_ERROR", response.status);

      let audio;
      try {
        audio = Buffer.from(await response.arrayBuffer());
      } catch {
        throw new TtsProviderError("TTS_INVALID_RESPONSE", response.status);
      }
      if (!audio.length || audio.length > MAX_AUDIO_BYTES) throw new TtsProviderError("TTS_AUDIO_SIZE_INVALID");

      const filename = `${randomUUID()}.mp3`;
      const audioPath = path.resolve(root, filename);
      await mkdir(path.dirname(audioPath), { recursive: true });
      await writeFile(audioPath, audio, { mode: 0o600, flag: "wx" });
      return {
        audioPath,
        fileName: filename,
        durationMs: estimateMp3DurationMs(audio),
        mimetype: "audio/mpeg",
        visemes: null,
        model,
        voice: chosenVoice,
      };
    }
  }

  return { name: "openrouter", synthesize: synthesizeCounted };
}
