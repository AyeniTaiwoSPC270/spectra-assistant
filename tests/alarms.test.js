import test from "node:test";
import assert from "node:assert/strict";
import { escalationSteps, nextRing, snoozeRing, validateAlarm } from "../lib/spectra/alarms.js";

const TZ = "Africa/Lagos"; // UTC+1, no daylight saving
const at = (y, m, d, hh, mm) => Date.UTC(y, m - 1, d, hh - 1, mm); // a Lagos wall-clock time as a timestamp

test("a one-off alarm rings at the next 05:30, today if it is still ahead and tomorrow if not", () => {
  const alarm = { time: "05:30", repeat: "once", timezone: TZ };
  assert.equal(nextRing(alarm, at(2026, 12, 10, 4, 0)), at(2026, 12, 10, 5, 30));
  assert.equal(nextRing(alarm, at(2026, 12, 10, 6, 0)), at(2026, 12, 11, 5, 30));
  assert.equal(nextRing(alarm, at(2026, 12, 10, 5, 30)), at(2026, 12, 11, 5, 30), "the exact minute has gone");
});

test("daily, weekday and custom-day repeats pick the right next day", () => {
  const friday = at(2026, 12, 11, 6, 0); // 11 December 2026 is a Friday
  assert.equal(nextRing({ time: "06:00", repeat: "daily", timezone: TZ }, at(2026, 12, 11, 6, 1)), at(2026, 12, 12, 6, 0));
  assert.equal(nextRing({ time: "06:00", repeat: "weekdays", timezone: TZ }, friday + 60_000), at(2026, 12, 14, 6, 0), "Friday to Monday");
  assert.equal(nextRing({ time: "06:00", repeat: [0, 3], timezone: TZ }, friday), at(2026, 12, 13, 6, 0), "Sunday is the next of Sun and Wed");
});

test("snoozing moves the ring by the snooze minutes and counts the snoozes", () => {
  const first = snoozeRing({ ringAt: 1000, snoozeCount: 0 }, 1000, 9);
  assert.deepEqual(first, { ringAt: 1000 + 9 * 60_000, snoozeCount: 1 });
  assert.equal(snoozeRing(first, first.ringAt, 9).snoozeCount, 2);
});

test("an alarm is validated: time, repeat and label length", () => {
  assert.equal(validateAlarm({ time: "25:00", repeat: "once" }).ok, false);
  assert.equal(validateAlarm({ time: "07:05", repeat: "sometimes" }).ok, false);
  assert.equal(validateAlarm({ time: "07:05", repeat: "daily", label: "x".repeat(200) }).ok, false);
  assert.equal(validateAlarm({ time: "07:05", repeat: [1, 2], label: "Gym" }).ok, true);
});

test("escalation runs in order: ring again, message the owner, then each authorised contact one by one", () => {
  const alarm = {
    escalation: {
      ringAgainAfterMin: 2,
      messageOwnerAfterMin: 5,
      contacts: [
        { name: "Mum", authorised: true, afterMin: 10, action: "call" },
        { name: "Roommate", authorised: false, afterMin: 12, action: "message" },
        { name: "Tolu", authorised: true, afterMin: 15, action: "message" },
      ],
    },
  };
  const steps = escalationSteps(alarm, 1_000_000);
  assert.deepEqual(
    steps.map((step) => [step.type, step.target ?? null, step.at - 1_000_000]),
    [
      ["ring_again", null, 120_000],
      ["message_owner", null, 300_000],
      ["contact", "Mum", 600_000],
      ["contact", "Tolu", 900_000],
    ],
  );
  assert.ok(!steps.some((step) => step.target === "Roommate"), "a contact who is not pre-authorised is never contacted");
});

test("an alarm with no escalation configured still rings again and then tells the owner, and contacts nobody", () => {
  const steps = escalationSteps({}, 0);
  assert.deepEqual(steps.map((step) => step.type), ["ring_again", "message_owner"]);
});
