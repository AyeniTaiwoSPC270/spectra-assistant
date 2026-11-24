/**
 * Step 0 diagnosis only. It runs the real owner-lane prompt assembly with an injected
 * clock, provider and web tool, and reports where a current-world question fails:
 *
 *   a. did looksTimeSensitive() fire?
 *   b. what query was built, and does it carry the expected subject?
 *   c. did the injected grounding reach the model's messages?
 *   d. was it before the user's message, with today's date and the cutoff statement?
 *
 * No network, no real model, no repository database. Fixtures are deliberately small:
 * this measures the shape and reach of the path, not the live quality of a search engine.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { buildSearchQuery, freshnessFailureNote, looksTimeSensitive } from "../lib/spectra/freshness.js";
import { remember } from "../lib/spectra/memory.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CASES = JSON.parse(readFileSync(path.join(ROOT, "tests", "fixtures", "freshness-cases.json"), "utf8"));
const NOW = Date.UTC(2026, 10, 24, 9, 0, 0);
const TZ = "Africa/Lagos";
const DATE = "2026-11-24";
const CUTOFF = "My training stopped some time before today.";
const FRESH_MARKER = "I checked the web for this message";
const FAILURE_MARKER = "I tried to check this on the web";

function fixtureWeb(caseFixture, calls = []) {
  return {
    toolDefinitions: [],
    handles: (name) => name === "web_search",
    async execute(name, args) {
      calls.push({ name, args });
      return {
        ok: true,
        query: args.query,
        results: Array.isArray(caseFixture.results) ? caseFixture.results : [],
        text: "fixture results",
      };
    },
  };
}

function fakeProvider(requests, text = "Diagnostic answer.") {
  return {
    async generate(request) {
      requests.push(request);
      return { text, toolCalls: [], model: "fake/freshness", usage: null };
    },
  };
}

function lastUserIndex(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === "user") return index;
  }
  return -1;
}

function queryHasTerms(query, terms) {
  const lower = String(query).toLowerCase();
  return (terms || []).every((term) => lower.includes(String(term).toLowerCase()));
}

async function runCase(caseFixture) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-freshness-diag-"));
  const previousPersona = process.env.SPECTRA_PERSONA_PATH;
  process.env.SPECTRA_PERSONA_PATH = path.join(dir, "persona.md");
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const webCalls = [];
  const requests = [];
  try {
    const provider = fakeProvider(requests);
    const web = fixtureWeb(caseFixture, webCalls);
    await chat({
      text: caseFixture.question,
      db,
      provider,
      web,
      now: () => NOW,
      timezone: TZ,
    });
    const messages = requests[0]?.messages || [];
    const prompt = messages.map((message) => String(message.content ?? "")).join("\n");
    // The fixed prompt also mentions the marker by name, so match the block's opening
    // sentence rather than any occurrence of the phrase.
    const freshIndex = messages.findIndex(
      (message) =>
        message.role === "system" && String(message.content ?? "").startsWith(`${FRESH_MARKER}, just now`),
    );
    const freshText = freshIndex >= 0 ? String(messages[freshIndex].content ?? "") : "";
    const userIndex = lastUserIndex(messages);
    const results = Array.isArray(caseFixture.results) ? caseFixture.results : [];
    const groundedInPrompt =
      freshIndex >= 0 && results.some((item) => String(item.snippet || "").trim() && prompt.includes(item.snippet));
    const resultDates = results.map((item) => item.date).filter(Boolean);
    return {
      id: caseFixture.id,
      category: caseFixture.category,
      shouldCheck: Boolean(caseFixture.shouldCheck),
      triggered: looksTimeSensitive(caseFixture.question),
      query: buildSearchQuery(caseFixture.question),
      queryHasTerms: queryHasTerms(buildSearchQuery(caseFixture.question), caseFixture.queryMustInclude),
      searches: webCalls.length,
      resultCount: results.length,
      groundedInPrompt,
      freshBeforeUser: freshIndex >= 0 && userIndex >= 0 ? freshIndex < userIndex : null,
      failureNoteInPrompt: Boolean(freshnessFailureNote({ checked: false, code: "NO_RESULTS" })) && prompt.includes(FAILURE_MARKER),
      dateInPrompt: prompt.includes(DATE),
      cutoffInPrompt: prompt.includes(CUTOFF),
      resultDateInPrompt: resultDates.some((date) => freshText.includes(date)),
      resultDateCount: resultDates.length,
      queryHasYear: /\b2026\b/.test(buildSearchQuery(caseFixture.question)),
      answer: "Diagnostic answer.",
    };
  } finally {
    db.close();
    if (previousPersona === undefined) delete process.env.SPECTRA_PERSONA_PATH;
    else process.env.SPECTRA_PERSONA_PATH = previousPersona;
    rmSync(dir, { recursive: true, force: true });
  }
}

async function probeToolRounds(question) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-freshness-rounds-"));
  const previousPersona = process.env.SPECTRA_PERSONA_PATH;
  process.env.SPECTRA_PERSONA_PATH = path.join(dir, "persona.md");
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const requests = [];
  const webCalls = [];
  try {
    const provider = {
      async generate(request) {
        requests.push(request);
        return {
          text: "",
          toolCalls: [{ id: `call-${requests.length}`, name: "web_search", args: { query: "round probe" } }],
          model: "fake/freshness",
          usage: null,
        };
      },
    };
    await chat({
      text: question,
      db,
      provider,
      web: fixtureWeb({ results: [{ title: "Probe", url: "https://example.com/probe", snippet: "Probe result." }] }, webCalls),
      now: () => NOW,
      timezone: TZ,
    });
    return { modelCalls: requests.length, webCalls: webCalls.length };
  } finally {
    db.close();
    if (previousPersona === undefined) delete process.env.SPECTRA_PERSONA_PATH;
    else process.env.SPECTRA_PERSONA_PATH = previousPersona;
    rmSync(dir, { recursive: true, force: true });
  }
}

async function probeStaleMemory() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-freshness-memory-"));
  const previousPersona = process.env.SPECTRA_PERSONA_PATH;
  process.env.SPECTRA_PERSONA_PATH = path.join(dir, "persona.md");
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const requests = [];
  try {
    const old = NOW - 120 * 86_400_000;
    remember(db, "Bitcoin is worth 60,000 dollars", ["bitcoin", "price"], old);
    db.prepare("UPDATE memories SET created_at = ?, updated_at = ?").run(old, old);
    const webCalls = [];
    await chat({
      text: "what is the price of bitcoin now",
      db,
      provider: fakeProvider(requests),
      web: fixtureWeb(
        {
          results: [
            {
              title: "Bitcoin today",
              url: "https://example.com/btc",
              date: DATE,
              snippet: "Bitcoin is 91,240 dollars today.",
            },
          ],
        },
        webCalls,
      ),
      now: () => NOW,
      timezone: TZ,
    });
    const messages = requests[0]?.messages || [];
    const prompt = messages.map((message) => String(message.content ?? "")).join("\n");
    return {
      memoryInPrompt: prompt.includes("Bitcoin is worth 60,000 dollars"),
      memoryAgeShown: /saved \d+\s+(day|days|month|months|year|years) ago/i.test(prompt),
      memoryTagsInPrompt: prompt.includes('"volatile"'),
      freshnessInPrompt: messages.some(
        (message) =>
          message.role === "system" &&
          String(message.content ?? "").startsWith(`${FRESH_MARKER}, just now`),
      ),
    };
  } finally {
    db.close();
    if (previousPersona === undefined) delete process.env.SPECTRA_PERSONA_PATH;
    else process.env.SPECTRA_PERSONA_PATH = previousPersona;
    rmSync(dir, { recursive: true, force: true });
  }
}

function pct(value, total) {
  if (!total) return "n/a";
  return `${Math.round((value / total) * 100)}% (${value}/${total})`;
}

const rows = [];
for (const caseFixture of CASES) rows.push(await runCase(caseFixture));

const should = rows.filter((row) => row.shouldCheck);
const controls = rows.filter((row) => !row.shouldCheck);
const truePositive = should.filter((row) => row.triggered);
const falseNegative = should.filter((row) => !row.triggered);
const falsePositive = controls.filter((row) => row.triggered);
const trueNegative = controls.filter((row) => !row.triggered);
const triggeredWithResults = truePositive.filter((row) => row.resultCount > 0);
const badQueries = truePositive.filter((row) => !row.queryHasTerms);
const grounded = truePositive.filter((row) => row.groundedInPrompt);
const ordered = truePositive.filter((row) => row.freshBeforeUser === true);
const dateAndCutoff = truePositive.filter((row) => row.dateInPrompt && row.cutoffInPrompt);
const datedResults = triggeredWithResults.filter((row) => row.resultDateCount > 0);
const surfacedDates = datedResults.filter((row) => row.resultDateInPrompt);
const emptyPaths = truePositive.filter((row) => row.resultCount === 0);
const years = truePositive.filter((row) => row.queryHasYear);

const roundFresh = await probeToolRounds("what is the price of bitcoin now");
const roundOrdinary = await probeToolRounds("tell me a joke");
const staleMemory = await probeStaleMemory();

const header = ["case", "should", "trig", "qOK", "grnd", "order", "date", "cut", "note", "query"];
console.log(header.join("\t"));
for (const row of rows) {
  console.log(
    [
      row.id,
      row.shouldCheck ? "yes" : "no",
      row.triggered ? "YES" : "no",
      row.shouldCheck ? (row.queryHasTerms ? "ok" : "BAD") : "-",
      row.triggered ? (row.groundedInPrompt ? "yes" : "NO") : "-",
      row.freshBeforeUser === null ? "-" : row.freshBeforeUser ? "before" : "AFTER",
      row.dateInPrompt ? "yes" : "NO",
      row.cutoffInPrompt ? "yes" : "NO",
      row.failureNoteInPrompt ? "yes" : "no",
      row.query,
    ].join("\t"),
  );
}

console.log("\n=== SUMMARY (offline, injected fixture results) ===");
console.log(`cases=${rows.length} should_check=${should.length} controls=${controls.length}`);
console.log(
  `regex: TP=${truePositive.length} FN=${falseNegative.length} (${pct(falseNegative.length, should.length)}) FP=${falsePositive.length} (${pct(falsePositive.length, controls.length)}) TN=${trueNegative.length}`,
);
if (falseNegative.length) console.log(`false_negatives=${falseNegative.map((row) => row.id).join(",")}`);
if (falsePositive.length) console.log(`false_positives=${falsePositive.map((row) => row.id).join(",")}`);
console.log(`bad_query_terms among triggered should=${pct(badQueries.length, truePositive.length)}`);
console.log(`query includes current year among triggered should=${pct(years.length, truePositive.length)}`);
console.log(`grounded results reached prompt among triggered should=${pct(grounded.length, truePositive.length)}`);
console.log(`fresh block before user message among triggered should=${pct(ordered.length, truePositive.length)}`);
console.log(`today + cutoff in prompt among triggered should=${pct(dateAndCutoff.length, truePositive.length)}`);
console.log(`result date surfaced in prompt=${pct(surfacedDates.length, datedResults.length)} of returns that had a date`);
console.log(`empty-result failure note reached prompt=${pct(emptyPaths.filter((row) => row.failureNoteInPrompt).length, emptyPaths.length)}`);
console.log(`tool rounds with freshness=${JSON.stringify(roundFresh)} ordinary=${JSON.stringify(roundOrdinary)}`);
console.log(`stale memory probe=${JSON.stringify(staleMemory)}`);
console.log("\nCause groups:");
console.log(`1 not triggered: ${falseNegative.length}/${should.length}`);
console.log(`2 triggered but query lacks expected subject: ${badQueries.length}/${truePositive.length}`);
console.log(`3 fixture search returned no usable rows: ${emptyPaths.length}/${truePositive.length} (live search quality not measured)`);
console.log(`4 results present but absent from prompt/ordering: ${triggeredWithResults.filter((row) => !row.groundedInPrompt).length}/${triggeredWithResults.length}`);
console.log(`5 freshness tool-round probe: ${roundFresh.modelCalls} model calls, same as ordinary ${roundOrdinary.modelCalls}`);
console.log(`6 stale memory label: age shown=${staleMemory.memoryAgeShown}; memory present=${staleMemory.memoryInPrompt}`);
