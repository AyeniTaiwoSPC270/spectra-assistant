import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { instructionsPath, renderInstructions, writeInstructions } from "../lib/spectra/coding/init.js";
import { readInstructions } from "../lib/spectra/coding/context.js";
import { buildRepoMap, describeRepo } from "../lib/spectra/coding/repoMap.js";

test("the draft carries the name, every detected command, the layout and an empty conventions section", () => {
  const out = renderInstructions({ repoName: "demo", description: "A demo.", commands: { test: "yarn test", build: "yarn build" }, map: "src (3)" });
  assert.match(out, /^# demo/);
  assert.match(out, /## Commands[\s\S]*test: `yarn test`[\s\S]*build: `yarn build`/);
  assert.match(out, /## Layout\s+src \(3\)/);
  assert.match(out, /## Conventions[\s\S]*<!-- Fill this in/);
});

test("with no detected commands the draft says so instead of guessing", () => {
  const out = renderInstructions({ repoName: "demo", commands: {} });
  assert.match(out, /not detected/);
  assert.doesNotMatch(out, /yarn|npm|pytest|cargo/);
});

test("the instructions file is the first of AGENTS.md, CLAUDE.md and .spectra/instructions.md that exists", () => {
  assert.equal(instructionsPath("/r", () => false), "AGENTS.md");
  assert.equal(instructionsPath("/r", (file) => file.endsWith("CLAUDE.md")), "CLAUDE.md");
  assert.equal(instructionsPath("/r", (file) => file.endsWith("instructions.md")), path.join(".spectra", "instructions.md"));
  assert.equal(instructionsPath("/r", () => true), "AGENTS.md");
});

test("a real repo round-trips: init writes AGENTS.md and the Phase 1 reader returns it", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-code-init-"));
  try {
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "demo", scripts: { test: "node --test" } }));
    const described = describeRepo({
      root,
      lsFiles: () => ["package.json", "src/a.js"],
      readFile: (file) => readFileSync(file, "utf8"),
    });
    const content = renderInstructions({ repoName: "demo", commands: described.commands, map: buildRepoMap(described) });
    const written = writeInstructions({ root, content });
    assert.equal(written.ok, true);
    assert.match(readInstructions(() => readFileSync(path.join(root, "AGENTS.md"), "utf8")), /test: `yarn test`/);
    const again = writeInstructions({ root, content: "new" });
    assert.equal(again.ok, false);
    assert.equal(again.code, "EXISTS");
    assert.equal(writeInstructions({ root, content: "forced", force: true }).ok, true);
    assert.equal(readFileSync(path.join(root, "AGENTS.md"), "utf8"), "forced");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
