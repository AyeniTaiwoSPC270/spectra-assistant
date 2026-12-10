#!/usr/bin/env node
// Run on the server right after a deploy: node scripts/release-note.js
// Builds the "what changed" note from the commits since the last one she knew about and the
// current tool list, stores it in her memory, retires limitations it answers, and prints the
// message for the owner. Sending that message to the pinned channel is the deploy step's job.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openSpectraDb } from "../lib/spectra/db.js";
import { applyRelease } from "../lib/spectra/releaseNotes.js";
import { buildToolRegistry } from "../lib/spectra/toolRegistry.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

const dbPath = process.env.SPECTRA_DB_PATH || path.join(root, "data", "spectra.db");
const db = openSpectraDb(dbPath);
try {
  const head = git("rev-parse", "HEAD");
  const last = db.prepare("SELECT value FROM state WHERE key = 'release:last_sha'").get()?.value;
  // A first run looks at the last ten commits; later runs at exactly what is new.
  const range = last ? [`${last}..HEAD`] : ["-n", "10"];
  const lines = git("log", "--format=%H%x09%s", ...range).split("\n").filter(Boolean);
  const commits = lines.map((line) => {
    const [sha, ...subject] = line.split("\t");
    return { sha, subject: subject.join("\t") };
  });
  const registry = buildToolRegistry({ env: process.env });
  const toolsAfter = registry.names();
  registry.close();
  const result = applyRelease(db, { head, commits, toolsAfter });
  if (!result.applied) console.log("Already applied for this commit.");
  else if (!result.message) console.log("Nothing user-facing changed.");
  else console.log(result.message);
  if (result.retired.length) console.error(`Retired ${result.retired.length} outdated limitation memories.`);
} finally {
  db.close();
}
