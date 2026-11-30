import test from "node:test";
import assert from "node:assert/strict";
import {
  createOpenWatchdog,
  createReconnectBackoff,
  requiresManualWhatsAppRelink,
} from "../lib/spectra/reconnect.js";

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

test("only a removed device requires manual re-link", () => {
  assert.equal(requiresManualWhatsAppRelink(401), true);
  assert.equal(requiresManualWhatsAppRelink(403), true);
  // 500 is Baileys' fallback for an unrecognised stream error; the session is still
  // worth retrying, because the same credentials reconnect on the next attempt.
  assert.equal(requiresManualWhatsAppRelink(500), false);
  assert.equal(requiresManualWhatsAppRelink(408), false);
  assert.equal(requiresManualWhatsAppRelink(undefined), false);
});

test("a socket that never opens is rebuilt instead of hanging forever", () => {
  const armed = [];
  let fired = null;
  const watchdog = createOpenWatchdog({
    timeoutMs: 5000,
    setTimer: (fn, ms) => {
      armed.push(ms);
      fired = fn;
      return { unref() {} };
    },
    clearTimer: () => {
      fired = null;
    },
  });
  let timeouts = 0;
  const watched = createOpenWatchdog({
    timeoutMs: 5000,
    onTimeout: () => {
      timeouts += 1;
    },
    setTimer: (fn) => {
      fired = fn;
      return { unref() {} };
    },
    clearTimer: () => {
      fired = null;
    },
  });
  watchdog.arm();
  assert.deepEqual(armed, [5000]);
  assert.equal(watchdog.armed, true);
  watchdog.disarm();
  assert.equal(watchdog.armed, false);

  watched.arm();
  assert.equal(watched.armed, true);
  fired();
  assert.equal(timeouts, 1);
  assert.equal(watched.armed, false, "a fired watchdog waits to be armed again");
});

test("a throwing watchdog callback does not escape", () => {
  let fired = null;
  const watched = createOpenWatchdog({
    setTimer: (fn) => {
      fired = fn;
      return { unref() {} };
    },
    clearTimer: () => {},
    onTimeout: () => {
      throw new Error("rebuild failed");
    },
  });
  watched.arm();
  assert.doesNotThrow(() => fired());
});
