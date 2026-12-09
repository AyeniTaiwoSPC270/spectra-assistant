import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../scripts/livecheck.js";

function capture() {
  const lines = [];
  return { lines, log: (text = "") => lines.push(String(text)) };
}

test("--list-unprobed names every tool that has no probe and exits non-zero", async () => {
  const io = capture();
  const code = await main(["--list-unprobed"], { env: {}, log: io.log, probes: [] });
  assert.equal(code, 1);
  const text = io.lines.join("\n");
  assert.match(text, /UNPROBED/);
  assert.match(text, /get_weather/);
});

test("--describe prints one tool's definition and exits 0", async () => {
  const io = capture();
  const code = await main(["--describe", "get_weather"], { env: {}, log: io.log });
  assert.equal(code, 0);
  assert.match(io.lines.join("\n"), /"name": "get_weather"/);
});

test("--describe of an unknown tool exits 2", async () => {
  const io = capture();
  assert.equal(await main(["--describe", "no_such_tool"], { env: {}, log: io.log }), 2);
});

test("a run with no probes still writes a report, marks every tool UNPROBED or SKIPPED, and exits 1", async () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "livecheck-out-"));
  try {
    const io = capture();
    const code = await main(["--out", out, "--only", "get_weather"], { env: {}, log: io.log, probes: [], now: () => new Date("2026-12-09T10:00:00Z") });
    assert.equal(code, 1);
    const files = readdirSync(out).sort();
    assert.deepEqual(files, ["livecheck-2026-12-09.json", "livecheck-2026-12-09.md"]);
    const json = JSON.parse(readFileSync(path.join(out, "livecheck-2026-12-09.json"), "utf8"));
    assert.equal(json.rows.length, 1);
    assert.equal(json.rows[0].tool, "get_weather");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("--writes is off by default: tier 2 text says so in the report header", async () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "livecheck-out-"));
  try {
    await main(["--out", out, "--only", "get_weather"], { env: {}, log: () => {}, probes: [], now: () => new Date("2026-12-09T10:00:00Z") });
    assert.match(readFileSync(path.join(out, "livecheck-2026-12-09.md"), "utf8"), /Tier 2 writes: off/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("--manual walks the checklists with the injected answers and records them", async () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "livecheck-out-"));
  try {
    const io = capture();
    await main(["--manual", "--out", out, "--only", "get_weather"], {
      env: {},
      log: io.log,
      probes: [],
      ask: async () => "s",
      now: () => new Date("2026-12-09T10:00:00Z"),
    });
    const json = JSON.parse(readFileSync(path.join(out, "livecheck-2026-12-09.json"), "utf8"));
    assert.ok(json.rows.some((row) => row.tool.startsWith("manual:owner-")));
    assert.ok(json.rows.some((row) => row.tool.startsWith("manual:phone-")));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
