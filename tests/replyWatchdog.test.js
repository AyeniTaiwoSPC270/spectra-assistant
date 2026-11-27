import test from "node:test";
import assert from "node:assert/strict";
import { createReplyWatchdog } from "../lib/spectra/replyWatchdog.js";

function manualTimer() {
  let fire = null;
  let cleared = 0;
  return {
    setTimer: (fn) => {
      fire = fn;
      return 7;
    },
    clearTimer: () => {
      cleared += 1;
    },
    fire: () => fire?.(),
    get cleared() {
      return cleared;
    },
  };
}

test("a late reply sends one status line, never two", () => {
  const timer = manualTimer();
  let statuses = 0;
  createReplyWatchdog({ afterMs: 90_000, onLate: () => (statuses += 1), ...timer });
  timer.fire();
  timer.fire();
  assert.equal(statuses, 1);
});

test("a reply that lands in time cancels the status", () => {
  const timer = manualTimer();
  let statuses = 0;
  const watchdog = createReplyWatchdog({ afterMs: 90_000, onLate: () => (statuses += 1), ...timer });
  watchdog.cancel();
  timer.fire();
  assert.equal(statuses, 0);
  assert.equal(timer.cleared, 1);
});

test("a status that fails to send does not throw into the turn", () => {
  const timer = manualTimer();
  createReplyWatchdog({
    afterMs: 90_000,
    onLate: () => {
      throw new Error("transport down");
    },
    ...timer,
  });
  assert.doesNotThrow(() => timer.fire());
});
