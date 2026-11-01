import Database from "better-sqlite3";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB_PATH = path.resolve(__dirname, "../../data/spectra.db");
const MIGRATIONS_DIR = path.join(__dirname, "migrations");
let defaultDatabase = null;

/** Open the Spectra database and apply any pending, ordered SQL migrations. */
export function openSpectraDb(dbPath = DEFAULT_DB_PATH) {
  if (dbPath === DEFAULT_DB_PATH && defaultDatabase?.open) return defaultDatabase;
  mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");

  const migrations = readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort((a, b) => Number(a.match(/^\d+/)[0]) - Number(b.match(/^\d+/)[0]));

  const readVersion = db.prepare("SELECT version FROM schema_version ORDER BY version DESC LIMIT 1");
  const writeVersion = db.prepare("INSERT INTO schema_version (version) VALUES (?)");

  for (const filename of migrations) {
    const version = Number(filename.match(/^\d+/)[0]);
    const current = readVersion.get()?.version ?? 0;
    if (version <= current) continue;

    const migrationSql = readFileSync(path.join(MIGRATIONS_DIR, filename), "utf8");
    const migrate = db.transaction(() => {
      db.exec(migrationSql);
      writeVersion.run(version);
    });
    migrate();
  }

  if (dbPath === DEFAULT_DB_PATH) defaultDatabase = db;
  return db;
}
