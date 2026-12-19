import test from "node:test";
import assert from "node:assert/strict";
import { INDICATOR_SCRIPT } from "../pc-helper/indicator.js";

test("the status window is a form that never takes focus when it shows", () => {
  assert.match(INDICATOR_SCRIPT, /SpectraNoFocusForm/);
  assert.match(INDICATOR_SCRIPT, /ShowWithoutActivation/);
  assert.match(INDICATOR_SCRIPT, /0x08000000/);
  assert.match(INDICATOR_SCRIPT, /New-Object SpectraNoFocusForm/);
  assert.doesNotMatch(INDICATOR_SCRIPT, /New-Object System\.Windows\.Forms\.Form/);
});

test("the Stop button still posts the session stop to the helper", () => {
  assert.match(INDICATOR_SCRIPT, /\/session/);
  assert.match(INDICATOR_SCRIPT, /\{"action":"stop"\}/);
});
