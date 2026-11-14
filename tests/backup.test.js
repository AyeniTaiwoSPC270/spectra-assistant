import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createEncryptedBackup, restoreEncryptedBackup } from "../lib/spectra/backup.js";

const PASSPHRASE = "correct horse battery staple";

function addGoal(db, title, timestamp) {
  db.prepare("INSERT INTO goals(title, created_at) VALUES (?, ?)").run(title, timestamp);
}

test("encrypted backup snapshots SQLite and restores session, docs, and Mellow settings", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-backup-test-"));
  const dbPath = path.join(root, "data", "spectra.db");
  const backupDir = path.join(root, "backups");
  try {
    mkdirSync(path.join(root, "session"), { recursive: true });
    mkdirSync(path.join(root, "data", "docs", "1"), { recursive: true });
    writeFileSync(path.join(root, "session", "creds.json"), "session-before");
    writeFileSync(path.join(root, "data", "docs", "1", "v1.md"), "doc-before");
    writeFileSync(path.join(root, "data", "perms.json"), "permissions-before");
    writeFileSync(path.join(root, "data", "sudo.json"), "sudo-before");
    let db = openSpectraDb(dbPath);
    addGoal(db, "Before backup", 1);
    db.close();

    const backup = await createEncryptedBackup({
      root,
      backupDir,
      dbPath,
      passphrase: PASSPHRASE,
      now: new Date("2026-11-01T00:00:00Z"),
    });
    // Windows cannot set POSIX file modes (chmod only toggles read-only).
    if (process.platform !== "win32") assert.equal(statSync(backup.filePath).mode & 0o777, 0o600);
    assert.notEqual(readFileSync(backup.filePath).includes(Buffer.from("session-before")), true);
    await assert.rejects(
      restoreEncryptedBackup({ filePath: backup.filePath, root, passphrase: "wrong passphrase", confirm: true }),
      /authentication failed/,
    );

    writeFileSync(path.join(root, "session", "creds.json"), "session-after");
    writeFileSync(path.join(root, "data", "docs", "1", "v1.md"), "doc-after");
    db = openSpectraDb(dbPath);
    addGoal(db, "After backup", 2);
    db.close();

    const restored = await restoreEncryptedBackup({
      filePath: backup.filePath,
      root,
      passphrase: PASSPHRASE,
      confirm: true,
    });
    assert.equal(restored.restored, true);
    assert.equal(readFileSync(path.join(root, "session", "creds.json"), "utf8"), "session-before");
    assert.equal(readFileSync(path.join(root, "data", "docs", "1", "v1.md"), "utf8"), "doc-before");
    assert.equal(readFileSync(path.join(root, "data", "perms.json"), "utf8"), "permissions-before");
    assert.equal(readFileSync(path.join(root, "data", "sudo.json"), "utf8"), "sudo-before");
    db = openSpectraDb(dbPath);
    assert.deepEqual(db.prepare("SELECT title FROM goals ORDER BY id").all(), [{ title: "Before backup" }]);
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("backup refuses a symlinked data directory instead of writing outside the app root", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-backup-link-test-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "spectra-backup-outside-test-"));
  try {
    writeFileSync(path.join(outside, "sentinel.txt"), "untouched");
    try {
      symlinkSync(outside, path.join(root, "data"), "dir");
    } catch (error) {
      if (error.code === "EPERM") {
        rmSync(root, { recursive: true, force: true });
        rmSync(outside, { recursive: true, force: true });
        t.skip("creating symlinks requires elevated privileges on this platform");
        return;
      }
      throw error;
    }
    await assert.rejects(createEncryptedBackup({ root, passphrase: PASSPHRASE }), /symbolic-link/);
    assert.equal(readFileSync(path.join(outside, "sentinel.txt"), "utf8"), "untouched");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("restore refuses to modify files without explicit confirmation", async () => {
  await assert.rejects(restoreEncryptedBackup({ filePath: "ignored", passphrase: PASSPHRASE }), /destructive/);
});
