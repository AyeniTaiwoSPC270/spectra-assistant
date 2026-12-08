import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLspClient } from "../lib/spectra/coding/lsp/client.js";

const stub = path.join(path.dirname(fileURLToPath(import.meta.url)), "helpers", "lspStub.js");
const start = (extra = [], options = {}) => createLspClient({ command: process.execPath, args: [stub, ...extra], rootUri: "file:///repo", ...options });

test("initialize answers with the server's capabilities", async () => {
  const client = start();
  try {
    const ready = await client.initialize();
    assert.equal(ready.ok, true);
    assert.equal(ready.capabilities.definitionProvider, true);
  } finally {
    await client.close();
  }
});

test("positions are one-based in and out, converted to the protocol's zero-based lines", async () => {
  const client = start();
  try {
    await client.initialize();
    assert.deepEqual((await client.definition("a.js", 5, 1)).locations, [{ path: "a.js", line: 5 }]);
    const refs = await client.references("a.js", 5, 1);
    assert.deepEqual(refs.locations, [{ path: "a.js", line: 5 }, { path: "src/b.js", line: 10 }]);
    const hover = await client.hover("a.js", 5, 1);
    assert.equal(hover.text, "function add(a, b): number", "markdown fences are stripped to plain text");
  } finally {
    await client.close();
  }
});

test("diagnostics arrive after the file is opened and come back as line, severity and message", async () => {
  const client = start();
  try {
    await client.initialize();
    client.didOpen({ path: "a.js", text: "x\n", languageId: "javascript" });
    const found = await client.diagnostics("a.js", { waitMs: 2_000 });
    assert.deepEqual(found.diagnostics, [{ line: 3, severity: "error", message: "Cannot find name 'x'." }]);
    assert.deepEqual((await client.diagnostics("nothing.js")).diagnostics, []);
  } finally {
    await client.close();
  }
});

test("document and workspace symbols are listed", async () => {
  const client = start();
  try {
    await client.initialize();
    const inFile = await client.symbols({ path: "a.js" });
    assert.deepEqual(inFile.symbols, [{ name: "add", kind: 12, path: "a.js", line: 1 }]);
    const inWorkspace = await client.symbols({ query: "add" });
    assert.deepEqual(inWorkspace.symbols, [{ name: "add", kind: 12, path: "a.js", line: 1 }]);
  } finally {
    await client.close();
  }
});

test("an unknown method is an LSP_ERROR, not an exception", async () => {
  const client = start();
  try {
    await client.initialize();
    const answered = await client.call("textDocument/rename", {});
    assert.equal(answered.ok, false);
    assert.equal(answered.code, "LSP_ERROR");
    assert.match(answered.message, /Method not found/);
    assert.equal((await client.definition("a.js", 5, 1)).ok, true, "the connection is fine afterwards");
  } finally {
    await client.close();
  }
});

test("frames split across chunks, even inside the header, are put back together", async () => {
  const client = start(["--chunk"]);
  try {
    assert.equal((await client.initialize()).ok, true);
    assert.deepEqual((await client.definition("a.js", 5, 1)).locations, [{ path: "a.js", line: 5 }]);
  } finally {
    await client.close();
  }
});

test("a request the server never answers times out instead of hanging", async () => {
  // Starting a child process can be slow on a busy machine, so only the request under test gets a short timeout.
  const client = start(["--hang-hover"], { timeoutMs: 10_000 });
  try {
    await client.initialize();
    const started = Date.now();
    const answered = await client.call("textDocument/hover", { textDocument: { uri: "file:///repo/a.js" }, position: { line: 0, character: 0 } }, 150);
    assert.deepEqual(answered, { ok: false, code: "LSP_TIMEOUT" });
    assert.ok(Date.now() - started < 2_000);
    assert.equal((await client.definition("a.js", 5, 1)).ok, true, "a timed-out request does not wedge the connection");
  } finally {
    await client.close();
  }
});

test("a dead process answers LSP_CLOSED immediately, and close() is safe to call twice", async () => {
  const client = start();
  await client.initialize();
  await client.close();
  assert.equal(client.closed, true);
  assert.deepEqual(await client.definition("a.js", 1, 1), { ok: false, code: "LSP_CLOSED" });
  await client.close();
  const never = createLspClient({ command: "this-binary-does-not-exist-spectra", rootUri: "file:///repo", spawnImpl: spawn });
  assert.equal((await never.initialize()).ok, false);
  await never.close();
});

test("a frame larger than the cap is refused and ends the connection", async () => {
  const script = "process.stdout.write('Content-Length: 99999999\\r\\n\\r\\n'); setInterval(() => {}, 1000);";
  const client = createLspClient({ command: process.execPath, args: ["-e", script], rootUri: "file:///repo", maxBytes: 1024, timeoutMs: 2_000 });
  const answered = await client.initialize();
  assert.deepEqual(answered, { ok: false, code: "LSP_TOO_LARGE" });
  assert.equal(client.closed, true);
  await client.close();
});
