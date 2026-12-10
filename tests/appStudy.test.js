import test from "node:test";
import assert from "node:assert/strict";
import { withAppApi } from "./helpers/appApi.js";

test("the study area starts empty and the owner can add a course, an exam and a lecture by hand", () =>
  withAppApi(async ({ get, post }) => {
    const first = await (await get("/api/app/study")).json();
    assert.deepEqual({ courses: first.courses, exams: first.exams, slots: first.slots, due: first.dueCards }, { courses: [], exams: [], slots: [], due: 0 });

    assert.equal((await post("/api/app/study/course", { code: "mth 301", title: "Real analysis" })).status, 200);
    assert.equal((await post("/api/app/study/exam", { course: "MTH 301", date: "2099-01-14" })).status, 200);
    assert.equal((await post("/api/app/study/slot", { course: "MTH 301", weekday: 1, start_hour: 8, end_hour: 10 })).status, 200);

    const after = await (await get("/api/app/study")).json();
    assert.deepEqual(after.courses, [{ code: "MTH 301", title: "Real analysis" }]);
    assert.deepEqual(after.exams, [{ course: "MTH 301", date: "2099-01-14" }]);
    assert.deepEqual(after.slots, [{ course: "MTH 301", weekday: 1, startHour: 8, endHour: 10 }]);
    assert.ok(Array.isArray(after.plan));
    assert.ok(after.plan.length > 0, "a plan is built from what is stored");
  }));

test("bad entries are refused with a reason, and nothing is stored", () =>
  withAppApi(async ({ get, post }) => {
    assert.equal((await post("/api/app/study/course", { code: "nonsense" })).status, 400);
    assert.equal((await post("/api/app/study/exam", { course: "MTH 301", date: "2099-01-14" })).status, 400, "the course has to exist first");
    await post("/api/app/study/course", { code: "MTH 301" });
    const badDate = await post("/api/app/study/exam", { course: "MTH 301", date: "next month" });
    assert.equal(badDate.status, 400);
    assert.equal((await badDate.json()).error?.code ?? (await badDate.clone().json()).code, "DATE_INVALID");
    assert.equal((await post("/api/app/study/slot", { weekday: 9, start_hour: 8, end_hour: 10 })).status, 400);
    assert.equal((await post("/api/app/study/course", { code: "MTH 301", extra: "field" })).status, 400, "unknown fields are refused");
    const state = await (await get("/api/app/study")).json();
    assert.equal(state.exams.length + state.slots.length, 0);
  }));

test("forgetting a course takes its exams and lectures with it, and a stranger gets nothing", () =>
  withAppApi(async ({ get, post, base }) => {
    await post("/api/app/study/course", { code: "STA 312" });
    await post("/api/app/study/exam", { course: "STA 312", date: "2099-02-01" });
    assert.equal((await post("/api/app/study/forget", { code: "STA 312" })).status, 200);
    const state = await (await get("/api/app/study")).json();
    assert.equal(state.courses.length + state.exams.length, 0);
    assert.equal((await post("/api/app/study/forget", { code: "STA 312" })).status, 404);
    // Reads follow the dashboard's own rule (open on the private network); writes need his phone's token.
    const stranger = await fetch(`${base}/api/app/study/course`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "ABC 123" }) });
    assert.ok([401, 403].includes(stranger.status), `a write with no token must be refused, got ${stranger.status}`);
    assert.equal((await (await get("/api/app/study")).json()).courses.length, 0);
  }));
