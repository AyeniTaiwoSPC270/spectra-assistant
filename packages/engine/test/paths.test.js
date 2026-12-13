import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GENERAL_SECRET_PATH, resolveInside, writablePath } from "../src/paths.js";

test("the harness guard blocks session.ts, the general guard allows it", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "engine-paths-"));
  try {
    assert.equal(resolveInside(root, "src/auth/session.ts").code, "SECRET_PATH");
    assert.equal(resolveInside(root, "src/auth/session.ts", { secretPattern: GENERAL_SECRET_PATH }).ok, true);
    assert.equal(writablePath("src/auth/session.ts", { secretPattern: GENERAL_SECRET_PATH }), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the general guard still protects real secrets and the repo's own rules", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "engine-paths-"));
  try {
    for (const secret of [".env", ".env.local", ".ssh/id_rsa", "deploy/id_ed25519", ".git-credentials"])
      assert.equal(resolveInside(root, secret, { secretPattern: GENERAL_SECRET_PATH }).code, "SECRET_PATH", secret);
    assert.equal(resolveInside(root, ".env.example", { secretPattern: GENERAL_SECRET_PATH }).ok, true);
    assert.equal(writablePath(".git/config", { secretPattern: GENERAL_SECRET_PATH }), false);
    assert.equal(writablePath("node_modules/x/index.js", { secretPattern: GENERAL_SECRET_PATH }), false);
    assert.equal(resolveInside(root, "../escape.txt", { secretPattern: GENERAL_SECRET_PATH }).code, "OUTSIDE_REPO");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
