import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { openStore } from "../packages/engine/src/store.js";

const TABLES = ["code_sessions", "code_events", "code_todos", "code_approvals", "code_memory", "code_checkpoints", "code_jobs"];

const columns = (db, table) =>
  Object.fromEntries(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((c) => [c.name, `${c.type}|notnull=${c.notnull}|default=${c.dflt_value}|pk=${c.pk}`]),
  );

test("the standalone schema has the same columns as the server's code_* migrations", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-drift-"));
  try {
    const server = openSpectraDb(path.join(dir, "server.db"));
    const standalone = openStore(path.join(dir, "standalone.db"));
    for (const table of TABLES) assert.deepEqual(columns(standalone, table), columns(server, table), table);
    server.close();
    standalone.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
