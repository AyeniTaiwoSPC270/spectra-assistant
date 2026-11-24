#!/usr/bin/env node
/**
 * Score the tool router against tests/fixtures/router-cases.json.
 *
 * This is an operator tool, not a test: it makes real model calls, so it is run by
 * hand before changing the router prompt or picking a router model.
 *
 *   OPENROUTER_API_KEY=... node scripts/eval-router.js <model-id>
 *
 * Prints exact-group accuracy, recall of required groups, mode accuracy, latency and
 * how often the router failed open. Failures count as a miss, never as a skip.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider } from "../lib/spectra/providers/index.js";
import { routeTurn, shouldRoute } from "../lib/spectra/router.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const model = process.argv[2] || process.env.SPECTRA_ROUTER_MODEL;
if (!model) {
  console.error("Usage: node scripts/eval-router.js <model-id>");
  process.exit(2);
}

const cases = JSON.parse(readFileSync(path.join(here, "..", "tests", "fixtures", "router-cases.json"), "utf8"));
const provider = createProvider({
  db: null,
  env: { ...process.env, SPECTRA_ROUTE_ROUTER: model, SPECTRA_ROUTER_MIN_CONFIDENCE: "" },
});

let exact = 0;
let modeHits = 0;
let recallHits = 0;
let recallTotal = 0;
let fallbacks = 0;
let latencies = 0;
let scored = 0;
const misses = [];

for (const entry of cases) {
  if (entry.skip) {
    if (shouldRoute(entry.message)) misses.push({ message: entry.message, why: "expected skip but router would run" });
    continue;
  }
  scored += 1;
  const started = Date.now();
  const result = await routeTurn({ provider, env: process.env, text: entry.message });
  if (!result.decision) {
    fallbacks += 1;
    misses.push({ message: entry.message, why: `fallback ${result.code}` });
    continue;
  }
  latencies += result.latencyMs;
  const got = new Set(result.decision.toolGroups);
  const expected = new Set(entry.groups);
  const exactMatch = got.size === expected.size && [...expected].every((group) => got.has(group));
  if (exactMatch) exact += 1;
  else misses.push({ message: entry.message, expected: [...expected], got: [...got] });
  for (const group of expected) {
    recallTotal += 1;
    if (got.has(group)) recallHits += 1;
  }
  if (result.decision.mode === entry.mode) modeHits += 1;
  console.log(
    `${exactMatch ? "ok  " : "MISS"} ${String(Date.now() - started).padStart(5)}ms  mode=${result.decision.mode.padEnd(4)} ` +
      `groups=${[...got].join(",") || "-"}  ${entry.message.slice(0, 60)}`,
  );
}

const pct = (value) => (scored ? `${((value / scored) * 100).toFixed(1)}%` : "n/a");
console.log("");
console.log(`Cases:           ${scored}`);
console.log(`Exact groups:    ${exact}/${scored} (${pct(exact)})`);
console.log(`Required recall: ${recallHits}/${recallTotal} (${recallTotal ? `${((recallHits / recallTotal) * 100).toFixed(1)}%` : "n/a"})`);
console.log(`Mode:            ${modeHits}/${scored} (${pct(modeHits)})`);
console.log(`Fail-open:       ${fallbacks}/${scored}`);
console.log(`Mean latency:    ${scored - fallbacks ? Math.round(latencies / (scored - fallbacks)) : 0} ms`);
if (misses.length) {
  console.log("\nMisses:");
  for (const miss of misses) console.log(`- ${miss.why || `expected ${miss.expected.join(",") || "-"} got ${miss.got.join(",") || "-"}`}: ${miss.message}`);
}
