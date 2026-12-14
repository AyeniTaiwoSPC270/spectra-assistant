import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { looksLikeSecret, runSetup } from "../setup.js";

const KEY = `sk-ant-api03-${"x".repeat(90)}`;

function fake(answers) {
  const seen = [];
  return {
    seen,
    write: (text) => seen.push(String(text)),
    prompt: async (question) => {
      seen.push(String(question));
      return answers.shift() ?? "";
    },
  };
}
const home = () => mkdtempSync(path.join(os.tmpdir(), "setup-home-"));

test("looksLikeSecret catches keys, long strings and anything with spaces, and lets real model names through", () => {
  for (const bad of [KEY, "sk-or-v1-abc", "gsk_abc123", "AIzaSyABC", "xai-abc", "two words", "x".repeat(81)]) assert.equal(looksLikeSecret(bad), true, bad);
  for (const good of ["claude-haiku-5-5", "claude-sonnet-5-5", "qwen2.5-coder", "anthropic/claude-haiku-5.5", "gpt-4o-mini", "llama3.1:8b"]) assert.equal(looksLikeSecret(good), false, good);
});

test("a key typed at the model question is refused, the question is asked again, and the key is never echoed", async () => {
  const dir = home();
  try {
    const terminal = fake(["anthropic", KEY, "claude-haiku-5-5", KEY]);
    const config = await runSetup({ terminal, home: dir });
    assert.equal(config.model, "claude-haiku-5-5");
    assert.equal(config.apiKey, KEY);
    const printed = terminal.seen.join("\n");
    assert.match(printed, /looks like an API key/i);
    assert.ok(!printed.includes(KEY), "the key was printed back");
    assert.equal(JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8")).model, "claude-haiku-5-5");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("three bad model answers fall back to the provider's default instead of saving a key as the model", async () => {
  const dir = home();
  try {
    const config = await runSetup({ terminal: fake(["anthropic", KEY, KEY, KEY, KEY]), home: dir });
    assert.equal(config.model, "claude-sonnet-5-5");
    assert.equal(config.apiKey, KEY);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an already-saved model that is really a key is not shown in the prompt and is replaced by the default", async () => {
  const dir = home();
  try {
    const terminal = fake(["", "", ""]);
    const config = await runSetup({ terminal, home: dir, existing: { provider: "anthropic", model: KEY, apiKey: KEY } });
    const printed = terminal.seen.join("\n");
    assert.ok(!printed.includes(KEY), "the saved key-as-model was printed");
    assert.equal(config.model, "claude-sonnet-5-5");
    assert.equal(config.apiKey, KEY, "the saved key is kept when Enter is pressed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a normal setup is unchanged", async () => {
  const dir = home();
  try {
    const config = await runSetup({ terminal: fake(["1", "claude-haiku-5-5", "sk-ant-short"]), home: dir });
    assert.deepEqual(config, { provider: "anthropic", model: "claude-haiku-5-5", apiKey: "sk-ant-short", baseUrl: "" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
