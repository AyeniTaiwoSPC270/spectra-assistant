import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../scripts/livecheck.js";

function capture() {
  const lines = [];
  return { lines, log: (text = "") => lines.push(String(text)) };
}

const NOW = () => new Date("2026-12-09T10:00:00Z");
const quiet = { env: {}, probes: [], now: NOW };

/** Points os.tmpdir() at a private folder while fn runs; returns what was left in it. */
async function inPrivateTmp(fn) {
  const names = ["TMP", "TEMP", "TMPDIR"];
  const saved = names.map((name) => process.env[name]);
  const root = mkdtempSync(path.join(os.tmpdir(), "livecheck-tmp-"));
  for (const name of names) process.env[name] = root;
  try {
    await fn();
    return readdirSync(root);
  } finally {
    names.forEach((name, i) => (saved[i] === undefined ? delete process.env[name] : (process.env[name] = saved[i])));
    rmSync(root, { recursive: true, force: true });
  }
}

function withOut(fn) {
  const out = mkdtempSync(path.join(os.tmpdir(), "livecheck-out-"));
  return Promise.resolve(fn(out)).finally(() => rmSync(out, { recursive: true, force: true }));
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

test("a run with no probes still writes a partial report, marks the tool UNPROBED, and exits 1", () =>
  withOut(async (out) => {
    const io = capture();
    const code = await main(["--out", out, "--only", "get_weather"], { ...quiet, log: io.log });
    assert.equal(code, 1);
    assert.deepEqual(readdirSync(out).sort(), ["livecheck-2026-12-09-partial.json", "livecheck-2026-12-09-partial.md"]);
    const json = JSON.parse(readFileSync(path.join(out, "livecheck-2026-12-09-partial.json"), "utf8"));
    assert.equal(json.rows.length, 1);
    assert.equal(json.rows[0].tool, "get_weather");
  }));

test("--writes is off by default: tier 2 text says so in the report header", () =>
  withOut(async (out) => {
    await main(["--out", out, "--only", "get_weather"], { ...quiet, log: () => {} });
    assert.match(readFileSync(path.join(out, "livecheck-2026-12-09-partial.md"), "utf8"), /Tier 2 writes: off/);
  }));

test("--manual walks the checklists with the injected answers and records them as SKIPPED tier 3", () =>
  withOut(async (out) => {
    await main(["--manual", "--out", out, "--only", "get_weather"], { ...quiet, log: () => {}, ask: async () => "s" });
    const json = JSON.parse(readFileSync(path.join(out, "livecheck-2026-12-09-partial-manual.json"), "utf8"));
    const manual = json.rows.filter((row) => row.tool.startsWith("manual:"));
    assert.ok(manual.some((row) => row.tool.startsWith("manual:owner-")));
    assert.ok(manual.some((row) => row.tool.startsWith("manual:phone-")));
    for (const row of manual) assert.deepEqual([row.status, row.tier], ["SKIPPED", 3]);
  }));

test("--manual finds the checklists whatever the working directory is", () =>
  withOut(async (out) => {
    const elsewhere = mkdtempSync(path.join(os.tmpdir(), "livecheck-cwd-"));
    const home = process.cwd();
    try {
      process.chdir(elsewhere);
      await main(["--manual", "--out", out, "--only", "get_weather"], { ...quiet, log: () => {}, ask: async () => "s" });
    } finally {
      process.chdir(home);
      rmSync(elsewhere, { recursive: true, force: true });
    }
    const json = JSON.parse(readFileSync(path.join(out, "livecheck-2026-12-09-partial-manual.json"), "utf8"));
    assert.ok(json.rows.filter((row) => row.tool.startsWith("manual:")).length > 30);
  }));

test("an unknown --only name returns 2 and names it", async () => {
  const io = capture();
  assert.equal(await main(["--only", "get_weather,no_such_tool", "--no-report"], { ...quiet, log: io.log }), 2);
  assert.match(io.lines.join("\n"), /no_such_tool/);
});

test("an unknown flag such as --tier returns 2 without throwing", async () => {
  const io = capture();
  assert.equal(await main(["--tier", "1"], { ...quiet, log: io.log }), 2);
  assert.match(io.lines.join("\n"), /Usage/);
});

test("--timeout and --max-per-host must be positive integers", async () => {
  for (const args of [["--timeout", "abc"], ["--timeout", "0"], ["--timeout", "-5"], ["--max-per-host", "1.5"], ["--max-per-host", "x"]])
    assert.equal(await main([...args, "--no-report"], { ...quiet, log: () => {} }), 2, args.join(" "));
});

test("an --only run never overwrites the plain daily report", () =>
  withOut(async (out) => {
    const plain = path.join(out, "livecheck-2026-12-09.json");
    writeFileSync(plain, JSON.stringify({ date: "2026-12-09", rows: [{ tool: "get_weather", status: "PASS" }] }));
    const before = readFileSync(plain);
    await main(["--out", out, "--only", "get_weather"], { ...quiet, log: () => {} });
    assert.deepEqual(readFileSync(plain), before);
    assert.match(readFileSync(path.join(out, "livecheck-2026-12-09-partial.md"), "utf8"), /Changes since livecheck-2026-12-09\.json/);
  }));

test("only plain dated reports count as the previous report", () =>
  withOut(async (out) => {
    writeFileSync(path.join(out, "livecheck-2026-12-08-partial.json"), "{}");
    await main(["--out", out], { ...quiet, log: () => {} });
    assert.doesNotMatch(readFileSync(path.join(out, "livecheck-2026-12-09.md"), "utf8"), /Changes since/);
  }));

test("a corrupt previous JSON report is noted, not fatal", () =>
  withOut(async (out) => {
    writeFileSync(path.join(out, "livecheck-2026-12-08.json"), "{ not json");
    await main(["--out", out, "--only", "get_weather"], { ...quiet, log: () => {} });
    assert.match(readFileSync(path.join(out, "livecheck-2026-12-09-partial.md"), "utf8"), /previous report unreadable: livecheck-2026-12-08\.json/);
  }));

test("--db-copy of a missing file returns 2 and leaves no temp directory", async () => {
  const io = capture();
  const left = await inPrivateTmp(async () => {
    assert.equal(await main(["--db-copy", path.join(os.tmpdir(), "no-such.db"), "--no-report"], { ...quiet, log: io.log }), 2);
  });
  assert.deepEqual(left, []);
  assert.match(io.lines.join("\n"), /No database file/);
});

test("--env of a missing file says so (no names or values) and still runs", async () => {
  const io = capture();
  const code = await main(["--env", "no-such-config.env", "--only", "get_weather", "--no-report"], { ...quiet, log: io.log });
  assert.equal(code, 1);
  assert.match(io.lines.join("\n"), /No no-such-config\.env; using the process environment/);
});

test("--env of a real file logs a count only", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "livecheck-env-"));
  try {
    const file = path.join(dir, "x.env");
    writeFileSync(file, "SOME_NAME=some-long-secret-value\nOTHER=1\n");
    const io = capture();
    await main(["--env", file, "--only", "get_weather", "--no-report"], { ...quiet, log: io.log });
    const text = io.lines.join("\n");
    assert.match(text, /Loaded 2 settings from /);
    assert.doesNotMatch(text, /SOME_NAME|some-long-secret-value/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
