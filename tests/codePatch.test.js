import test from "node:test";
import assert from "node:assert/strict";
import { parsePatch, patchStats, planPatch } from "../lib/spectra/coding/patch.js";

const files = { "src/a.js": "export const a = 1;\nexport const b = 2;\n", "src/old.js": "bye\n" };
const read = (name) => (name in files ? files[name] : null);

test("a patch is parsed into add, update and delete sections", () => {
  const parsed = parsePatch(`*** Begin Patch
*** Add File: src/new.js
+export const c = 3;
*** Update File: src/a.js
 export const a = 1;
-export const b = 2;
+export const b = 20;
*** Delete File: src/old.js
*** End Patch`);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.files.map((f) => [f.action, f.path]), [
    ["add", "src/new.js"],
    ["update", "src/a.js"],
    ["delete", "src/old.js"],
  ]);
});

test("a plan produces the whole new state without touching disk", () => {
  const parsed = parsePatch(`*** Begin Patch
*** Add File: src/new.js
+export const c = 3;
*** Update File: src/a.js
-export const b = 2;
+export const b = 20;
*** Delete File: src/old.js
*** End Patch`);
  const plan = planPatch(parsed.files, read);
  assert.equal(plan.ok, true);
  assert.equal(plan.changes.get("src/a.js"), "export const a = 1;\nexport const b = 20;\n");
  assert.equal(plan.changes.get("src/new.js"), "export const c = 3;\n");
  assert.equal(plan.changes.get("src/old.js"), null);
  assert.deepEqual(patchStats(plan.changes, read), { files: 3, added: 2, removed: 2 });
});

test("a patch that cannot apply cleanly changes nothing", () => {
  const missing = planPatch(parsePatch(`*** Begin Patch
*** Update File: src/a.js
-nope
+yes
*** End Patch`).files, read);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "PATCH_HUNK_FAILED");

  const ambiguous = planPatch(
    parsePatch(`*** Begin Patch
*** Update File: src/dup.js
-x
+y
*** End Patch`).files,
    () => "x\nx\n",
  );
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.code, "PATCH_HUNK_AMBIGUOUS");

  const exists = planPatch(parsePatch(`*** Begin Patch
*** Add File: src/a.js
+one
*** End Patch`).files, read);
  assert.equal(exists.ok, false);
  assert.equal(exists.code, "PATCH_EXISTS");
});

test("malformed patches are refused with a reason", () => {
  assert.equal(parsePatch("*** Update File: a\n-x\n+y").code, "PATCH_FORMAT");
  assert.equal(parsePatch("*** Begin Patch\n*** End Patch").code, "PATCH_FORMAT");
  assert.equal(parsePatch("*** Begin Patch\nhello\n*** End Patch").code, "PATCH_FORMAT");
  assert.equal(
    parsePatch("*** Begin Patch\n*** Add File: a\n+x\n*** Add File: a\n+y\n*** End Patch").code,
    "PATCH_DUPLICATE",
  );
});
