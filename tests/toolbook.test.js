import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_KEYS, BASE_ENV, PUBLIC_LOOKUP, buildToolRegistry } from "../lib/spectra/toolRegistry.js";
import { TOOL_GROUPS } from "../lib/spectra/toolGroups.js";
import { executeAction } from "../lib/spectra/actions.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { mkdtempSync } from "node:fs";
import os from "node:os";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BOOK = readFileSync(path.join(ROOT, "docs/TOOLBOOK.md"), "utf8");

test("every tool she has is named in the toolbook, so she never has to be told about one", () => {
  const kit = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  try {
    const names = [...kit.names(), ...TOOL_GROUPS.coding];
    const missing = names.filter((name) => !BOOK.includes(`\`${name}\``));
    assert.deepEqual(missing, [], `these tools have no toolbook entry: ${missing.join(", ")}`);
  } finally {
    kit.close();
  }
});

test("the toolbook's tool count is the real one", () => {
  const kit = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  try {
    const stated = Number(BOOK.match(/\*\*Totals:\*\* (\d+) Spectra tools/)?.[1]);
    assert.equal(stated, kit.names().size, "update the Totals line in docs/TOOLBOOK.md");
  } finally {
    kit.close();
  }
});

test("every bot plugin is named in the toolbook's command table", () => {
  const dir = path.join(ROOT, "plugins");
  const names = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".js")) continue;
    const source = readFileSync(path.join(dir, file), "utf8");
    const at = source.indexOf('name: "');
    names.push(at >= 0 ? source.slice(at + 7, source.indexOf('"', at + 7)) : file.replace(".js", ""));
  }
  const missing = names.filter((name) => !BOOK.includes(`\`${name}\``));
  assert.deepEqual(missing, [], `these commands have no toolbook entry: ${missing.join(", ")}`);
});

test("the book says what she is and which doors reach her, and she can look that up", () => {
  for (const door of ["WhatsApp", "Telegram", "the Android app", "the web console"]) assert.ok(BOOK.includes(door), door);
  const db = openSpectraDb(path.join(mkdtempSync(path.join(os.tmpdir(), "spectra-toolbook-")), "spectra.db"));
  const found = executeAction({ db, name: "lookup_toolbook", args: { query: "telegram app web console doors" }, now: Date.now(), timezone: "Africa/Lagos" });
  assert.equal(found.ok, true);
  assert.match(found.text, /Telegram/);
  assert.match(found.text, /web console/);
  db.close();
});
