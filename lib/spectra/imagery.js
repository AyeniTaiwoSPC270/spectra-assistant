import { z } from "zod";

/**
 * Image generation through OpenRouter's image endpoint, uploaded to a public
 * host because Telegram's sendPhoto only accepts http(s) URLs.
 *
 * The default model is a cheap paid Recraft model (~$0.007 an image, inside the
 * monthly cap). IMAGE_MODEL overrides it without a code change, and a retired
 * model produces a plain explanation rather than a silent failure.
 */

const API_BASE = "https://openrouter.ai/api/v1";
const DEFAULT_MODEL = "recraft/recraft-v4.1-flash-v2";
// Catbox keeps the file forever; uguu keeps it a few hours, which is long enough for the
// message to be delivered.
const UPLOAD_HOSTS = [
  { name: "catbox", url: "https://catbox.moe/user/api.php" },
  { name: "uguu", url: "https://uguu.se/upload?output=text" },
];
const TIMEOUT_MS = 120_000;
const MAX_BYTES = 12 * 1024 * 1024;

export class ImageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ImageError";
    this.code = code;
  }
}

const imageSchema = z
  .object({
    prompt: z.string().trim().min(2).max(1200),
    aspect: z.enum(["square", "portrait", "landscape"]).optional(),
  })
  .strict();

const ASPECT_RATIOS = {
  square: "1:1",
  portrait: "3:4",
  landscape: "4:3",
};

export const imageToolDefinitions = [
  {
    type: "function",
    function: {
      name: "generate_image",
      description:
        "Create a new picture from a description. Use when he asks for something drawn, designed or invented — not for finding existing photos.",
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "What the picture should show, described concretely." },
          aspect: {
            type: "string",
            enum: ["square", "portrait", "landscape"],
            description: "Shape of the image, square by default.",
          },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
    },
  },
];

export function createImageTools({ env = process.env, db = null, fetchImpl = fetch, now = Date.now, timezone, keep = null } = {}) {
  const apiKey = String(env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) return null;

  const model = String(env.IMAGE_MODEL || "").trim() || DEFAULT_MODEL;
  // Read on every use, so a cap changed in a conversation applies without a restart.
  const capOf = () => Number(env.IMAGE_MONTHLY_CAP) || 60;
  const localZone = timezone || env.TIMEZONE || "Africa/Lagos";

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // Losing an audit row must not lose a picture.
    }
  }

  function monthKey() {
    const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: localZone, year: "numeric", month: "2-digit" })
      .format(new Date(Number(now())))
      .replace("-", "");
    return `images:${stamp}`;
  }

  function usedThisMonth() {
    if (!db) return 0;
    try {
      return Number(db.prepare("SELECT value FROM state WHERE key = ?").get(monthKey())?.value) || 0;
    } catch {
      return 0;
    }
  }

  function reserve() {
    const used = usedThisMonth();
    const cap = capOf();
    if (used >= cap)
      throw new ImageError("IMAGE_CAP", `I've made ${cap} pictures this month, so I'm holding off until next month.`);
    if (db) {
      try {
        db.prepare(
          "INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        ).run(monthKey(), String(used + 1));
      } catch {
        // Counting is best effort; the provider's own limits still apply.
      }
    }
  }

  async function generate(prompt, aspect) {
    reserve();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      let response;
      try {
        response = await fetchImpl(`${API_BASE}/images`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            ...(env.OPENROUTER_REFERER ? { "HTTP-Referer": env.OPENROUTER_REFERER } : {}),
            ...(env.OPENROUTER_TITLE ? { "X-OpenRouter-Title": env.OPENROUTER_TITLE } : {}),
          },
          body: JSON.stringify({
            model,
            prompt,
            ...(aspect ? { image_config: { aspect_ratio: ASPECT_RATIOS[aspect] } } : {}),
          }),
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError")
          throw new ImageError("IMAGE_SLOW", "That picture took too long to make.");
        throw new ImageError("IMAGE_UNREACHABLE", "I couldn't reach the image service.");
      }
      if (response.status === 402) throw new ImageError("IMAGE_BILLING", "The image account is out of credit.");
      if (response.status === 404) {
        audit("image_failed", { code: "MODEL_GONE", model });
        throw new ImageError(
          "IMAGE_MODEL_GONE",
          "The configured image model is unavailable. Set IMAGE_MODEL to a current model.",
        );
      }
      if (!response.ok) {
        audit("image_failed", { code: `HTTP_${response.status}`, model });
        throw new ImageError("IMAGE_FAILED", `The image service answered with HTTP ${response.status}.`);
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new ImageError("IMAGE_PAYLOAD", "The image service returned something unreadable.");
      }
      const item = payload?.data?.[0];
      const base64 = item?.b64_json || (item?.url?.startsWith("data:") ? item.url.split(",")[1] : "");
      if (!base64) throw new ImageError("IMAGE_EMPTY", "That request came back without a picture.");
      return {
        buffer: Buffer.from(base64, "base64"),
        mediaType: item?.media_type || "image/png",
        usage: payload?.usage,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Telegram needs a real URL, so the bytes are hosted somewhere public first.
   * Catbox goes quiet (an empty 200) from this server often enough that a second host
   * is tried before she gives up — a picture she already made must not be lost.
   */
  async function uploadTo(host, buffer, mediaType, extension) {
    const form = new FormData();
    const blob = new Blob([buffer], { type: mediaType });
    if (host.name === "catbox") {
      form.append("reqtype", "fileupload");
      form.append("fileToUpload", blob, `spectra.${extension}`);
    } else {
      form.append("files[]", blob, `spectra.${extension}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await fetchImpl(host.url, { method: "POST", body: form, signal: controller.signal });
      const text = (await response.text()).trim();
      if (!response.ok || !/^https?:\/\//i.test(text)) throw new Error(`${host.name} refused the upload`);
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  async function upload(buffer, mediaType) {
    const extension = mediaType.includes("jpeg") ? "jpg" : mediaType.includes("webp") ? "webp" : "png";
    const failures = [];
    for (const host of UPLOAD_HOSTS) {
      try {
        const url = await uploadTo(host, buffer, mediaType, extension);
        if (host.name !== "catbox") audit("image_hosted_elsewhere", { host: host.name });
        return url;
      } catch (error) {
        failures.push(`${host.name}: ${error?.message || "failed"}`);
      }
    }
    audit("image_upload_failed", { hosts: failures.join("; ").slice(0, 300) });
    throw new ImageError("IMAGE_UPLOAD_FAILED", "I made the picture but no host would take it to send it.");
  }

  async function generateImage(args) {
    const { prompt, aspect } = imageSchema.parse(args);
    const started = Date.now();
    const { buffer, mediaType } = await generate(prompt, aspect);
    if (buffer.length > MAX_BYTES) throw new ImageError("IMAGE_TOO_LARGE", "That picture came out too large to send.");
    // Kept on this machine as soon as it exists, so he can ask for it again whether or not a host took it.
    let localFileId = null;
    try {
      localFileId = keep?.({
        buffer,
        name: `spectra-${new Date(Number(now())).toISOString().slice(0, 10)}-${prompt.slice(0, 30).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "picture"}.${mediaType.includes("jpeg") ? "jpg" : mediaType.includes("webp") ? "webp" : "png"}`,
        mime: mediaType,
        summary: prompt,
      });
    } catch {
      // A copy that could not be kept never costs him the picture.
    }
    let imageUrl = null;
    try {
      imageUrl = await upload(buffer, mediaType);
    } catch (error) {
      // With her own copy kept, a host that would not take the upload is not a lost picture.
      if (!localFileId) throw error;
    }
    audit("image_generated", { prompt: prompt.slice(0, 160), model, bytes: buffer.length, ms: Date.now() - started });
    return {
      ok: true,
      ...(imageUrl ? { imageUrl, images: [{ imageUrl, title: prompt.slice(0, 120) }] } : { images: [] }),
      ...(localFileId ? { localFileId } : {}),
      text: `Picture — ${prompt.slice(0, 160)}\nThe image is attached.`,
    };
  }

  return {
    toolDefinitions: imageToolDefinitions,
    handles: (name) => name === "generate_image",
    model,
    imagesThisMonth: () => ({ used: usedThisMonth(), cap: capOf() }),
    async execute(name, args) {
      if (name !== "generate_image")
        return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await generateImage(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof ImageError) return { ok: false, code: error.code, message: error.message };
        return { ok: false, code: "TOOL_FAILED", message: "That tool could not complete safely." };
      }
    },
  };
}
