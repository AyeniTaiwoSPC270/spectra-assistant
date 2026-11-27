import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { allowedUrls, removeFabricatedLinks, urlsIn } from "../lib/spectra/sources.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-sources-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a link that was never in the turn is removed, a real one stays", () => {
  const allowed = allowedUrls([
    { role: "system", content: "Search results: https://real.example/story" },
    { role: "user", content: "look at https://sent.example/page" },
  ]);
  const { text, dropped } = removeFabricatedLinks(
    "It was reported here: https://real.example/story and also https://invented.example/claim.",
    allowed,
  );
  assert.match(text, /real\.example\/story/);
  assert.doesNotMatch(text, /invented\.example/);
  assert.deepEqual(dropped, ["https://invented.example/claim"]);
});

test("urls are compared without the punctuation that follows them", () => {
  assert.deepEqual([...urlsIn("see (https://a.example/x).")], ["https://a.example/x"]);
});

test("an answer with only an invented source does not send that link", async () => {
  await withDb(async (db) => {
    const provider = {
      async generate() {
        return {
          text: "The result was confirmed by https://not-a-real-site.example/report.",
          toolCalls: [],
          model: "mock/model",
          usage: null,
        };
      },
    };
    const result = await chat({
      text: "did that happen",
      transport: "whatsapp",
      db,
      provider,
      now: () => 2000,
      channels: { whatsapp: { self: "2348000000000" } },
    });
    assert.doesNotMatch(result.text, /not-a-real-site/);
    const audit = db.prepare("SELECT detail FROM audit_log WHERE event = 'fabricated_source_removed'").get();
    assert.ok(audit);
    assert.match(audit.detail, /not-a-real-site/);
  });
});

test("being told he is wrong triggers a fresh check before she answers", async () => {
  await withDb(async (db) => {
    const calls = [];
    const web = {
      toolDefinitions: [],
      handles: () => false,
      async execute(name, args) {
        calls.push({ name, args });
        return {
          ok: true,
          query: args.query,
          results: [{ title: "Fixture list", url: "https://real.example/fixtures", snippet: "The match is on Saturday." }],
          text: "Web results",
        };
      },
    };
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        return { text: "You're right — it's Saturday, not Sunday.", toolCalls: [], model: "m", usage: null };
      },
    };
    await chat({
      text: "that's wrong, the match is on saturday",
      transport: "whatsapp",
      db,
      provider,
      web,
      now: () => 2000,
      channels: { whatsapp: { self: "2348000000000" } },
    });
    assert.ok(calls.length >= 1, "a correction must be checked, not re-asserted");
    const system = requests[0].messages.map((message) => message.content).join("\n");
    assert.match(system, /I say plainly that I was wrong/);
  });
});
