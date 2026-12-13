import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createFileAudit } from "../src/audit.js";
import { createDriver } from "../src/driver.js";
import { createOpenAiCompatibleModel } from "../src/model/openaiCompatible.js";

const KEY = "sk-live-SUPERSECRET-0123456789";

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
}

test("the key is in neither the project folder, the store, the audit file nor an error", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "engine-secret-home-"));
  const project = mkdtempSync(path.join(os.tmpdir(), "engine-secret-proj-"));
  const store = openStore(path.join(home, "sessions.db"));
  try {
    // A provider that rejects the key and echoes it back, the worst case for a leak.
    const fetchImpl = async () => new Response(JSON.stringify({ error: { message: `bad key ${KEY}` } }), { status: 401, headers: { "content-type": "application/json" } });
    const model = createOpenAiCompatibleModel({ apiKey: KEY, baseUrl: "https://llm.test/v1", model: "m", fetchImpl, sleep: async () => {} });
    const front = { approve: async () => true, ask: async () => [], reviewPlan: async () => ({ decision: "approve" }) };
    const driver = createDriver({ root: project, store, model, front, config: {}, auditFn: createFileAudit(path.join(home, "audit.log")) });
    const result = await driver.send("build me a small tool");
    assert.equal(result.status, "failed");
    assert.ok(!result.text.includes(KEY), "the error text must not carry the key");
    store.close();
    for (const file of [...walk(home), ...walk(project)]) {
      assert.ok(!readFileSync(file).includes(KEY), `${file} contains the key`);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  }
});

test("the engine cannot write into .git, node_modules or the repo's own rules, even in acceptEdits", async () => {
  const project = mkdtempSync(path.join(os.tmpdir(), "engine-guard-"));
  const home = mkdtempSync(path.join(os.tmpdir(), "engine-guard-home-"));
  const store = openStore(path.join(home, "s.db"));
  // A folder with a project in it is an edit, so the scripted replies below go to the loop, not the classifier.
  writeFileSync(path.join(project, "package.json"), "{}");
  try {
    const calls = ["node_modules/x/index.js", ".git/hooks/pre-commit", ".spectra/code.json", ".env"].map((p, i) => ({ id: `c${i}`, name: "write_file", args: { path: p, content: "x" } }));
    const replies = [{ text: "", toolCalls: calls }, { text: "done", toolCalls: [] }];
    const model = { generate: async () => replies.shift() };
    const front = { approve: async () => true };
    const driver = createDriver({ root: project, store, model, front, config: {} });
    driver.setMode("acceptEdits");
    await driver.send("write them");
    const results = driver.sessions.events(driver.session.id).filter((e) => e.kind === "tool_result").map((e) => e.result_code);
    assert.deepEqual(results, ["NOT_WRITABLE", "NOT_WRITABLE", "NOT_WRITABLE", "SECRET_PATH"]);
  } finally {
    store.close();
    rmSync(project, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
