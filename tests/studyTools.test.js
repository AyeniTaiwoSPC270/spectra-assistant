import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createStudyTools } from "../lib/spectra/studyTools.js";

function withTools(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-studytools-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const tools = createStudyTools({ db, now: () => Date.UTC(2027, 0, 4, 9, 0) });
  return Promise.resolve(body(tools)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

test("she reads what she was told, shows it back, and saves only after the owner confirms", () =>
  withTools(async (tools) => {
    const told = await tools.execute("study_tell", { text: "My courses are MTH 301 and STA 312; MTH 301 exam is on 14 January" });
    assert.equal(told.ok, true);
    assert.equal(told.saved, false);
    assert.match(told.text, /MTH 301/);
    assert.match(told.text, /14 January|2027-01-14/);
    assert.equal((await tools.execute("study_overview", {})).courses.length, 0);

    const confirmed = await tools.execute("study_confirm", {});
    assert.equal(confirmed.ok, true);
    assert.equal((await tools.execute("study_overview", {})).courses.length, 2);
    assert.equal((await tools.execute("study_confirm", {})).code, "NOTHING_PENDING");
  }));

test("something unclear is asked about instead of saved", () =>
  withTools(async (tools) => {
    const told = await tools.execute("study_tell", { text: "the exam is sometime next month" });
    assert.equal(told.ok, true);
    assert.ok(told.questions.length > 0);
    assert.match(told.text, /\?/);
    assert.equal((await tools.execute("study_confirm", {})).code, "NOTHING_PENDING", "nothing to save when nothing was understood");
  }));

test("cards, review, the plan and forgetting a course work through the tools", () =>
  withTools(async (tools) => {
    await tools.execute("study_tell", { text: "MTH 301 exam is on 14 January" });
    await tools.execute("study_confirm", {});
    const added = await tools.execute("study_add_card", { course: "MTH 301", front: "d/dx x^2", back: "2x" });
    assert.equal(added.ok, true);
    const due = await tools.execute("study_due_cards", {});
    assert.equal(due.cards.length, 1);
    assert.equal((await tools.execute("study_answer", { card_id: added.id, result: "right" })).ok, true);
    assert.equal((await tools.execute("study_due_cards", {})).cards.length, 0);
    const plan = await tools.execute("study_plan", {});
    assert.ok(plan.sessions.length > 0);
    assert.equal((await tools.execute("study_forget_course", { code: "MTH 301" })).ok, true);
    assert.equal((await tools.execute("study_overview", {})).courses.length, 0);
  }));

test("bad arguments are a refusal, not a crash", () =>
  withTools(async (tools) => {
    assert.equal((await tools.execute("study_answer", { card_id: "x", result: "maybe" })).code, "INVALID_TOOL_ARGS");
    assert.equal(tools.handles("study_plan"), true);
    assert.equal(tools.handles("start_goal"), false);
  }));
