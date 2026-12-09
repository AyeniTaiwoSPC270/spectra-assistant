import test from "node:test";
import assert from "node:assert/strict";
import { diffReports, exitCode, renderMarkdown, renderTable, summarise } from "../scripts/livecheck/report.js";

const rows = [
  { tool: "get_weather", module: "toolbelt.js", tier: 1, status: "PASS", ms: 210, note: "" },
  { tool: "web_search", module: "web.js", tier: 1, status: "FAIL", ms: 30000, note: "no answer within 30000 ms" },
  { tool: "post_message", module: "guestTools.js", tier: null, status: "SKIPPED", ms: 0, note: "never run: sends text to a chat or number" },
  { tool: "new_tool", module: "x.js", tier: null, status: "UNPROBED", ms: 0, note: "no probe" },
];

test("summarise counts every status, including zeros", () => {
  assert.deepEqual(summarise(rows), { PASS: 1, FAIL: 1, SKIPPED: 1, UNPROBED: 1, STALE: 0 });
});

test("exitCode is 1 for FAIL, UNPROBED or STALE and 0 otherwise, SKIPPED included", () => {
  assert.equal(exitCode(rows), 1);
  assert.equal(exitCode([rows[0], rows[2]]), 0);
  assert.equal(exitCode([{ ...rows[0], status: "STALE" }]), 1);
});

test("renderTable lists every row with its status", () => {
  const table = renderTable(rows);
  for (const row of rows) assert.ok(table.includes(row.tool) && table.includes(row.status), row.tool);
});

test("renderMarkdown has totals, call counts, a table and the caveat about axios", () => {
  const md = renderMarkdown({ rows, date: "2026-12-09", calls: { "api.example.com": 4 }, writes: false, manual: false });
  assert.match(md, /^# Livecheck 2026-12-09/m);
  assert.match(md, /PASS 1 .*FAIL 1/);
  assert.match(md, /api\.example\.com: 4/);
  assert.match(md, /\| get_weather \| toolbelt\.js \| 1 \| PASS \| 210 \|/);
  assert.match(md, /axios/);
});

test("renderMarkdown keeps a multi-line note and a pipe in a tool name on one table row", () => {
  const md = renderMarkdown({
    rows: [{ tool: "a|b", module: "x.js", tier: 1, status: "FAIL", ms: 1, note: "line one\r\nline two\nline | three\rfour" }],
    date: "2026-12-09",
  });
  const line = md.split("\n").find((l) => l.startsWith("| a/b "));
  assert.ok(line, md);
  assert.match(line, /line one line two line \/ three four \|$/);
});

test("summarise ignores no status silently: an unknown status gets its own count, never NaN", () => {
  const counts = summarise([{ status: "PASS" }, { status: "WEIRD" }, { status: "WEIRD" }]);
  assert.equal(counts.WEIRD, 2);
  assert.equal(Object.values(counts).some(Number.isNaN), false);
  for (const status of ["PASS", "FAIL", "SKIPPED", "UNPROBED", "STALE"]) assert.equal(typeof counts[status], "number");
  assert.equal(counts.PASS, 1);
});

test("diffReports lists status changes, new tools and removed tools", () => {
  const before = [{ tool: "a", status: "PASS" }, { tool: "b", status: "FAIL" }, { tool: "gone", status: "PASS" }];
  const after = [{ tool: "a", status: "FAIL" }, { tool: "b", status: "FAIL" }, { tool: "fresh", status: "PASS" }];
  assert.deepEqual(diffReports(before, after), {
    changed: [{ tool: "a", from: "PASS", to: "FAIL" }],
    added: ["fresh"],
    removed: ["gone"],
  });
});
