import assert from "node:assert/strict";
import test from "node:test";
import { resolveWaWebVersion, versionOption } from "../lib/spectra/waWebVersion.js";

test("the version WhatsApp reports is the one that gets announced", async () => {
  const resolved = await resolveWaWebVersion({ fetchVersion: async () => ({ version: [2, 3000, 1054670094], isLatest: true }) });
  assert.deepEqual(resolved, { version: [2, 3000, 1054670094], source: "whatsapp" });
  assert.deepEqual(versionOption(resolved.version), { version: [2, 3000, 1054670094] });
});

test("a failed or malformed fetch gives no version, so Baileys keeps its bundled one", async () => {
  const throwing = await resolveWaWebVersion({
    fetchVersion: async () => {
      throw new Error("offline");
    },
  });
  assert.deepEqual(throwing, { version: null, source: "bundled" });
  assert.deepEqual(versionOption(throwing.version), {});

  for (const bad of [{}, { version: "2.3000" }, { version: [2, 3000] }, { version: [2, 3000, "x"] }, null]) {
    assert.deepEqual(await resolveWaWebVersion({ fetchVersion: async () => bad }), { version: null, source: "bundled" });
  }
});
