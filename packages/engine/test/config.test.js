import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describeConfig, isConfigured, loadConfig, saveConfig } from "../src/config.js";

const temp = () => mkdtempSync(path.join(os.tmpdir(), "engine-config-"));

test("defaults when nothing is configured", () => {
  const home = temp();
  try {
    const config = loadConfig({ home, env: {} });
    assert.equal(config.provider, "anthropic");
    assert.equal(config.apiKey, "");
    assert.equal(config.maxTokens, 8192);
    assert.equal(config.maxIterations, 120);
    assert.equal(isConfigured(config), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a saved config is read back, and env vars win over the file", () => {
  const home = temp();
  try {
    saveConfig({ home, config: { provider: "openai-compatible", model: "m1", apiKey: "sk-file-1234", baseUrl: "https://example.test/v1" } });
    const fromFile = loadConfig({ home, env: {} });
    assert.equal(fromFile.model, "m1");
    assert.equal(isConfigured(fromFile), true);
    const overridden = loadConfig({ home, env: { SPECTRA_CODE_MODEL: "m2", SPECTRA_CODE_API_KEY: "sk-env-9999" } });
    assert.equal(overridden.model, "m2");
    assert.equal(overridden.apiKey, "sk-env-9999");
    assert.equal(overridden.baseUrl, "https://example.test/v1");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("ollama needs a model but no key", () => {
  const home = temp();
  try {
    const config = loadConfig({ home, env: { SPECTRA_CODE_PROVIDER: "ollama", SPECTRA_CODE_MODEL: "qwen2.5-coder" } });
    assert.equal(config.baseUrl, "http://localhost:11434/v1");
    assert.equal(isConfigured(config), true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the file is private on systems that support modes, and the key is masked when described", () => {
  const home = temp();
  try {
    saveConfig({ home, config: { provider: "anthropic", model: "m", apiKey: "sk-ant-secret-ABCD" } });
    const file = path.join(home, "config.json");
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o077, 0);
    assert.match(readFileSync(file, "utf8"), /sk-ant-secret-ABCD/);
    const shown = JSON.stringify(describeConfig(loadConfig({ home, env: {} })));
    assert.ok(!shown.includes("sk-ant-secret-ABCD"));
    assert.match(shown, /ABCD/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a broken config file is ignored rather than crashing", () => {
  const home = temp();
  try {
    saveConfig({ home, config: { provider: "anthropic", model: "m", apiKey: "k" } });
    const config = loadConfig({ home, env: {}, read: () => "{not json" });
    assert.equal(config.apiKey, "");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
