import path from "node:path";
import { restoreEncryptedBackup } from "../lib/spectra/backup.js";

const [filePath] = process.argv.slice(2).filter((value) => value !== "--yes");
const confirm = process.argv.includes("--yes");
if (!filePath) {
  console.error("Usage: node scripts/restore.js <backup-file.spb> --yes");
  process.exitCode = 1;
} else if (!confirm) {
  console.error(
    "Restore changes session, database, documents, and Mellow permission files. Stop the bot, verify the backup, then rerun with --yes.",
  );
  process.exitCode = 1;
} else {
  try {
    const result = await restoreEncryptedBackup({ filePath: path.resolve(filePath), confirm });
    console.log(`Backup restored to ${result.databasePath}. Restart the bot after checking the restored data.`);
  } catch (error) {
    console.error(`Restore failed: ${error.message}`);
    process.exitCode = 1;
  }
}
