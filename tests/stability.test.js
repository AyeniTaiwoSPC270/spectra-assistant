import test from "node:test";
import assert from "node:assert/strict";
import { createDropLog, createLagMonitor, formatUptime } from "../lib/spectra/stability.js";

test("a timer that ran late is reported as a stall, a prompt one is not", () => {
  const stalls = [];
  let clock = 0;
  const timers = [];
  const monitor = createLagMonitor({
    intervalMs: 2000,
    thresholdMs: 1500,
    onStall: (info) => stalls.push(info),
    now: () => clock,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return { unref() {} };
    },
    clearTimer: () => {},
  });
  monitor.start();
  clock = 2000; // exactly on time
  timers.shift().fn();
  assert.equal(stalls.length, 0);
  clock = 8000; // six seconds late: the loop was blocked
  timers.shift().fn();
  assert.equal(stalls.length, 1);
  assert.equal(stalls[0].lateMs, 4000);
  monitor.stop();
  assert.equal(monitor.running, false);
});

test("a broken reporter cannot take the monitor down with it", () => {
  let clock = 0;
  const timers = [];
  const monitor = createLagMonitor({
    intervalMs: 1000,
    thresholdMs: 100,
    onStall: () => {
      throw new Error("logging failed");
    },
    now: () => clock,
    setTimer: (fn) => {
      timers.push(fn);
      return { unref() {} };
    },
    clearTimer: () => {},
  });
  monitor.start();
  clock = 5000;
  assert.doesNotThrow(() => timers.shift()());
});

test("drops are counted over the last hour only", () => {
  let clock = Date.UTC(2026, 10, 20, 12, 0, 0);
  const log = createDropLog({ now: () => clock });
  log.record({ status: 500 });
  clock += 10 * 60_000;
  log.record({ status: 500 });
  assert.equal(log.count, 2);
  clock += 55 * 60_000; // the first is now over an hour old, the second is not
  assert.equal(log.count, 1);
  log.record({ status: 428 });
  assert.equal(log.count, 2);
  assert.equal(log.last().status, 428);
  clock += 61 * 60_000; // a quiet hour empties the window
  assert.equal(log.count, 0);
});

test("an uptime reads the way a person says it", () => {
  assert.equal(formatUptime(20_000), "under a minute");
  assert.equal(formatUptime(50 * 60_000), "50m");
  assert.equal(formatUptime((3 * 60 + 12) * 60_000), "3h 12m");
});
