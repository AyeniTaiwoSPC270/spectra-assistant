/**
 * The QR image that links a new WhatsApp device, rendered on this host.
 *
 * The QR payload is a short-lived credential: anyone who scans it while it is
 * live is attached to the number. So it is drawn locally with `qrcode` and sent
 * as bytes over the transport that already works. It is never handed to a
 * third-party image service, and never written to disk or to the audit log.
 */
import QRCode from "qrcode";

const MAX_PAYLOAD = 2_048;

export class QrError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "QrError";
    this.code = code;
  }
}

/** Resolve anything QR-ish (a string, or the object Baileys hands over) to its payload. */
export function qrPayload(value) {
  const text = typeof value === "string" ? value : typeof value?.toString === "function" ? String(value) : "";
  const trimmed = text.trim();
  if (!trimmed) throw new QrError("QR_EMPTY", "WhatsApp sent an empty code");
  if (trimmed.length > MAX_PAYLOAD) throw new QrError("QR_TOO_LONG", "WhatsApp sent an unusable code");
  return trimmed;
}

/**
 * A PNG sized to survive being photographed off a phone screen. "M" is the
 * middle error-correction level: the highest that still keeps the image small
 * enough for a chat bubble.
 */
export async function renderQrPng(value, { width = 720, margin = 2 } = {}) {
  const payload = qrPayload(value);
  try {
    const png = await QRCode.toBuffer(payload, {
      type: "png",
      errorCorrectionLevel: "M",
      width: Math.min(Math.max(Math.round(width), 240), 1_200),
      margin: Math.min(Math.max(Math.round(margin), 0), 8),
    });
    if (!Buffer.isBuffer(png) || png.length < 100) throw new QrError("QR_RENDER_FAILED", "The code came out blank");
    return png;
  } catch (error) {
    if (error instanceof QrError) throw error;
    throw new QrError("QR_RENDER_FAILED", "The code could not be drawn");
  }
}
