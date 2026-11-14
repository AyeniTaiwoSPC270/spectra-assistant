import assert from "node:assert/strict";
import { test } from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { remember, cleanMemoryContent, memoryKey } from "../lib/spectra/memory.js";
import { executeAction } from "../lib/spectra/actions.js";

test("chat wrappers are stripped before the fact is stored", () => {
  assert.equal(
    cleanMemoryContent("[11/14, 15:35] RØD FLAG 🚩: He is building Spectra on an Oracle VM."),
    "He is building Spectra on an Oracle VM.",
  );
  assert.equal(cleanMemoryContent("> quoted line"), "quoted line");
  assert.equal(cleanMemoryContent("  plain   fact  "), "plain fact");
  assert.equal(cleanMemoryContent("[not a prefix] no colon here"), "[not a prefix] no colon here");
  // Two forwards glued together: the second wrapper goes too, not just the first.
  assert.equal(
    cleanMemoryContent("[11/14, 15:35] RØD FLAG 🚩: first fact [11/14, 15:36] RØD FLAG 🚩: second fact"),
    "first fact second fact",
  );
});

test("styled unicode and accents compare equal", () => {
  const a = memoryKey("RØD FLAG: the core architecture");
  const b = memoryKey("ROD FLAG: The Core Architecture");
  assert.equal(a, b);
  assert.equal(memoryKey("café résumé"), "cafe resume");
});

test("the same fact twice is stored once, and she is told so", () => {
  const db = openSpectraDb(":memory:");
  const first = executeAction({
    db,
    name: "remember",
    args: { content: "[11/14, 15:35] 𝑅𝛯𝐷 𝐹𝐿𝛥𝐺 🚩: He is building Spectra on an Oracle VM." },
    now: 1,
  });
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, undefined);
  assert.match(first.confirmation, /will remember/);

  const second = executeAction({
    db,
    name: "remember",
    args: { content: "[11/14, 15:36] RØD FLAG 🚩: He is building Spectra on an Oracle VM!" },
    now: 2,
  });
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
  assert.equal(second.id, first.id);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM memories").get().c, 1);

  const stored = db.prepare("SELECT content FROM memories").get().content;
  assert.doesNotMatch(stored, /^\[11\/14/);
  assert.match(stored, /^He is building Spectra/);
});

test("a restyled copy of one sentence is still one memory", () => {
  const db = openSpectraDb(":memory:");
  const base =
    "The core architecture relies on an immutable system instructions block that defines behavioural parameters";
  remember(db, base, [], 1);
  const restyled = base.replace(/a/g, "\u2090").replace(/e/g, "\u1d49");
  const second = remember(db, restyled, [], 2);
  assert.equal(second.duplicate, true);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM memories").get().c, 1);
});

test("different facts are both kept", () => {
  const db = openSpectraDb(":memory:");
  remember(db, "He works nights.", [], 1);
  remember(db, "He has a sister in Abuja.", [], 2);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM memories").get().c, 2);
});

test("an empty memory is refused rather than stored blank", () => {
  const db = openSpectraDb(":memory:");
  assert.throws(() => remember(db, "   ", [], 1), /must not be empty/);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM memories").get().c, 0);
});
