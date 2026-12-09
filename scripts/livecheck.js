import { parseArgs } from "node:util";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";
import { parseChecklists, walk } from "./livecheck/manual.js";
import { configDotenv, parse as parseDotenv } from "dotenv";
import { ALL_KEYS, BASE_ENV, PUBLIC_LOOKUP, buildToolRegistry } from "../lib/spectra/toolRegistry.js";
import { STATUS, makeRedactor, plan, runRow } from "./livecheck/run.js";
import { diffReports, exitCode, renderMarkdown, renderTable, summarise } from "./livecheck/report.js";
import { installBudget } from "./livecheck/budget.js";
import { probes } from "./livecheck/probes/index.js";

const OPTIONS = {
  writes: { type: "boolean", default: false },
  manual: { type: "boolean", default: false },
  only: { type: "string" },
  "list-unprobed": { type: "boolean", default: false },
  describe: { type: "string" },
  "db-copy": { type: "string" },
  env: { type: "string", default: "config.env" },
  out: { type: "string", default: "docs/audit" },
  timeout: { type: "string", default: "30000" },
  "max-per-host": { type: "string", default: "40" },
  "no-report": { type: "boolean", default: false },
};

const USAGE =
  "Usage: node scripts/livecheck.js [--writes] [--manual] [--only a,b] [--list-unprobed] [--describe tool] [--db-copy file] [--env file] [--out dir] [--timeout ms] [--max-per-host n] [--no-report]";

const OWNER_CHECKS = fileURLToPath(new URL("../docs/audit/NEEDS-OWNER.md", import.meta.url));
const PHONE_README = fileURLToPath(new URL("../android/README.md", import.meta.url));

const positiveInteger = (text) => /^\d+$/.test(text) && Number(text) > 0;

export async function main(argv = process.argv.slice(2), io = {}) {
  const log = io.log ?? console.log;
  const now = io.now ?? (() => new Date());
  const probeList = io.probes ?? probes;

  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: OPTIONS }));
  } catch (error) {
    log(`${error.message}. ${USAGE}`);
    return 2;
  }
  for (const flag of ["timeout", "max-per-host"]) {
    if (!positiveInteger(values[flag])) {
      log(`--${flag} must be a positive whole number. ${USAGE}`);
      return 2;
    }
  }

  // Settings: a count is logged, never names or values. io.env (tests) replaces the process environment.
  const envFile = values.env;
  let parsed = {};
  if (existsSync(envFile)) {
    parsed = parseDotenv(readFileSync(envFile));
    if (!io.env) configDotenv({ path: envFile, quiet: true });
    log(`Loaded ${Object.keys(parsed).length} settings from ${envFile}`);
  } else {
    log(`No ${envFile}; using the process environment`);
  }
  const env = io.env ?? process.env;
  const redact = makeRedactor(env, Object.values(parsed));

  // The reference registry knows every tool the code can offer (dummy keys, offline).
  const reference = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  const referenceNames = reference.names();
  const modules = new Map([...referenceNames].map((name) => [name, reference.moduleOf(name)]));
  const definitions = reference.definitions();
  reference.close();

  if (values.describe) {
    const found = definitions.find(({ definition }) => definition.function.name === values.describe);
    if (!found) {
      log(`No tool called ${values.describe}.`);
      return 2;
    }
    log(JSON.stringify(found.definition.function, null, 2));
    return 0;
  }

  const only = values.only ? new Set(values.only.split(",").map((name) => name.trim())) : null;
  if (only) {
    const unknown = [...only].filter((name) => !referenceNames.has(name));
    if (unknown.length) {
      log(`Not registered tools: ${unknown.join(", ")}`);
      return 2;
    }
  }
  const wanted = (names) => (only ? new Set([...names].filter((name) => only.has(name))) : names);

  const budget = installBudget({ maxPerHost: Number(values["max-per-host"]) });
  let live;
  try {
    live = buildToolRegistry({ env: { ...env }, seedDb: values["db-copy"] || null });
  } catch (error) {
    budget.restore();
    log(`Could not build the live registry: ${redact(String(error?.message)).slice(0, 200)}`);
    return 2;
  }
  const date = now().toISOString().slice(0, 10);
  let rows;
  let closed = true;
  try {
    const planned = plan({
      reference: wanted(referenceNames),
      // Partial runs look at the chosen tools only, so a live-only tool does not appear in them.
      live: wanted(live.names()),
      probes: only ? probeList.filter((probe) => only.has(probe.tool)) : probeList,
      writes: values.writes,
    });
    if (values["list-unprobed"]) {
      rows = planned.filter((row) => row.status === STATUS.UNPROBED || row.status === STATUS.STALE).map((row) => ({ tool: row.tool, status: row.status, ms: 0, note: row.reason }));
      for (const row of rows) log(`${row.status}  ${row.tool}`);
      log(`${rows.length} tools need a probe or a never-run entry.`);
      return rows.length ? 1 : 0;
    }
    if (!planned.length) {
      log("Nothing to run.");
      return 2;
    }
    rows = [];
    for (const row of planned) {
      const base = { tool: row.tool, module: modules.get(row.tool) ?? live.moduleOf(row.tool), tier: row.probe?.tier ?? null };
      if (row.status) rows.push({ ...base, status: row.status, ms: 0, note: row.reason });
      else if (budget.exceeded()) rows.push({ ...base, status: STATUS.SKIPPED, ms: 0, note: `per-host ceiling reached (${budget.exceeded()})` });
      else rows.push({ ...base, ...(await runRow({ row, kit: live, timeoutMs: Number(values.timeout), redact })) });
    }
    if (values.manual) {
      const steps = parseChecklists({
        ownerChecks: readFileSync(OWNER_CHECKS, "utf8"),
        phoneReadme: readFileSync(PHONE_README, "utf8"),
      });
      const rl = io.ask ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        rows.push(...(await walk({ steps, ask: io.ask ?? ((question) => rl.question(question)), log, redact })));
      } finally {
        rl?.close();
      }
    }
  } finally {
    budget.restore();
    closed = live.close();
  }
  if (closed === false || existsSync(live.dir))
    rows.push({ tool: "livecheck:temp-dir", module: null, tier: null, status: STATUS.FAIL, ms: 0, note: "temp directory was not removed" });

  log(renderTable(rows));
  const totals = summarise(rows);
  log(`\n${Object.entries(totals).map(([status, count]) => `${status} ${count}`).join(" · ")}`);

  if (!values["no-report"]) {
    // A partial or manual run gets its own file, so it never overwrites the plain daily report.
    const stem = `livecheck-${date}${only ? "-partial" : ""}${values.manual ? "-manual" : ""}`;
    mkdirSync(values.out, { recursive: true });
    const mdPath = path.join(values.out, `${stem}.md`);
    const jsonPath = path.join(values.out, `${stem}.json`);
    const previous = readdirSync(values.out)
      .filter((file) => /^livecheck-\d{4}-\d{2}-\d{2}\.json$/.test(file) && file !== path.basename(jsonPath))
      .sort()
      .at(-1);
    let md = renderMarkdown({ rows, date, calls: budget.counts, writes: values.writes, manual: values.manual });
    if (previous) {
      try {
        let before = JSON.parse(readFileSync(path.join(values.out, previous), "utf8")).rows;
        if (only) before = before.filter((row) => rows.some((current) => current.tool === row.tool));
        const diff = diffReports(before, rows);
        md += `\n## Changes since ${previous}\n\n${diff.changed.map((c) => `- ${c.tool}: ${c.from} to ${c.to}`).join("\n") || "- none"}\n- new: ${diff.added.join(", ") || "none"}\n- removed: ${diff.removed.join(", ") || "none"}\n`;
      } catch {
        md += `\nprevious report unreadable: ${previous}\n`;
      }
    }
    writeFileSync(mdPath, md);
    writeFileSync(jsonPath, JSON.stringify({ date, calls: budget.counts, rows }, null, 2));
    log(`Report: ${mdPath}`);
  }
  return exitCode(rows);
}

function isEntryPoint() {
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  try {
    process.exitCode = await main();
  } catch (error) {
    const redact = makeRedactor(process.env);
    console.log(`livecheck stopped: ${error?.name ?? "Error"}: ${redact(String(error?.message)).slice(0, 200)}`);
    process.exitCode = 2;
  }
}
