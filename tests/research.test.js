import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createResearchTools } from "../lib/spectra/research.js";

function fakeWeb({ results = [], pages = {} } = {}) {
  const calls = [];
  return {
    calls,
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "web_search") return { ok: true, results };
      if (name === "fetch_url") return pages[args.url] ? { ok: true, text: pages[args.url] } : { ok: false, code: "FETCH_FAILED" };
      return { ok: false, code: "UNKNOWN_TOOL" };
    },
  };
}

const RESULTS = [
  { title: "Nvidia earnings", url: "https://news.example/nvda", snippet: "Revenue beat expectations." },
  { title: "Analyst notes", url: "https://analysis.example/nvda", snippet: "Margins held." },
];

test("a brief is a file on disk with its sources, not a wall of chat", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-research-test-"));
  try {
    const web = fakeWeb({ results: RESULTS, pages: { "https://news.example/nvda": "Full article body about revenue." } });
    const research = createResearchTools({ web, docsRoot: dir, now: () => Date.UTC(2026, 10, 20, 10) });
    const result = await research.execute("research_brief", {
      topic: "Nvidia earnings this quarter",
      questions: ["Did revenue beat expectations?"],
    });
    assert.equal(result.ok, true);
    assert.equal(result.name, "nvidia-earnings-this-quarter-2026-11-20.md");
    const body = readFileSync(result.file, "utf8");
    assert.match(body, /# Nvidia earnings this quarter/);
    assert.match(body, /Did revenue beat expectations\?/);
    assert.match(body, /\[Nvidia earnings\]\(https:\/\/news\.example\/nvda\)/);
    assert.match(body, /Full article body about revenue/);
    // Several questions become several searches, but a page is only read once.
    assert.ok(web.calls.filter((call) => call.name === "web_search").length >= 2);
    assert.equal(web.calls.filter((call) => call.name === "fetch_url").length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no sources means no brief, rather than an invented one", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-research-test-"));
  try {
    const research = createResearchTools({ web: fakeWeb({ results: [] }), docsRoot: dir });
    const result = await research.execute("research_brief", { topic: "something obscure" });
    assert.equal(result.ok, false);
    assert.equal(result.code, "NO_SOURCES");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
