import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createDocumentFromBrief } from "../lib/spectra/docs.js";

function tempRoot() {
  const dir = mkdtempSync(path.join(tmpdir(), "spectra-docs-test-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a document survives one bad model response by retrying once", async () => {
  const db = openSpectraDb(":memory:");
  const { dir, cleanup } = tempRoot();
  let calls = 0;
  const provider = {
    async generate() {
      calls += 1;
      if (calls === 1) {
        const error = new Error("OpenRouter response did not contain a chat message");
        error.code = "INVALID_PROVIDER_RESPONSE";
        throw error;
      }
      return { text: "# Tools\n\n- web_search\n- get_weather\n", toolCalls: [] };
    },
  };
  try {
    const result = await createDocumentFromBrief({
      db,
      provider,
      title: "Tool list",
      brief: "list two tools",
      format: "md",
      now: 1_700_000_000_000,
      docsRoot: dir,
    });
    assert.equal(result.id > 0, true);
    assert.equal(calls, 2);
    const stored = db.prepare("SELECT markdown FROM document_versions WHERE document_id = ?").get(result.id);
    assert.match(stored.markdown, /web_search/);
  } finally {
    cleanup();
    db.close();
  }
});

test("document generation asks for the long timeout, not the chat one", async () => {
  const db = openSpectraDb(":memory:");
  const { dir, cleanup } = tempRoot();
  let seen = null;
  const provider = {
    async generate(request) {
      seen = request;
      return { text: "# Doc\n\nbody", toolCalls: [] };
    },
  };
  try {
    await createDocumentFromBrief({
      db,
      provider,
      title: "T",
      brief: "b",
      format: "md",
      now: 1,
      docsRoot: dir,
    });
    assert.equal(seen.task, "docs");
    assert.ok(seen.timeoutMs >= 60_000, `expected a long timeout, got ${seen.timeoutMs}`);
  } finally {
    cleanup();
    db.close();
  }
});

test("two bad responses in a row still fail honestly rather than saving junk", async () => {
  const db = openSpectraDb(":memory:");
  const { dir, cleanup } = tempRoot();
  let calls = 0;
  const provider = {
    async generate() {
      calls += 1;
      return { text: "", toolCalls: [] };
    },
  };
  try {
    await assert.rejects(
      () =>
        createDocumentFromBrief({
          db,
          provider,
          title: "Tool list",
          brief: "list two tools",
          format: "md",
          now: 1_700_000_000_000,
          docsRoot: dir,
        }),
      /unusable output/,
    );
    assert.equal(calls, 2);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM documents").get().c, 0);
  } finally {
    cleanup();
    db.close();
  }
});
