import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveInside, writablePath } from "../lib/spectra/coding/paths.js";

function repo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-paths-"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "index.js"), "export const a = 1;\n");
  const outside = mkdtempSync(path.join(os.tmpdir(), "spectra-code-outside-"));
  writeFileSync(path.join(outside, "secret.txt"), "no\n");
  return { dir, outside };
}

test("ordinary relative paths resolve inside the repo", () => {
  const { dir, outside } = repo();
  try {
    const ok = resolveInside(dir, "src/index.js");
    assert.equal(ok.ok, true);
    assert.equal(ok.relative, "src/index.js");
    assert.equal(path.basename(ok.path), "index.js");
    assert.equal(resolveInside(dir, "src/missing.js").relative, "src/missing.js");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("escapes are refused: parent, absolute, drive letter, symlink", () => {
  const { dir, outside } = repo();
  try {
    for (const bad of ["../secret.txt", "src/../../secret.txt", "/etc/passwd", "C:/Windows/win.ini", ""])
      assert.equal(resolveInside(dir, bad).ok, false, bad);
    assert.equal(resolveInside(dir, "../secret.txt").code, "OUTSIDE_REPO");
    assert.equal(resolveInside(dir, "").code, "BAD_PATH");
    let linked = true;
    try {
      symlinkSync(outside, path.join(dir, "link"), "dir");
    } catch {
      linked = false;
    }
    if (linked) assert.equal(resolveInside(dir, "link/secret.txt").code, "OUTSIDE_REPO");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("secrets and git or harness internals are never writable", () => {
  const { dir, outside } = repo();
  try {
    assert.equal(resolveInside(dir, "config.env").code, "SECRET_PATH");
    assert.equal(resolveInside(dir, ".env").code, "SECRET_PATH");
    assert.equal(resolveInside(dir, "data/spectra.db").code, "SECRET_PATH");
    assert.equal(writablePath(".git/config"), false);
    assert.equal(writablePath(".spectra/code.json"), false);
    assert.equal(writablePath("node_modules/x/index.js"), false);
    assert.equal(writablePath("src/index.js"), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
