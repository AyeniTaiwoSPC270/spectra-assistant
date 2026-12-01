import test from "node:test";
import assert from "node:assert/strict";
import { localAt, relativeWhen } from "../lib/spectra/timeWords.js";

const MIN = 60_000;
const T = Date.UTC(2027, 5, 1, 6, 31); // 07:31 in Lagos

test("relative time is worked out in code, both ways, without rounding to 'about'", () => {
  assert.equal(relativeWhen(T, T), "now");
  assert.equal(relativeWhen(T, T + MIN), "in 1 minute");
  assert.equal(relativeWhen(T, T + 29 * MIN), "in 29 minutes");
  assert.equal(relativeWhen(T, T + 60 * MIN), "in 1 hour");
  assert.equal(relativeWhen(T, T + 104 * MIN), "in 1 hour 44 minutes");
  assert.equal(relativeWhen(T, T - 40 * MIN), "40 minutes ago");
  assert.equal(relativeWhen(T, T + (26 * 60 + 5) * MIN), "in 1 day 2 hours");
});

test("a time today is a clock time; another day names the day", () => {
  assert.equal(localAt(T + 29 * MIN, "Africa/Lagos", T), "08:00");
  assert.equal(localAt(T + 24 * 60 * MIN, "Africa/Lagos", T), "Wed 2 Jun 07:31");
});
