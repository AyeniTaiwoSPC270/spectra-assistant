import { requestOpenRouterCompletion } from "./providers/openrouter.js";
import { recordModelCall } from "./modelUsage.js";

/**
 * Her eyes.
 *
 * The models she talks with read text only, so a picture or a clip he sends is
 * turned into words first, and those words are what she answers about. It runs on
 * the OpenRouter key she already has, on free vision models, so seeing costs nothing.
 *
 * A video is not always possible: the providers that take one cap it at a few
 * megabytes, so a short clip is sent whole and anything longer falls back to the
 * still frame WhatsApp attaches to it.
 */

const DEFAULT_MODELS = ["nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-26b-a4b-it:free"];
// base64 adds a third to every byte, and the free vision endpoints are strict.
const MAX_BYTES = { image: 8 * 1024 * 1024, video: 6 * 1024 * 1024 };

const ASK = {
  image:
    "Describe this picture in plain, concrete words: what is in it, what is happening, and any text visible in it, quoted exactly. No preamble.",
  video:
    "Describe this clip in plain, concrete words: what is in it, what happens, how it ends, and any text visible in it. No preamble.",
};

export class VisionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VisionError";
    this.code = code;
  }
}

export function createVision({ env = process.env, fetchImpl = fetch, db = null, retryWaitMs = 4000 } = {}) {
  const apiKey = String(env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) return null;
  const models = String(env.SPECTRA_VISION_MODELS || "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
  const chain = models.length ? models : DEFAULT_MODELS;

  async function describe(buffer, { kind = "image", mimetype = "image/jpeg", note = "" } = {}) {
    const type = kind === "video" ? "video" : "image";
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
    if (!bytes.length) throw new VisionError("MEDIA_EMPTY", "That came through empty.");
    if (bytes.length > MAX_BYTES[type])
      throw new VisionError(
        "MEDIA_TOO_LARGE",
        type === "video" ? "That clip is too big for me to watch." : "That picture is too big for me to see.",
      );

    const part =
      type === "video"
        ? { type: "video_url", video_url: { url: `data:${mimetype};base64,${bytes.toString("base64")}` } }
        : { type: "image_url", image_url: { url: `data:${mimetype};base64,${bytes.toString("base64")}` } };
    const ask = [ASK[type], note].filter(Boolean).join(" ");
    const messages = [
      { role: "system", content: "You describe media for someone who cannot see it. Be concrete and brief." },
      { role: "user", content: [{ type: "text", text: ask }, part] },
    ];

    let lastError = null;
    // The free vision models are rate limited in bursts, so when every one of them says
    // so the whole chain gets one more go after a short wait, instead of her saying she
    // cannot see a picture she could have seen four seconds later.
    for (let round = 0; round < 2; round += 1) {
      if (round === 1) {
        if (lastError?.code !== "RATE_LIMITED") break;
        await new Promise((resolve) => setTimeout(resolve, retryWaitMs));
      }
      for (const model of chain) {
        try {
          const result = await requestOpenRouterCompletion({
            model,
            messages,
            maxTokens: 600,
            temperature: 0.2,
            env,
            fetchImpl,
            timeoutMs: 60_000,
          });
          recordModelCall(db, { route: model, result, env });
          const text = String(result?.text || "").trim();
          if (!text) throw new VisionError("MEDIA_EMPTY_DESCRIPTION", "Nothing readable came back from that.");
          return { ok: true, text: text.slice(0, 3000), model: result?.model || model, kind: type };
        } catch (error) {
          if (!(error instanceof VisionError)) recordModelCall(db, { route: model, ok: false, env });
          lastError = error;
        }
      }
    }
    if (lastError instanceof VisionError) throw lastError;
    throw new VisionError(
      String(lastError?.code || "VISION_FAILED").slice(0, 60),
      "I couldn't make that out just now.",
    );
  }

  return { describe, models: chain, enabled: true, maxBytes: { ...MAX_BYTES } };
}
