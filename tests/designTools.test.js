import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createDesignTools } from "../lib/spectra/designTools.js";

const GOOD = {
  background: "#FFFFFF", text: "#1B1B1F", fonts: ["Inter"], fontSizes: [32, 20, 16, 12],
  spacings: [8, 16, 24], leftEdges: [16, 16], touchTargets: [48], colors: ["#6D4AFF", "#FFFFFF"],
};

function withTools(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-design-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const tools = createDesignTools({ db, now: () => 1000 });
  return Promise.resolve(body(tools, db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

test("the style guide is stored, shown back, and used to check a design", () =>
  withTools(async (tools) => {
    assert.equal((await tools.execute("design_taste", {})).guide, null);
    await tools.execute("design_taste_set", { palette: ["#6D4AFF", "#FFFFFF"], fonts: ["Inter"], notes: "calm, lots of space" });
    const shown = await tools.execute("design_taste", {});
    assert.deepEqual(shown.guide.fonts, ["Inter"]);
    const ok = await tools.execute("design_critique", { brief: "home screen", title: "v1", design: GOOD });
    assert.equal(ok.pass, true);
    assert.equal(ok.styleGuide.pass, true);
    const bad = await tools.execute("design_critique", { brief: "home screen", title: "v2", design: { ...GOOD, text: "#AAAAAA", fonts: ["Papyrus"] } });
    assert.equal(bad.pass, false);
    assert.equal(bad.styleGuide.pass, false);
  }));

test("every critiqued design lands in the gallery, newest first with its failures counted", () =>
  withTools(async (tools) => {
    await tools.execute("design_critique", { brief: "logo", title: "first", design: { ...GOOD, text: "#AAAAAA" } });
    await tools.execute("design_critique", { brief: "logo", title: "second", design: GOOD });
    const gallery = await tools.execute("design_gallery", {});
    assert.deepEqual(gallery.items.map((item) => [item.title, item.failures]), [["second", 0], ["first", 1]]);
  }));

test("a pick is recorded with the owner's reason and shows up in the leaning for the next brief", () =>
  withTools(async (tools) => {
    const options = [{ id: "a", traits: ["dark"] }, { id: "b", traits: ["light", "airy"] }, { id: "c", traits: ["dark", "dense"] }];
    const recorded = await tools.execute("design_pick", { brief: "poster", options, picked: "b", reason: "calmer" });
    assert.equal(recorded.ok, true);
    assert.equal((await tools.execute("design_pick", { brief: "poster", options, picked: "z" })).ok, false);
    const taste = await tools.execute("design_taste", {});
    assert.ok(taste.leaning.light > 0 && taste.leaning.dark < 0);
  }));
