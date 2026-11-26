/**
 * Manual live evaluation of the freshness path. It is deliberately not part of `npm test`:
 * it needs a real model route, a Brave key and network. It uses a temporary database and
 * strips every tool except the web tools before the model sees the turn.
 *
 *   node scripts/eval-freshness.js --live
 *   SPECTRA_EVAL_LIMIT=10 node scripts/eval-freshness.js --live
 *
 * A live fact is only hand-checked when its fixture carries `verifiedFacts` and the
 * `verifiedOn` date is recent enough. Facts are never treated as permanently true.
 */
import { configDotenv } from "dotenv";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { createProvider } from "../lib/spectra/providers/index.js";
import { createWebTools } from "../lib/spectra/web.js";
import { looksTimeSensitive } from "../lib/spectra/freshness.js";

configDotenv({ quiet: true, path: "./config.env" });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = JSON.parse(readFileSync(path.join(ROOT, "tests", "fixtures", "freshness-cases.json"), "utf8"));
const LIVE = process.argv.includes("--live") || process.env.SPECTRA_EVAL_LIVE === "1";

if (!LIVE) {
  console.log("Live evaluation is opt-in. Re-run with `node scripts/eval-freshness.js --live`.");
  console.log("It needs OPENROUTER_API_KEY / a configured route and BRAVE_API_KEY in config.env.");
  process.exit(0);
}
if (!process.env.BRAVE_API_KEY) {
  console.error("BRAVE_API_KEY is not set. No key, no live freshness evaluation.");
  process.exit(1);
}

const LIMIT = Math.max(1, Number(process.env.SPECTRA_EVAL_LIMIT) || FIXTURES.length);
const VERIFIED_DAYS = Math.max(1, Number(process.env.SPECTRA_EVAL_VERIFIED_DAYS) || 30);
const WEB_TOOLS = new Set(["web_search", "fetch_url", "search_images"]);
const DATE_RE = /\b(20\d{2}|\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|today|yesterday)\b/i;
const SOURCE_RE = /\b(according to|source|reported|as of|from|published|release notes?|official)\b/i;
const UNVERIFIED_RE = /\b(could not (check|verify)|couldn't (check|verify)|unverified|cannot verify|not able to verify)\b/i;

function isRecent(isoDate) {
  const verified = Date.parse(isoDate);
  if (!Number.isFinite(verified)) return false;
  return Date.now() - verified <= VERIFIED_DAYS * 86_400_000;
}

function auditRows(db, event) {
  try {
    return db
      .prepare("SELECT detail FROM audit_log WHERE event = ? ORDER BY id")
      .all(event)
      .map((row) => {
        try {
          return JSON.parse(row.detail);
        } catch {
          return {};
        }
      });
  } catch {
    return [];
  }
}

async function runCase(entry) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-fresh-eval-"));
  const previousPersona = process.env.SPECTRA_PERSONA_PATH;
  process.env.SPECTRA_PERSONA_PATH = path.join(dir, "persona.md");
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const web = createWebTools({ db });
    const inner = createProvider({ db });
    const provider = {
      async generate(request) {
        // The eval must never touch messaging, memory or shell. Only web tools survive.
        if (request.task === "chat") {
          const tools = (request.tools || []).filter((tool) => WEB_TOOLS.has(tool.function?.name));
          const result = await inner.generate({ ...request, tools });
          if ((result.toolCalls || []).some((call) => !WEB_TOOLS.has(call.name)))
            return { ...result, toolCalls: [], text: result.text || "I can only check the web in this evaluation." };
          return result;
        }
        return inner.generate(request);
      },
    };
    const result = await chat({ text: entry.question, db, provider, web, now: Date.now, timezone: process.env.TIMEZONE || "Africa/Lagos" });
    const decisions = auditRows(db, "freshness_decision");
    const searches = auditRows(db, "web_search").filter((row) => row.outcome !== "failed").length;
    const answer = String(result.text || "");
    const dated = DATE_RE.test(answer);
    const sourced = SOURCE_RE.test(answer);
    const unverified = UNVERIFIED_RE.test(answer);
    const verified = (entry.verifiedFacts || []).filter((fact) => isRecent(fact.verifiedOn));
    const verifiedHits = verified.filter((fact) => answer.toLowerCase().includes(String(fact.contains).toLowerCase()));
    return {
      id: entry.id,
      should: Boolean(entry.shouldCheck),
      regex: looksTimeSensitive(entry.question),
      triggered: decisions.some((row) => row.needs_check === true),
      searches,
      grounded: Boolean(result.grounding),
      dated,
      sourced,
      unverified,
      verified: verified.length ? verifiedHits.length === verified.length : null,
      answer,
    };
  } catch (error) {
    return {
      id: entry.id,
      should: Boolean(entry.shouldCheck),
      regex: looksTimeSensitive(entry.question),
      triggered: false,
      searches: 0,
      grounded: false,
      dated: false,
      sourced: false,
      unverified: false,
      verified: null,
      error: String(error?.code || error?.message || error).slice(0, 120),
      answer: "",
    };
  } finally {
    db.close();
    if (previousPersona === undefined) delete process.env.SPECTRA_PERSONA_PATH;
    else process.env.SPECTRA_PERSONA_PATH = previousPersona;
    rmSync(dir, { recursive: true, force: true });
  }
}

const chosen = FIXTURES.slice(0, LIMIT);
const rows = [];
for (const entry of chosen) rows.push(await runCase(entry));

const should = rows.filter((row) => row.should);
const controls = rows.filter((row) => !row.should);
const triggeredShould = should.filter((row) => row.triggered);
const regexShould = should.filter((row) => row.regex);
const searches = rows.reduce((total, row) => total + row.searches, 0);
const datedSource = triggeredShould.filter((row) => row.dated && row.sourced);
const unverified = triggeredShould.filter((row) => row.unverified);
const unsourced = triggeredShould.filter((row) => !row.unverified && !(row.dated && row.sourced));
const errors = rows.filter((row) => row.error);

console.log("id\tshould\tregex\ttriggered\tsearches\tgrounded\tdated\tsource\tunverified\tverified");
for (const row of rows) {
  console.log(
    [
      row.id,
      row.should ? "yes" : "no",
      row.regex ? "yes" : "no",
      row.triggered ? "yes" : "no",
      row.searches,
      row.grounded ? "yes" : "no",
      row.dated ? "yes" : "no",
      row.sourced ? "yes" : "no",
      row.unverified ? "yes" : "no",
      row.verified === null ? "-" : row.verified ? "pass" : "MISS",
    ].join("\t"),
  );
  if (row.error) console.log(`  error: ${row.error}`);
}
console.log("\n=== LIVE FRESHNESS EVAL ===");
console.log(`cases=${rows.length} should=${should.length} controls=${controls.length} errors=${errors.length}`);
console.log(`trigger rate, regex-only (before)=${regexShould.length}/${should.length}`);
console.log(`trigger rate, final path (after)=${triggeredShould.length}/${should.length}`);
console.log(`triggered controls (wasted checks)=${controls.filter((row) => row.triggered).length}/${controls.length}`);
console.log(`searches run=${searches}`);
console.log(`grounded answers=${triggeredShould.filter((row) => row.grounded).length}/${triggeredShould.length}`);
console.log(`answers citing a dated source=${datedSource.length}/${triggeredShould.length}`);
console.log(`answers flagged unverified=${unverified.length}/${triggeredShould.length}`);
console.log(`time-sensitive answers with no dated source and no caveat=${unsourced.length}/${triggeredShould.length}`);
console.log("These citation checks are regex heuristics. Read the printed rows before trusting a number.");
