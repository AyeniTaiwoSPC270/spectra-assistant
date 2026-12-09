const STATUSES = ["PASS", "FAIL", "SKIPPED", "UNPROBED", "STALE"];

export function summarise(rows) {
  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0]));
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  return counts;
}

export function exitCode(rows) {
  return rows.some((row) => ["FAIL", "UNPROBED", "STALE"].includes(row.status)) ? 1 : 0;
}

export function renderTable(rows) {
  const width = Math.max(4, ...rows.map((row) => row.tool.length));
  return rows
    .map((row) => `${row.tool.padEnd(width)}  ${row.status.padEnd(8)}  ${String(row.ms).padStart(6)} ms  ${row.note || ""}`.trimEnd())
    .join("\n");
}

export function renderMarkdown({ rows, date, calls = {}, writes = false, manual = false }) {
  const totals = summarise(rows);
  const line = STATUSES.map((status) => `${status} ${totals[status]}`).join(" · ");
  const callLines = Object.entries(calls)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([host, count]) => `- ${host}: ${count}`);
  // One table row per result: no line breaks and no pipes inside a cell.
  const cell = (text) => String(text ?? "").replace(/\r?\n|\r/g, " ").replace(/\|/g, "/");
  const body = rows.map(
    (row) => `| ${cell(row.tool)} | ${row.module ?? ""} | ${row.tier ?? ""} | ${row.status} | ${row.ms} | ${cell(row.note)} |`,
  );
  return [
    `# Livecheck ${date}`,
    "",
    `Tier 1 read-only: always. Tier 2 writes: ${writes ? "on" : "off"}. Tier 3 manual: ${manual ? "walked" : "not walked"}.`,
    "",
    `**Totals:** ${line}`,
    "",
    "## Calls per host",
    "",
    callLines.length ? callLines.join("\n") : "- none",
    "",
    "Counts cover global `fetch` and node http/https requests (axios is not used in lib/spectra). Git, IMAP/SMTP and other raw sockets are not counted.",
    "",
    "## Results",
    "",
    "| tool | module | tier | status | ms | note |",
    "|---|---|---|---|---|---|",
    ...body,
    "",
  ].join("\n");
}

export function diffReports(previous, next) {
  const before = new Map(previous.map((row) => [row.tool, row.status]));
  const after = new Map(next.map((row) => [row.tool, row.status]));
  const changed = [];
  for (const [tool, to] of after) if (before.has(tool) && before.get(tool) !== to) changed.push({ tool, from: before.get(tool), to });
  return {
    changed,
    added: [...after.keys()].filter((tool) => !before.has(tool)),
    removed: [...before.keys()].filter((tool) => !after.has(tool)),
  };
}
