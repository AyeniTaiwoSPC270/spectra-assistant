import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wantsLegacy } from "../dispatch.js";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "bin", "spectra-code.js");

test("only an explicit --legacy or --server picks the old server-bound script", () => {
  assert.equal(wantsLegacy(["--legacy"]), true);
  assert.equal(wantsLegacy(["--server", "http://x"]), true);
  assert.equal(wantsLegacy(["--ui"]), false);
  assert.equal(wantsLegacy([]), false);
});

test("a leftover SPECTRA_CODE_SERVER setting no longer hijacks the standalone tool", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "dispatch-home-"));
  const dir = mkdtempSync(path.join(os.tmpdir(), "dispatch-work-"));
  try {
    const run = spawnSync(process.execPath, [BIN, "--print", "hi", dir], {
      encoding: "utf8",
      timeout: 30_000,
      env: {
        ...process.env,
        SPECTRA_CODE_HOME: home,
        SPECTRA_CODE_SERVER: "http://127.0.0.1:9",
        SPECTRA_CODE_PROVIDER: "ollama",
        SPECTRA_CODE_MODEL: "m",
        // Nothing listens here, so the standalone tool fails at the provider; the old script would ask for a token instead.
        SPECTRA_CODE_BASE_URL: "http://127.0.0.1:9/v1",
      },
    });
    const out = `${run.stdout}${run.stderr}`;
    assert.ok(!/--server needs --token/.test(out), out);
    assert.match(out, /provider|reach|fetch/i);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--legacy still runs the old script, which then wants its token", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dispatch-legacy-"));
  try {
    const env = { ...process.env, SPECTRA_CODE_SERVER: "http://127.0.0.1:9" };
    delete env.SPECTRA_CODE_TOKEN;
    const run = spawnSync(process.execPath, [BIN, "--legacy", dir], { encoding: "utf8", timeout: 30_000, env });
    assert.match(`${run.stdout}${run.stderr}`, /--server needs --token/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
