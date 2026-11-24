#!/usr/bin/env node
/**
 * Measure memory retrieval with and without the reranker.
 *
 *   node scripts/eval-retrieval.js
 *   SPECTRA_RERANK_URL=... SPECTRA_RERANK_KEY=... node scripts/eval-retrieval.js
 *
 * Seeds a temporary database with the labelled memories in the fixture, retrieves the
 * top eight candidates for each query, and reports hit@5. With no reranker configured
 * it honestly prints one column: the hybrid order. This is an operator script, not a
 * test; it never touches the owner's real database.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openSpectraDb } from "../lib/spectra/db.js";
import { remember, retrieveMemories } from "../lib/spectra/memory.js";
import { createReranker } from "../lib/spectra/rerank.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(readFileSync(path.join(here, "..", "tests", "fixtures", "retrieval-cases.json"), "utf8"));
const filler = [
  "The office internet is with Starlink and has been stable.",
  "I take my coffee without sugar.",
  "My favourite football team is Arsenal.",
  "The Lagos apartment rent is due in January.",
  "I keep passport scans in the yellow folder.",
  "The team standup is on Tuesdays at ten.",
  "My mother's birthday is in September.",
  "The car insurance renews in June.",
  "I use a MacBook Air for most writing.",
  "The plumber's number is saved under Emeka.",
  "My gym membership paused in October.",
  "The NAMMES exco group is for announcements only.",
];

const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-retrieval-eval-"));
const db = openSpectraDb(path.join(dir, "eval.db"));
try {
  for (const entry of cases) remember(db, entry.expected, [], Date.now());
  for (const text of filler) remember(db, text, [], Date.now());
  const reranker = createReranker({ env: process.env });
  let hitHybrid = 0;
  let hitReranked = 0;
  let compared = 0;
  for (const entry of cases) {
    const candidates = retrieveMemories(db, entry.query, { limit: 25 });
    const hybrid = candidates.slice(0, 8);
    const ranked = reranker ? (await reranker.rerank(entry.query, candidates)).slice(0, 8) : hybrid;
    const inHybrid = hybrid.slice(0, 5).some((item) => item.content === entry.expected);
    const inRanked = ranked.slice(0, 5).some((item) => item.content === entry.expected);
    if (inHybrid) hitHybrid += 1;
    if (inRanked) hitReranked += 1;
    compared += 1;
    console.log(`${inHybrid ? "hybrid ok " : "hybrid MISS"} ${inRanked ? "rerank ok " : "rerank MISS"}  ${entry.query}`);
  }
  const pct = (value) => `${((value / compared) * 100).toFixed(1)}%`;
  console.log("");
  console.log(`Cases:            ${compared}`);
  console.log(`Hybrid hit@5:     ${hitHybrid}/${compared} (${pct(hitHybrid)})`);
  console.log(
    reranker
      ? `Reranked hit@5:   ${hitReranked}/${compared} (${pct(hitReranked)})`
      : "Reranked hit@5:   not configured (set SPECTRA_RERANK_URL/KEY or SPECTRA_ROUTE_RERANK)",
  );
  console.log("Keep the reranker off by default unless the second column is clearly better.");
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
