import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCHEMA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "schema.sql");

/** Where the standalone tool keeps its config, sessions and audit log. */
export function defaultHome(env = process.env) {
  return env.SPECTRA_CODE_HOME || path.join(os.homedir(), ".spectra-code");
}

/** The session store: one SQLite file with the coding tables. Safe to open again and again. */
export function openStore(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(readFileSync(SCHEMA_FILE, "utf8"));
  return db;
}
