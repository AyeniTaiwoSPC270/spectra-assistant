import { createEncryptedBackup } from "../lib/spectra/backup.js";

try {
  const result = await createEncryptedBackup();
  console.log(`Encrypted Spectra backup created: ${result.filePath}`);
} catch (error) {
  console.error(`Backup failed: ${error.message}`);
  process.exitCode = 1;
}
