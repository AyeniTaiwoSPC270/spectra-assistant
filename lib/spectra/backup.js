import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, copyFile, lstat, mkdir, mkdtemp, open, readdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline, finished } from "node:stream/promises";
import * as tar from "tar";
import { openSpectraDb } from "./db.js";

const MAGIC = Buffer.from("SPB1");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + SALT_BYTES + IV_BYTES;
const SNAPSHOT_NAME_PREFIX = "spectra.restore-snapshot-";

function deriveKey(passphrase, salt) {
  if (typeof passphrase !== "string" || passphrase.trim().length < 12)
    throw new TypeError("SPECTRA_BACKUP_PASSPHRASE must contain at least 12 characters");
  return scryptSync(passphrase, salt, 32);
}

async function encryptFile(sourcePath, destinationPath, passphrase) {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  const output = createWriteStream(destinationPath, { flags: "wx", mode: 0o600 });
  const outputFinished = finished(output);
  output.write(Buffer.concat([MAGIC, salt, iv]));
  cipher.pipe(output, { end: false });
  try {
    await pipeline(createReadStream(sourcePath), cipher);
    output.end(cipher.getAuthTag());
    await outputFinished;
  } catch (error) {
    output.destroy(error);
    await outputFinished.catch(() => {});
    throw error;
  }
}

async function decryptFile(sourcePath, destinationPath, passphrase) {
  const file = await open(sourcePath, "r");
  const info = await file.stat();
  if (info.size < HEADER_BYTES + TAG_BYTES) throw new Error("Backup file is truncated");
  const header = Buffer.alloc(HEADER_BYTES);
  const tag = Buffer.alloc(TAG_BYTES);
  try {
    await file.read(header, 0, header.length, 0);
    await file.read(tag, 0, tag.length, info.size - TAG_BYTES);
  } finally {
    await file.close();
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Backup format is not supported");
  const salt = header.subarray(MAGIC.length, MAGIC.length + SALT_BYTES);
  const iv = header.subarray(MAGIC.length + SALT_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  decipher.setAuthTag(tag);
  const output = createWriteStream(destinationPath, { flags: "wx", mode: 0o600 });
  try {
    await pipeline(
      createReadStream(sourcePath, { start: HEADER_BYTES, end: info.size - TAG_BYTES - 1 }),
      decipher,
      output,
    );
  } catch (error) {
    await rm(destinationPath, { force: true });
    throw new Error("Backup authentication failed; passphrase or file is invalid", { cause: error });
  }
}

async function assertNoSymlinkAncestors(root, target) {
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative))
    throw new Error("Backup path escapes the application root");
  let current = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const info = await lstat(current).catch((error) => {
      if (error?.code === "ENOENT") return null;
      throw error;
    });
    if (info?.isSymbolicLink()) throw new Error("Backup refuses symbolic-link paths");
  }
}

function archiveFilter(entryPath, entry) {
  const rawPath = String(entryPath).replaceAll("\\", "/");
  const normalized = path.posix.normalize(rawPath);
  if (
    rawPath.split("/").includes("..") ||
    normalized.startsWith("../") ||
    normalized.startsWith("/") ||
    normalized === ".."
  )
    return false;
  if (entry?.type && !["File", "Directory"].includes(entry.type)) return false;
  return (
    normalized === "session" ||
    normalized.startsWith("session/") ||
    normalized === "data/docs" ||
    normalized.startsWith("data/docs/") ||
    /^data\/spectra\.restore-snapshot-[0-9a-f-]{36}\.db$/.test(normalized) ||
    ["data/spectra.db", "data/perms.json", "data/sudo.json"].includes(normalized)
  );
}

async function existingArchiveEntries(root, snapshotName) {
  const candidates = ["session", `data/${snapshotName}`, "data/docs", "data/perms.json", "data/sudo.json"];
  const entries = [];
  for (const candidate of candidates) {
    try {
      const info = await lstat(path.join(root, candidate));
      if (!info.isSymbolicLink()) entries.push(candidate);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return entries;
}

export async function createEncryptedBackup({
  root = process.cwd(),
  backupDir = process.env.SPECTRA_BACKUP_DIR || path.join(root, "data", "backups"),
  dbPath = path.join(root, "data", "spectra.db"),
  passphrase = process.env.SPECTRA_BACKUP_PASSPHRASE,
  now = new Date(),
} = {}) {
  if (!passphrase) throw new TypeError("Set SPECTRA_BACKUP_PASSPHRASE before creating a backup");
  const resolvedRoot = path.resolve(root);
  const resolvedDbPath = path.resolve(dbPath);
  const expectedDbPath = path.join(resolvedRoot, "data", "spectra.db");
  if (resolvedDbPath !== expectedDbPath)
    throw new TypeError("Encrypted backups currently require the standard data/spectra.db path");
  const resolvedBackupDir = path.resolve(backupDir);
  await assertNoSymlinkAncestors(resolvedRoot, path.dirname(resolvedDbPath));
  await mkdir(path.dirname(resolvedDbPath), { recursive: true });
  await mkdir(resolvedBackupDir, { recursive: true });
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "spectra-backup-"));
  const tarPath = path.join(tempDir, "spectra.tar.gz");
  const snapshotName = `${SNAPSHOT_NAME_PREFIX}${randomUUID()}.db`;
  const snapshotArchivePath = `data/${snapshotName}`;
  const snapshotPath = path.join(path.dirname(resolvedDbPath), snapshotName);
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  const outputPath = path.join(resolvedBackupDir, `spectra-${stamp}.spb`);
  let db;
  try {
    const dbInfo = await stat(resolvedDbPath);
    if (!dbInfo.isFile()) throw new Error("Spectra database is not a regular file");
    db = openSpectraDb(resolvedDbPath);
    await db.backup(snapshotPath);
    db.close();
    db = null;
    const entries = await existingArchiveEntries(resolvedRoot, snapshotName);
    if (!entries.includes(snapshotArchivePath)) throw new Error("Database snapshot is missing from the archive set");
    await tar.create({ gzip: true, file: tarPath, cwd: resolvedRoot, portable: true, filter: archiveFilter }, entries);
    await encryptFile(tarPath, outputPath, passphrase);
    return { filePath: outputPath, fileName: path.basename(outputPath) };
  } catch (error) {
    await rm(outputPath, { force: true }).catch(() => {});
    throw error;
  } finally {
    db?.close();
    await rm(snapshotPath, { force: true }).catch(() => {});
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function copyTree(source, destination) {
  const info = await lstat(source);
  if (info.isSymbolicLink()) throw new Error("Backup contains an unsupported symbolic link");
  if (info.isDirectory()) {
    await mkdir(destination, { recursive: true, mode: 0o700 });
    await chmod(destination, 0o700);
    for (const name of await readdir(source)) await copyTree(path.join(source, name), path.join(destination, name));
  } else if (info.isFile()) {
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await copyFile(source, destination);
    await chmod(destination, 0o600);
  } else {
    throw new Error("Backup contains an unsupported file type");
  }
}

async function removeAndCopy(source, destination) {
  await rm(destination, { recursive: true, force: true });
  await copyTree(source, destination);
}

export async function restoreEncryptedBackup({
  filePath,
  root = process.cwd(),
  passphrase = process.env.SPECTRA_BACKUP_PASSPHRASE,
  confirm = false,
} = {}) {
  if (!confirm) throw new Error("Restore is destructive; rerun with --yes after stopping the bot");
  if (!filePath) throw new TypeError("Backup file path is required");
  if (!passphrase) throw new TypeError("Set SPECTRA_BACKUP_PASSPHRASE before restoring");
  const resolvedRoot = path.resolve(root);
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "spectra-restore-"));
  const tarPath = path.join(tempDir, "spectra.tar.gz");
  const extractRoot = path.join(tempDir, "extract");
  await mkdir(extractRoot, { recursive: true, mode: 0o700 });
  try {
    await decryptFile(path.resolve(filePath), tarPath, passphrase);
    await tar.extract({ file: tarPath, cwd: extractRoot, strict: true, filter: archiveFilter });
    const extractedData = path.join(extractRoot, "data");
    const snapshotNames = (await readdir(extractedData)).filter((name) =>
      new RegExp(`^${SNAPSHOT_NAME_PREFIX}[0-9a-f-]{36}\\.db$`).test(name),
    );
    if (snapshotNames.length !== 1) throw new Error("The backup does not contain one valid Spectra database snapshot");
    const snapshot = path.join(extractedData, snapshotNames[0]);
    const snapshotInfo = await stat(snapshot).catch(() => null);
    if (!snapshotInfo?.isFile()) throw new Error("The backup does not contain a valid Spectra database snapshot");

    await assertNoSymlinkAncestors(resolvedRoot, path.join(resolvedRoot, "data"));
    const targets = [
      [path.join(extractRoot, "session"), path.join(resolvedRoot, "session")],
      [path.join(extractRoot, "data", "docs"), path.join(resolvedRoot, "data", "docs")],
      [path.join(extractRoot, "data", "perms.json"), path.join(resolvedRoot, "data", "perms.json")],
      [path.join(extractRoot, "data", "sudo.json"), path.join(resolvedRoot, "data", "sudo.json")],
    ];
    for (const [source, destination] of targets) {
      const info = await lstat(source).catch(() => null);
      if (info) await removeAndCopy(source, destination);
    }
    const databasePath = path.join(resolvedRoot, "data", "spectra.db");
    await mkdir(path.dirname(databasePath), { recursive: true });
    await rm(`${databasePath}-wal`, { force: true });
    await rm(`${databasePath}-shm`, { force: true });
    await rm(databasePath, { force: true });
    await rename(snapshot, databasePath);
    return { restored: true, databasePath };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
