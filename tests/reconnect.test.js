import test from "node:test";
import assert from "node:assert/strict";
import { createReconnectBackoff, requiresManualWhatsAppRelink } from "../lib/spectra/reconnect.js";

test("WhatsApp reconnect backoff grows exponentially and caps at one minute", () => {
  const backoff = createReconnectBackoff();
  assert.deepEqual(
    [
      backoff.nextDelay(),
      backoff.nextDelay(),
      backoff.nextDelay(),
      backoff.nextDelay(),
      backoff.nextDelay(),
      backoff.nextDelay(),
      backoff.nextDelay(),
    ],
    [1000, 2000, 4000, 8000, 16000, 32000, 60000],
  );
  assert.equal(backoff.nextDelay(), 60_000);
  backoff.reset();
  assert.equal(backoff.nextDelay(), 1000);
});

test("logged-out, forbidden, and bad-session statuses require manual re-link", () => {
  assert.equal(requiresManualWhatsAppRelink(401), true);
  assert.equal(requiresManualWhatsAppRelink(403), true);
  assert.equal(requiresManualWhatsAppRelink(500), true);
  assert.equal(requiresManualWhatsAppRelink(408), false);
  assert.equal(requiresManualWhatsAppRelink(undefined), false);
});
