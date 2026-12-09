import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { ALL_KEYS, BASE_ENV, PUBLIC_LOOKUP, buildToolRegistry } from "../lib/spectra/toolRegistry.js";
import { openSpectraDb } from "../lib/spectra/db.js";

test("the registry works on a temp database, never the default one", () => {
  const kit = buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP });
  try {
    assert.ok(path.resolve(kit.db.name).startsWith(path.resolve(os.tmpdir())), kit.db.name);
    assert.ok(path.resolve(kit.workspace).startsWith(path.resolve(os.tmpdir())), kit.workspace);
  } finally {
    kit.close();
  }
});

test("names and moduleOf cover the whole surface, with every key set", () => {
  const kit = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  try {
    const names = kit.names();
    assert.ok(names.size >= 140, `got ${names.size}`);
    assert.equal(kit.moduleOf("get_weather"), "toolbelt.js");
    assert.equal(kit.moduleOf("remember"), "actions.js");
    assert.equal(kit.moduleOf("no_such_tool"), null);
  } finally {
    kit.close();
  }
});

test("executeTool reaches module tools, action tools, and refuses unknown names cleanly", async () => {
  const kit = buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP });
  try {
    const listed = await kit.executeTool("settings_list", {});
    assert.equal(typeof listed.ok, "boolean");
    const action = await kit.executeTool("usage_status", {});
    assert.equal(action.ok, true);
    const unknown = await kit.executeTool("no_such_tool", {});
    assert.deepEqual({ ok: unknown.ok, code: unknown.code }, { ok: false, code: "NO_EXECUTOR" });
  } finally {
    kit.close();
  }
});

test("seedDb copies an existing database into the temp one", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "livecheck-seed-"));
  const seed = path.join(dir, "seed.db");
  const source = openSpectraDb(seed);
  const tables = source.prepare("select count(*) c from sqlite_master where type='table'").get().c;
  source.close();
  const kit = buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP, seedDb: seed });
  try {
    const copied = kit.db.prepare("select count(*) c from sqlite_master where type='table'").get().c;
    assert.equal(copied, tables);
    assert.notEqual(path.resolve(kit.db.name), path.resolve(seed));
  } finally {
    kit.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Runs fn with os.tmpdir() pointing at a private empty folder; returns what was left in it. */
function inPrivateTmp(fn) {
  const names = ["TMP", "TEMP", "TMPDIR"];
  const saved = names.map((name) => process.env[name]);
  const root = mkdtempSync(path.join(os.tmpdir(), "livecheck-tmp-"));
  for (const name of names) process.env[name] = root;
  try {
    fn();
    return readdirSync(root);
  } finally {
    names.forEach((name, i) => (saved[i] === undefined ? delete process.env[name] : (process.env[name] = saved[i])));
    rmSync(root, { recursive: true, force: true });
  }
}

test("a missing seedDb throws before anything is created", () => {
  const left = inPrivateTmp(() => {
    assert.throws(
      () => buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP, seedDb: path.join(os.tmpdir(), "no-such-seed.db") }),
      /No database file at .*no-such-seed.db/,
    );
  });
  assert.deepEqual(left, []);
});

test("a failed build removes its temp directory", () => {
  const left = inPrivateTmp(() => {
    // A directory is not a database file: the copy fails after the temp dir exists.
    assert.throws(() => buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP, seedDb: os.tmpdir() }));
  });
  assert.deepEqual(left, []);
});

test("close removes the directory, returns true, and is safe to call twice", () => {
  const kit = buildToolRegistry({ env: BASE_ENV, lookup: PUBLIC_LOOKUP });
  assert.equal(kit.close(), true);
  assert.equal(existsSync(kit.dir), false);
  assert.equal(kit.close(), true);
});
