import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createDesignTools } from "../lib/spectra/designTools.js";
import { makeVariants } from "../lib/spectra/designVariants.js";

const GUIDE = { palette: ["#111111", "#f5f0e8", "#c8553d"], fonts: ["Inter"], tolerance: 0 };

test("three takes that really differ, each passing the rubric and his guide", () => {
  const variants = makeVariants({ brief: "poster for a reading night", headline: "Read together", body: "Thursday, 7pm, the library.", guide: GUIDE });
  assert.deepEqual(variants.map((v) => v.id), ["airy", "bold", "dense"]);
  assert.equal(new Set(variants.map((v) => v.design.fontSizes[0])).size, 3, "headline sizes differ");
  assert.notEqual(variants[0].design.background, variants[1].design.background, "one is light, one is dark");
  for (const v of variants) {
    assert.equal(v.checks.pass, true, `${v.id}: ${JSON.stringify(v.checks)}`);
    assert.deepEqual(v.design.fonts, ["Inter"]);
    assert.ok(v.design.colors.every((c) => GUIDE.palette.includes(c)), `${v.id} stays inside his palette`);
    assert.match(v.html, /Read together/);
    assert.match(v.html, /font-family:'Inter'/);
  }
});

test("every variant draws as a real picture with the renderer she uses", async () => {
  const { renderPicture } = await import("../lib/spectra/media.js");
  for (const v of makeVariants({ brief: "poster", headline: "Read together", body: "Thursday, 7pm, the library.", guide: GUIDE })) {
    const picture = await renderPicture({ html: v.html, width: 540, height: 540 });
    assert.equal(picture.format, "png", v.id);
    assert.equal(picture.width, 540, v.id);
  }
});

test("text from the brief is escaped, and no guide still gives three sound variants", () => {
  const variants = makeVariants({ brief: "<script>x</script>", headline: 'A "quoted" & <b>bold</b>', guide: null });
  for (const v of variants) {
    assert.doesNotMatch(v.html, /<script>|<b>/);
    assert.match(v.html, /&lt;b&gt;bold&lt;\/b&gt;/);
    assert.equal(v.checks.rubric.length, 0);
  }
});

test("a guide with only two colours still works", () => {
  const variants = makeVariants({ brief: "b", headline: "h", guide: { palette: ["#000000", "#ffffff"], fonts: ["Georgia"] } });
  assert.ok(variants.every((v) => v.checks.pass && v.design.fonts[0] === "Georgia"));
});

test("the tool returns options that design_pick takes as they are", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-variants-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const tools = createDesignTools({ db, now: () => 1000 });
    await tools.execute("design_taste_set", GUIDE);
    const made = await tools.execute("design_variants", { brief: "poster", headline: "Read together" });
    assert.equal(made.ok, true);
    assert.equal(made.usedGuide, true);
    const options = made.variants.map(({ id, traits }) => ({ id, traits }));
    const picked = await tools.execute("design_pick", { brief: "poster", options, picked: "airy", reason: "calmer" });
    assert.equal(picked.ok, true);
    const lean = await tools.execute("design_taste", {});
    assert.ok(lean.leaning.airy > 0 && lean.leaning.dense < 0);
    assert.equal((await tools.execute("design_variants", { brief: "", headline: "x" })).ok, false);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
