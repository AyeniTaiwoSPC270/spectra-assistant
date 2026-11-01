import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const MAX_TEXT_LENGTH = 8000;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MPEG1_LAYER3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_LAYER3_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

export class TtsProviderError extends Error {
  constructor(code, status = null) {
    super("Speech generation failed.");
    this.name = "TtsProviderError";
    this.code = code;
    this.status = status;
  }
}

export function estimateMp3DurationMs(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  let offset = 0;
  if (buffer.toString("ascii", 0, 3) === "ID3" && buffer.length >= 10) {
    const size =
      (buffer[6] & 0x7f) * 0x200000 + (buffer[7] & 0x7f) * 0x4000 + (buffer[8] & 0x7f) * 0x80 + (buffer[9] & 0x7f);
    offset = 10 + size;
  }
  let durationSeconds = 0;
  while (offset + 4 <= buffer.length) {
    const header = buffer.readUInt32BE(offset);
    if ((header & 0xffe00000) >>> 0 !== 0xffe00000) {
      offset += 1;
      continue;
    }
    const version = (header >>> 19) & 0x3;
    const layer = (header >>> 17) & 0x3;
    const bitrateIndex = (header >>> 12) & 0xf;
    const sampleRateIndex = (header >>> 10) & 0x3;
    if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) {
      offset += 1;
      continue;
    }
    const baseSampleRates = [44100, 48000, 32000];
    const divisor = version === 3 ? 1 : version === 2 ? 2 : 4;
    const sampleRate = baseSampleRates[sampleRateIndex] / divisor;
    const bitrates = version === 3 ? MPEG1_LAYER3_BITRATES : MPEG2_LAYER3_BITRATES;
    const bitrate = bitrates[bitrateIndex] * 1000;
    const padding = (header >>> 9) & 1;
    const frameLength = Math.floor(((version === 3 ? 144 : 72) * bitrate) / sampleRate) + padding;
    if (frameLength < 4 || offset + frameLength > buffer.length) {
      offset += 1;
      continue;
    }
    durationSeconds += (version === 3 ? 1152 : 576) / sampleRate;
    offset += frameLength;
  }
  return durationSeconds ? Math.round(durationSeconds * 1000) : null;
}

async function readBoundedAudio(response) {
  const declaredLength = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_BYTES)
    throw new TtsProviderError("TTS_AUDIO_SIZE_INVALID");
  if (typeof response.body?.getReader !== "function") {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_AUDIO_BYTES) throw new TtsProviderError("TTS_AUDIO_SIZE_INVALID");
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_AUDIO_BYTES) {
        await reader.cancel();
        throw new TtsProviderError("TTS_AUDIO_SIZE_INVALID");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function voiceSettings(emotion) {
  const intensity = Number(emotion?.intensity);
  if (!Number.isFinite(intensity)) return undefined;
  const bounded = Math.max(0, Math.min(1, intensity));
  const style = emotion?.label === "neutral" ? 0 : bounded;
  return { stability: 0.7 - style * 0.2, similarity_boost: 0.75, style, use_speaker_boost: true };
}

export function createElevenLabsTts({
  env = process.env,
  fetchImpl = fetch,
  audioRoot = path.resolve(process.cwd(), "data/audio"),
} = {}) {
  return {
    async synthesize({ text, voice, emotion, signal } = {}) {
      const apiKey = String(env.ELEVENLABS_API_KEY || "").trim();
      const voiceId = String(voice || env.ELEVENLABS_VOICE_ID || "").trim();
      if (!apiKey || !voiceId) throw new TtsProviderError("TTS_NOT_CONFIGURED");
      if (typeof text !== "string" || !text.trim() || text.length > MAX_TEXT_LENGTH)
        throw new TtsProviderError("INVALID_TTS_TEXT");
      const outputFormat = String(env.ELEVENLABS_OUTPUT_FORMAT || "mp3_44100_128").trim();
      if (!/^mp3_[0-9]+_[0-9]+$/.test(outputFormat)) throw new TtsProviderError("TTS_UNSUPPORTED_FORMAT");
      const timeoutMs = Math.max(
        1000,
        Math.min(30_000, Number.parseInt(env.SPECTRA_TTS_TIMEOUT_MS || "8000", 10) || 8000),
      );
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${encodeURIComponent(outputFormat)}`;
      let response;
      try {
        const body = { text: text.trim() };
        if (env.ELEVENLABS_MODEL_ID) body.model_id = String(env.ELEVENLABS_MODEL_ID).trim();
        const settings = voiceSettings(emotion);
        if (settings) body.voice_settings = settings;
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "xi-api-key": apiKey, "content-type": "application/json", accept: "audio/mpeg" },
          body: JSON.stringify(body),
          signal: requestSignal,
        });
      } catch (error) {
        throw new TtsProviderError(
          error?.name === "TimeoutError" || error?.name === "AbortError" ? "TTS_TIMEOUT" : "TTS_NETWORK_ERROR",
        );
      }
      if (!response.ok) throw new TtsProviderError("TTS_UPSTREAM_ERROR", response.status);
      const contentType = response.headers?.get?.("content-type");
      if (contentType && !contentType.toLowerCase().startsWith("audio/"))
        throw new TtsProviderError("TTS_INVALID_RESPONSE", response.status);
      let audio;
      try {
        audio = await readBoundedAudio(response);
      } catch (error) {
        if (error instanceof TtsProviderError) throw error;
        throw new TtsProviderError("TTS_INVALID_RESPONSE");
      }
      if (!audio.length || audio.length > MAX_AUDIO_BYTES) throw new TtsProviderError("TTS_AUDIO_SIZE_INVALID");
      const filename = `${randomUUID()}.mp3`;
      const audioPath = path.resolve(audioRoot, filename);
      await mkdir(path.dirname(audioPath), { recursive: true });
      await writeFile(audioPath, audio, { mode: 0o600, flag: "wx" });
      return {
        audioPath,
        fileName: filename,
        durationMs: estimateMp3DurationMs(audio),
        mimetype: "audio/mpeg",
        visemes: null,
      };
    },
  };
}
