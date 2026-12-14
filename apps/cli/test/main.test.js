import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { main } from "../main.js";

const run = async ({ argv, lines = [], model, env = {} }) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "cli-home-"));
  const dir = mkdtempSync(path.join(os.tmpdir(), "cli-work-"));
  const input = new PassThrough();
  const output = new PassThrough();
  let text = "";
  output.on("data", (chunk) => { text += chunk.toString(); });
  const fake = model ?? { label: "ollama:m", generate: async () => ({ text: "hello from the model", toolCalls: [] }) };
  const done = main([...argv, dir], {
    input, output, home, cwd: dir, env: { SPECTRA_CODE_PROVIDER: "ollama", SPECTRA_CODE_MODEL: "m", ...env },
    createModelImpl: () => fake,
  });
  for (const line of lines) input.write(`${line}\n`);
  input.end();
  const code = await done;
  rmSync(home, { recursive: true, force: true });
  rmSync(dir, { recursive: true, force: true });
  return { code, text };
};

test("--print runs one task and prints what the model said", async () => {
  const { code, text } = await run({ argv: ["--print", "say hi"] });
  assert.equal(code, 0);
  assert.match(text, /hello from the model/);
});

test("/help lists the slash commands and /quit exits cleanly", async () => {
  const { code, text } = await run({ argv: [], lines: ["/help", "/quit"] });
  assert.equal(code, 0);
  for (const command of ["/mode", "/plan", "/undo", "/diff", "/model", "/resume", "/help", "/quit"]) assert.ok(text.includes(command), command);
});

test("/mode with a name switches mode, and an unknown one is refused", async () => {
  const { text } = await run({ argv: [], lines: ["/mode acceptEdits", "/mode nonsense", "/quit"] });
  assert.match(text, /mode acceptEdits/);
  assert.match(text, /unknown mode/i);
});

test("input that ends without /quit leaves cleanly", async () => {
  const { code } = await run({ argv: [], lines: ["/help"] });
  assert.equal(code, 0);
});

test("a missing key stops with a pointer to setup instead of a stack trace", async () => {
  const { code, text } = await run({ argv: ["--print", "x"], env: { SPECTRA_CODE_PROVIDER: "anthropic", SPECTRA_CODE_MODEL: "", SPECTRA_CODE_API_KEY: "" } });
  assert.notEqual(code, 0);
  assert.match(text, /not set up|setup/i);
});

test("a failed turn exits non-zero in --print mode and says why", async () => {
  const model = { label: "ollama:m", generate: async () => { throw Object.assign(new Error("The provider rejected the API key."), { code: "BAD_KEY" }); } };
  const { code, text } = await run({ argv: ["--print", "x"], model });
  assert.equal(code, 1);
  assert.match(text, /rejected the API key/);
});

test("a boolean flag does not swallow the folder that follows it", async () => {
  const { code, text } = await run({ argv: ["--yolo", "--print", "say hi"] });
  assert.equal(code, 0);
  assert.match(text, /hello from the model/);
});

test("/preview with nothing running says so, and /preview stop is harmless", async () => {
  const { text } = await run({ argv: [], lines: ["/preview", "/preview stop", "/quit"] });
  assert.match(text, /no preview/i);
  assert.match(text, /nothing to stop/i);
});

test("/help lists /preview", async () => {
  const { text } = await run({ argv: [], lines: ["/help", "/quit"] });
  assert.ok(text.includes("/preview"));
});

test("a folder that does not exist is said so plainly, not as a raw mkdir error", async () => {
  const missing = path.join(os.tmpdir(), `spectra-code-no-such-folder-${process.pid}-${Date.now()}`);
  const { code, text } = await run({ argv: [missing] });
  assert.equal(code, 1);
  assert.match(text, /does not exist/i);
  assert.match(text, /mkdir|create/i);
  assert.ok(!/ENOENT/.test(text));
});

test("a folder path with a line break in it is explained (it wrapped when copied)", async () => {
  const { code, text } = await run({ argv: ["C:\Users\me\n  Desktop\try"] });
  assert.equal(code, 1);
  assert.match(text, /line break/i);
});

test("a path that is a file, not a folder, is refused plainly", async () => {
  const file = path.join(os.tmpdir(), `spectra-code-a-file-${process.pid}.txt`);
  writeFileSync(file, "x");
  try {
    const { code, text } = await run({ argv: [file] });
    assert.equal(code, 1);
    assert.match(text, /not a folder/i);
  } finally {
    rmSync(file, { force: true });
  }
});
