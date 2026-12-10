import test from "node:test";
import assert from "node:assert/strict";
import { createAlarmEscalation } from "../lib/spectra/alarmEscalation.js";
import { withAppApi } from "./helpers/appApi.js";

test("the phone's rang and dismissed reports arm and end an escalation, and a bad report is refused", async () => {
  const sent = [];
  const clock = 5_000_000;
  // The runtime is built before the database exists, so it reads the tracker once the run has made it.
  const holder = {};
  await withAppApi(
    async ({ db, post }) => {
      holder.escalation = createAlarmEscalation({ db, now: () => clock, ownerMessage: async (t) => sent.push(t), contactMessage: async () => {} });
      assert.deepEqual(await (await post("/api/app/alarm-events", { alarmId: 4, event: "rang", label: "Flight", ringAt: clock, escalate: true })).json(), { ok: true, armed: true, steps: 1 });
      assert.deepEqual(await (await post("/api/app/alarm-events", { alarmId: 4, event: "dismissed" })).json(), { ok: true, cleared: true });
      assert.deepEqual(await (await post("/api/app/alarm-events", { alarmId: 5, event: "rang", label: "gym" })).json(), { ok: true, armed: false });
      assert.equal((await post("/api/app/alarm-events", { alarmId: 4, event: "exploded" })).status, 400);
      assert.equal((await post("/api/app/alarm-events", { alarmId: 4, event: "rang", surprise: true })).status, 400);
      assert.equal(sent.length, 0);
    },
    {
      runtime: {
        alarmEscalation: {
          rang: (...args) => holder.escalation.rang(...args),
          settled: (...args) => holder.escalation.settled(...args),
        },
      },
    },
  );
});

test("without a tracker the phone is told plainly that alarms cannot be followed", async () => {
  await withAppApi(async ({ post }) => {
    const res = await post("/api/app/alarm-events", { alarmId: 1, event: "rang", escalate: true });
    assert.equal(res.status, 503);
  });
});
