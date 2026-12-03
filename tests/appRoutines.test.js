import test from "node:test";
import assert from "node:assert/strict";
import { createRoutine, approveRoutine, dueRoutines, setRoutineEnabled } from "../lib/spectra/routines.js";
import { buildRoutines, triggerLabel } from "../lib/spectra/api/appRoutines.js";
import { withAppApi } from "./helpers/appApi.js";

const T = Date.UTC(2026, 11, 7, 7, 0); // a Monday, 08:00 in Lagos
const steps = [{ title: "Look", instruction: "Look at the thing" }, { title: "Tell", instruction: "Tell him what changed" }];

test("a weekly trigger reads as a sentence, a manual one as none", () => {
  assert.equal(triggerLabel({ trigger_kind: "weekly", trigger_json: JSON.stringify({ kind: "weekly", day: 1, time: "08:00" }) }), "Every Monday at 08:00");
  assert.equal(triggerLabel({ trigger_kind: "manual", trigger_json: null }), null);
  assert.equal(triggerLabel({ trigger_kind: "weekly", trigger_json: "not json" }), null);
});

test("the list shows steps, counts, the trigger and the last run, pending ones first", async () => {
  await withAppApi(async ({ get, db }) => {
    const weekly = createRoutine(db, { name: "Monday look", steps, trigger: { kind: "weekly", day: 1, time: "08:00" } }, T).id;
    const manual = createRoutine(db, { name: "By hand", steps: [steps[0]] }, T).id;
    approveRoutine(db, weekly, T);
    db.prepare("UPDATE routines SET run_count = 3, success_count = 2, failure_count = 1 WHERE id = ?").run(weekly);
    db.prepare("INSERT INTO runs(goal, state, budget_json, created_at, updated_at, routine_id) VALUES ('Routine: Monday look', 'done', '{}', ?, ?, ?)").run(T, T + 5000, weekly);

    const body = await (await get("/api/app/routines")).json();
    assert.deepEqual(body.items.map((item) => [item.id, item.status]), [[manual, "pending"], [weekly, "active"]]);
    const card = body.items.find((item) => item.id === weekly);
    assert.deepEqual(card.trigger, { label: "Every Monday at 08:00" });
    assert.equal(card.steps.length, 2);
    assert.deepEqual(card.steps[0], { title: "Look", instruction: "Look at the thing" });
    assert.deepEqual([card.runCount, card.successCount, card.failureCount], [3, 2, 1]);
    assert.deepEqual(card.lastRun, { id: card.lastRun.id, state: "done", at: T + 5000 });
    assert.equal(body.items.find((item) => item.id === manual).trigger, null);
    assert.equal(body.items.find((item) => item.id === manual).lastRun, null);
  });
});

test("approve, pause, resume and run each do what they say", async () => {
  await withAppApi(async ({ get, post, db }) => {
    const id = createRoutine(db, { name: "Check the site", steps }, T).id;
    assert.equal((await post(`/api/app/routines/${id}/enable`, {})).status, 409, "a new routine cannot just be switched on");
    assert.equal((await post(`/api/app/routines/${id}/run`, {})).status, 409, "and cannot run before he approves it");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM runs").get().n, 0);

    assert.deepEqual(await (await post(`/api/app/routines/${id}/approve`, {})).json(), { ok: true, id });
    assert.equal((await post(`/api/app/routines/${id}/approve`, {})).status, 409, "already answered");

    const ran = await post(`/api/app/routines/${id}/run`, {});
    assert.equal(ran.status, 201);
    const { runId } = await ran.json();
    assert.ok(runId > 0);
    assert.equal(db.prepare("SELECT routine_id FROM runs WHERE id = ?").get(runId).routine_id, id);

    assert.equal((await post(`/api/app/routines/${id}/disable`, {})).status, 200);
    assert.equal((await get("/api/app/routines").then((r) => r.json())).items[0].status, "disabled");
    assert.equal((await post(`/api/app/routines/${id}/run`, {})).status, 409, "a paused routine does not run");
    assert.equal((await post(`/api/app/routines/${id}/enable`, {})).status, 200);
    assert.equal((await get("/api/app/routines").then((r) => r.json())).items[0].status, "active");

    assert.equal((await post(`/api/app/routines/${id}/sing`, {})).status, 404);
    assert.equal((await post("/api/app/routines/abc/run", {})).status, 400);
    assert.equal((await post("/api/app/routines/999/run", {})).status, 404);
  });
});

test("a paused routine is not picked up by the weekly schedule", async () => {
  await withAppApi(async ({ db }) => {
    const id = createRoutine(db, { name: "Monday look", steps, trigger: { kind: "weekly", day: 1, time: "08:00" } }, T).id;
    approveRoutine(db, id, T);
    assert.equal(setRoutineEnabled(db, id, false, T).status, "disabled");
    assert.deepEqual(dueRoutines(db, T + 60_000, "Africa/Lagos"), []);
    assert.equal(setRoutineEnabled(db, id, true, T).status, "active");
    assert.equal(dueRoutines(db, T + 60_000, "Africa/Lagos").length, 1);
    assert.deepEqual(setRoutineEnabled(db, 999, true, T), { ok: false, code: "ROUTINE_UNKNOWN" });
  });
});

test("reject drops a pending routine, delete removes any, and each is audited by id only", async () => {
  await withAppApi(async ({ get, post, del, db }) => {
    const pending = createRoutine(db, { name: "Private plan to hand over", steps }, T).id;
    const active = createRoutine(db, { name: "Keep me for now", steps }, T).id;
    approveRoutine(db, active, T);

    assert.equal((await post(`/api/app/routines/${active}/reject`, {})).status, 409, "an active routine is deleted, not rejected");
    assert.equal((await post(`/api/app/routines/${pending}/reject`, {})).status, 200);
    assert.equal((await del(`/api/app/routines/${active}`)).status, 200);
    assert.equal((await del(`/api/app/routines/${active}`)).status, 404);
    assert.equal((await del("/api/app/routines/abc")).status, 400);
    assert.deepEqual((await (await get("/api/app/routines")).json()).items, []);

    const events = db.prepare("SELECT event, detail FROM audit_log WHERE event LIKE 'routine_%'").all();
    assert.ok(events.length >= 3);
    assert.ok(events.every((row) => !/Private plan|Keep me|Look at the thing/.test(row.detail)), "no routine text in the log");
  });
});

test("the routine routes refuse a caller with no token, and a kill switch stops a run", async () => {
  await withAppApi(async ({ base, post, db }) => {
    const id = createRoutine(db, { name: "Look", steps }, T).id;
    approveRoutine(db, id, T);
    const stranger = await fetch(`${base}/api/app/routines/${id}/run`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(stranger.status, 403);
    const stopped = await post(`/api/app/routines/${id}/run`, {});
    assert.equal(stopped.status, 409);
    assert.equal((await stopped.json()).error.code, "AUTONOMY_OFF");
  }, { env: { SPECTRA_AUTONOMY_KILL: "1" } });
});

test("buildRoutines is safe on a database with nothing in it", async () => {
  await withAppApi(async ({ db }) => assert.deepEqual(buildRoutines(db), { items: [] }));
});
