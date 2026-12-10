import test from "node:test";
import assert from "node:assert/strict";
import {
  APPROVAL_PARK_MS,
  APPROVAL_REMIND_FIRST_MS,
  APPROVAL_REMIND_REPEAT_MS,
  JOB_LIMITS,
  approvalNag,
  clampJobMinutes,
  spendLevel,
  stepFailureAction,
} from "../lib/spectra/jobPolicy.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

test("work jobs may run 48 hours and watches 14 days, and nothing longer", () => {
  assert.equal(JOB_LIMITS.workMinutes, 48 * 60);
  assert.equal(JOB_LIMITS.watchMinutes, 14 * 24 * 60);
  assert.equal(clampJobMinutes(10_000, "work"), 2880);
  assert.equal(clampJobMinutes(30_000, "watch"), 20_160);
  assert.equal(clampJobMinutes(99_999, "watch"), 20_160);
  assert.equal(clampJobMinutes(0, "work"), 1);
  assert.equal(clampJobMinutes("nonsense", "work"), 30, "a bad value falls back to the default");
});

test("spend is fine below 80 percent, warns from 80 and pauses at 100", () => {
  assert.equal(spendLevel(0.39, 0.5), "ok");
  assert.equal(spendLevel(0.4, 0.5), "warn");
  assert.equal(spendLevel(0.499, 0.5), "warn");
  assert.equal(spendLevel(0.5, 0.5), "pause");
  assert.equal(spendLevel(9, 0.5), "pause");
  assert.equal(spendLevel(1, 0), "ok", "a missing ceiling is not a reason to pause here; runs always carry one");
});

test("a waiting approval is left alone for an hour, then reminded, then daily, then parked at 24 hours", () => {
  const since = 1_000_000;
  assert.equal(approvalNag({ waitingSince: since, lastReminderAt: null, now: since + 59 * 60_000 }), null);
  assert.equal(approvalNag({ waitingSince: since, lastReminderAt: null, now: since + APPROVAL_REMIND_FIRST_MS }), "remind");
  assert.equal(
    approvalNag({ waitingSince: since, lastReminderAt: since + HOUR, now: since + 5 * HOUR }),
    null,
    "one reminder an hour in is not repeated for a day",
  );
  assert.equal(approvalNag({ waitingSince: since, lastReminderAt: since + HOUR, now: since + APPROVAL_PARK_MS }), "park");
  assert.equal(approvalNag({ waitingSince: since, lastReminderAt: null, now: since + 30 * DAY }), "park");
  // Once parked it is not parked again; the daily reminder carries on.
  const parkedAt = since + APPROVAL_PARK_MS;
  assert.equal(approvalNag({ waitingSince: since, lastReminderAt: parkedAt, parked: true, now: parkedAt + 2 * HOUR }), null);
  assert.equal(approvalNag({ waitingSince: since, lastReminderAt: parkedAt, parked: true, now: parkedAt + DAY }), "remind");
});

test("a step is retried once with a changed approach, and a second failure pauses and asks", () => {
  assert.deepEqual(stepFailureAction({ attempts: 1 }), { action: "retry", changeApproach: true });
  assert.deepEqual(stepFailureAction({ attempts: 2 }), { action: "pause_and_ask" });
  assert.deepEqual(stepFailureAction({ attempts: 5 }), { action: "pause_and_ask" });
  assert.deepEqual(stepFailureAction({ attempts: 0 }), { action: "retry", changeApproach: true });
});
