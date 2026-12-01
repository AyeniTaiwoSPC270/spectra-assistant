import { fileTypeFromBuffer } from "file-type";
import { fetchPublic } from "./web.js";

/**
 * Fetch a picture's bytes for a channel that needs a file rather than a URL.
 *
 * WhatsApp cannot be handed an image URL the way Telegram can, so the bytes are
 * downloaded here and checked to actually be an image before anything is
 * attached — a wrong-type attachment is worse than an honest refusal, and a
 * 404 page saved as "photo.jpg" is exactly what checking prevents.
 */

const MAX_BYTES = 12 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

export class ImageBytesError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ImageBytesError";
    this.code = code;
  }
}

const WHATSAPP_IMAGE_TYPES = new Set(["image/jpeg", "image/png"]);

/**
 * WhatsApp shows a picture only as jpeg or png; a webp goes out as an image the
 * phone cannot draw, so it is re-encoded here rather than sent and hoped for.
 * Anything already acceptable is passed straight through, untouched.
 */
export async function toWhatsAppImage(buffer, mimetype, { convert = null } = {}) {
  if (WHATSAPP_IMAGE_TYPES.has(String(mimetype).toLowerCase())) return { buffer, mimetype };
  try {
    const jpeg = convert ? await convert(buffer) : await (await import("sharp")).default(buffer).jpeg({ quality: 88 }).toBuffer();
    return { buffer: jpeg, mimetype: "image/jpeg" };
  } catch {
    // A picture she cannot re-encode is still worth trying as it came.
    return { buffer, mimetype };
  }
}

export async function fetchImageBytes(url, { fetchImpl = fetch, lookup = undefined, maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS } = {}) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url))
    throw new ImageBytesError("IMAGE_URL_INVALID", "That picture has no usable link.");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      // A picture link comes from a search result or a model, so it is checked like any
      // other URL, hop by hop: this fetch used to go wherever the link or a redirect said.
      ({ response } = await fetchPublic(url, {
        fetchImpl,
        ...(lookup ? { lookup } : {}),
        init: { signal: controller.signal },
      }));
    } catch (error) {
      if (error?.code === "URL_NOT_ALLOWED" || error?.code === "TOO_MANY_REDIRECTS" || error?.code === "HOST_NOT_FOUND")
        throw new ImageBytesError("IMAGE_URL_INVALID", "That picture link points somewhere I won't fetch from.");
      if (controller.signal.aborted || error?.name === "AbortError")
        throw new ImageBytesError("IMAGE_FETCH_SLOW", "The picture took too long to download.");
      throw new ImageBytesError("IMAGE_FETCH_FAILED", "I couldn't download that picture.");
    }
    if (!response.ok) throw new ImageBytesError("IMAGE_FETCH_FAILED", `The picture link answered with ${response.status}.`);

    const declared = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes)
      throw new ImageBytesError("IMAGE_TOO_LARGE", "That picture is too large to send.");

    let buffer;
    try {
      buffer = Buffer.from(await response.arrayBuffer());
    } catch {
      throw new ImageBytesError("IMAGE_FETCH_FAILED", "I couldn't read that picture.");
    }
    if (!buffer.length) throw new ImageBytesError("IMAGE_EMPTY", "That picture came back empty.");
    if (buffer.length > maxBytes) throw new ImageBytesError("IMAGE_TOO_LARGE", "That picture is too large to send.");

    const type = await fileTypeFromBuffer(buffer);
    if (!type?.mime?.startsWith("image/"))
      throw new ImageBytesError("IMAGE_NOT_AN_IMAGE", "That link did not turn out to be a picture.");
    return { buffer, mimetype: type.mime };
  } finally {
    clearTimeout(timer);
  }
}
