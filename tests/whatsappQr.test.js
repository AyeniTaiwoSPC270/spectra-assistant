import test from "node:test";
import assert from "node:assert/strict";
import { QrError, qrPayload, renderQrPng } from "../lib/spectra/whatsappQr.js";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// The shape WhatsApp's linked-device payloads actually have.
const REF = "2@AbCdEfGhIjKlMnOpQrStUvWxYz1234567890abcdefghij,ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=";

test("the QR payload is drawn as a real PNG, on this host", async () => {
  const png = await renderQrPng(REF);
  assert.ok(Buffer.isBuffer(png));
  assert.deepEqual(png.subarray(0, 8), PNG_SIGNATURE);
  assert.ok(png.length > 500, `expected a full image, got ${png.length} bytes`);
});

test("a second rotation draws a different image", async () => {
  const first = await renderQrPng(REF);
  const second = await renderQrPng(REF.replace("AbCd", "ZaZa"));
  assert.notDeepEqual(first, second);
});

test("an empty or unusable payload is refused rather than drawn", () => {
  assert.throws(
    () => qrPayload(""),
    (error) => error instanceof QrError && error.code === "QR_EMPTY",
  );
  assert.throws(
    () => qrPayload("   "),
    (error) => error.code === "QR_EMPTY",
  );
  assert.throws(
    () => qrPayload(undefined),
    (error) => error.code === "QR_EMPTY",
  );
  assert.throws(
    () => qrPayload("x".repeat(3_000)),
    (error) => error.code === "QR_TOO_LONG",
  );
});

test("the payload is trimmed and kept verbatim, since every character is part of the link", async () => {
  assert.equal(qrPayload(`  ${REF}\n`), REF);
  await assert.rejects(renderQrPng(""), (error) => error.code === "QR_EMPTY");
});
