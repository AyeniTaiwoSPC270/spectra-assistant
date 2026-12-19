import test from "node:test";
import assert from "node:assert/strict";
import { actsOutward, bringsUntrustedText } from "../lib/spectra/taint.js";

// The brain holds an acting call once any earlier result in the turn brought outside text.
const heldAfter = (first, second, args = {}) => bringsUntrustedText(first) && actsOutward(second, args);

test("after pc_do in a turn, pc_approve, a second pc_do and pc_auto are held", () => {
  assert.equal(heldAfter("pc_do", "pc_approve", { id: "pc1", decision: "yes" }), true);
  assert.equal(heldAfter("pc_do", "pc_do", { task: "again" }), true);
  assert.equal(heldAfter("pc_do", "pc_auto", { action: "start", minutes: 30 }), true);
});

test("pc_stop is never held, even after pc_do", () => {
  assert.equal(heldAfter("pc_do", "pc_stop"), false);
  assert.equal(bringsUntrustedText("pc_stop"), false);
});

test("an approval cannot chain into the next step's approval in one turn", () => {
  assert.equal(heldAfter("pc_approve", "pc_approve", { id: "pc2", decision: "yes" }), true);
});
