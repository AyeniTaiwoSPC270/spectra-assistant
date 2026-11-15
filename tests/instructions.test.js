import test from "node:test";
import assert from "node:assert/strict";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  addInstruction,
  clearInstructions,
  hasVoiceInstruction,
  listInstructions,
} from "../lib/spectra/instructions.js";
import { executeAction } from "../lib/spectra/actions.js";

function withDb(run) {
  const db = openSpectraDb(":memory:");
  try {
    return run(db);
  } finally {
    db.close();
  }
}

test("an instruction survives until it is cleared", () => {
  withDb((db) => {
    const added = addInstruction(db, { text: "Reply with voice notes until I say stop", voice: true }, 1_800_000_000_000);
    assert.equal(added.ok, true);
    assert.equal(hasVoiceInstruction(db), true);

    assert.equal(listInstructions(db).length, 1);
    const cleared = clearInstructions(db, {}, 1_800_000_000_500);
    assert.deepEqual(cleared.ids, [added.id]);
    assert.equal(hasVoiceInstruction(db), false);
    assert.equal(listInstructions(db).length, 0);
  });
});

test("the same instruction is not stored twice, whatever the casing or spacing", () => {
  withDb((db) => {
    const first = addInstruction(db, { text: "keep answers short.", voice: false }, 1);
    const again = addInstruction(db, { text: "  Keep   answers short  ", voice: false }, 2);
    assert.equal(again.duplicate, true);
    assert.equal(again.id, first.id);
    assert.equal(listInstructions(db).length, 1);
  });
});

test("a second voice instruction reuses the one already in force", () => {
  withDb((db) => {
    const first = addInstruction(db, { text: "speak every reply", voice: true }, 1);
    const second = addInstruction(db, { text: "stay in voice notes", voice: true }, 2);
    assert.equal(second.duplicate, true);
    assert.equal(second.id, first.id);
    assert.equal(listInstructions(db).length, 1);
  });
});

test("active instructions are capped so the prompt cannot fill up", () => {
  withDb((db) => {
    for (let i = 0; i < 8; i += 1) addInstruction(db, { text: `rule number ${i}` }, i);
    const tooMany = addInstruction(db, { text: "one rule too far" }, 99);
    assert.equal(tooMany.ok, false);
    assert.equal(tooMany.code, "INSTRUCTION_LIMIT");
  });
});

test("empty and oversized instructions are refused rather than truncated", () => {
  withDb((db) => {
    assert.equal(addInstruction(db, { text: "   " }).code, "INSTRUCTION_EMPTY");
    assert.equal(addInstruction(db, { text: "x".repeat(201) }).code, "INSTRUCTION_TOO_LONG");
    assert.equal(listInstructions(db).length, 0);
  });
});

test("clearing one instruction leaves the others alone", () => {
  withDb((db) => {
    const a = addInstruction(db, { text: "reply in voice notes", voice: true }, 1);
    const b = addInstruction(db, { text: "keep answers short" }, 2);
    const cleared = clearInstructions(db, { id: a.id }, 3);
    assert.deepEqual(cleared.ids, [a.id]);
    assert.deepEqual(
      listInstructions(db).map((row) => row.id),
      [b.id],
    );
    assert.equal(hasVoiceInstruction(db), false);
  });
});

test("the owner's tools set and end an instruction, and never invent a confirmation", () => {
  withDb((db) => {
    const set = executeAction({
      db,
      name: "set_instruction",
      args: { text: "reply with voice notes until I tell you to stop", voice: true },
      now: 1_800_000_000_000,
      timezone: "Africa/Lagos",
    });
    assert.equal(set.ok, true);
    assert.match(set.confirmation, /until you say stop/);
    assert.equal(hasVoiceInstruction(db), true);

    const noArgs = executeAction({
      db,
      name: "clear_instruction",
      args: {},
      now: 1_800_000_001_000,
      timezone: "Africa/Lagos",
    });
    assert.equal(noArgs.ok, true);
    assert.equal(noArgs.cleared, 1);
    assert.equal(hasVoiceInstruction(db), false);

    const nothingLeft = executeAction({
      db,
      name: "clear_instruction",
      args: {},
      now: 1_800_000_002_000,
      timezone: "Africa/Lagos",
    });
    assert.equal(nothingLeft.ok, false);
    assert.equal(nothingLeft.code, "NO_ACTIVE_INSTRUCTION");
  });
});

test("a standing instruction is not a memory: it is never written to memories", () => {
  withDb((db) => {
    executeAction({
      db,
      name: "set_instruction",
      args: { text: "reply with voice notes until I tell you to stop", voice: true },
      now: 1_800_000_000_000,
      timezone: "Africa/Lagos",
    });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM memories").get().count, 0);
  });
});
