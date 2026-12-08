import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeMemory } from "../lib/spectra/coding/memory.js";

function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-memory-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let clock = 1_000_000;
  const memory = createCodeMemory({ db, now: () => clock });
  return { dir, db, memory, tick: (ms) => (clock += ms) };
}

test("a note is kept per repo and other repos cannot see it", () => {
  const { dir, db, memory } = setup();
  try {
    assert.equal(memory.add({ repo: "/r/a", text: "tests live in tests/, run yarn test", source: "owner" }).ok, true);
    memory.add({ repo: "/r/b", text: "the build uses esbuild" });
    assert.deepEqual(memory.list({ repo: "/r/a" }).map((row) => row.text), ["tests live in tests/, run yarn test"]);
    assert.equal(memory.list({ repo: "/r/b" }).length, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a query ranks overlap above recency and returns nothing below the floor", () => {
  const { dir, db, memory, tick } = setup();
  try {
    memory.add({ repo: "/r", text: "auth tokens refresh in lib/auth.js" });
    tick(86_400_000);
    memory.add({ repo: "/r", text: "the cli entry point is bin/spectra-code.js" });
    const found = memory.list({ repo: "/r", query: "where do auth tokens refresh" });
    assert.equal(found[0].text, "auth tokens refresh in lib/auth.js");
    assert.deepEqual(memory.list({ repo: "/r", query: "kubernetes" }), []);
    assert.equal(memory.list({ repo: "/r" })[0].text.includes("cli entry point"), true, "no query means newest first");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("notes are bounded, deduplicated and forgettable", () => {
  const { dir, db, memory } = setup();
  try {
    const first = memory.add({ repo: "/r", text: "same note" });
    assert.equal(memory.add({ repo: "/r", text: "Same note." }).duplicate, true);
    assert.equal(memory.add({ repo: "/r", text: "" }).code, "EMPTY_NOTE");
    assert.equal(memory.add({ repo: "/r", text: "x".repeat(3_000) }).code, "NOTE_TOO_LONG");
    for (let index = 0; index < 200; index += 1) memory.add({ repo: "/r", text: `note ${index}` });
    assert.equal(memory.add({ repo: "/r", text: "one too many" }).code, "TOO_MANY_NOTES");
    assert.equal(memory.forget({ repo: "/r", id: first.id }).ok, true);
    assert.equal(memory.forget({ repo: "/r", id: first.id }).code, "NOT_FOUND");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
