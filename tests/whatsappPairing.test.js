import assert from "node:assert/strict";
import test from "node:test";
import { existingSessionAction, pairAfterClose } from "../lib/spectra/whatsappPairing.js";

test("515 means the link happened, so the script reconnects instead of giving up", () => {
  assert.equal(pairAfterClose(515), "reconnect");
  assert.equal(pairAfterClose(515, { reconnects: 4 }), "reconnect");
  assert.equal(pairAfterClose(515, { reconnects: 5 }), "give-up");
});

test("every other close is a real failure", () => {
  for (const status of [401, 403, 408, 428, 500, undefined]) {
    assert.equal(pairAfterClose(status), "give-up");
  }
});

test("a linked session is kept; an aborted attempt is cleared", () => {
  assert.equal(existingSessionAction({ registered: true }), "stop");
  // QR linking leaves registered false, so `me` is what proves the device is attached.
  assert.equal(existingSessionAction({ registered: false, me: { id: "2349135302482:3@s.whatsapp.net" } }), "stop");
  assert.equal(existingSessionAction({ registered: false }), "clear");
  assert.equal(existingSessionAction({ registered: false, me: {} }), "clear");
  assert.equal(existingSessionAction({}), "clear");
  assert.equal(existingSessionAction(null), "clear");
});
