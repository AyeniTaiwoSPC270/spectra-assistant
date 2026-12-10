import test from "node:test";
import assert from "node:assert/strict";
import { createDesignTools } from "../lib/spectra/designTools.js";
import { withAppApi } from "./helpers/appApi.js";

test("with nothing told yet the profile is empty, and it never says anything it was not told", async () => {
  await withAppApi(async ({ get }) => {
    const res = await get("/api/app/taste");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { guide: null, picks: 0, likes: [], dislikes: [] });
  });
});

test("the style guide and the lean of his picks show up as he gave them", async () => {
  await withAppApi(async ({ db, get }) => {
    const tools = createDesignTools({ db, now: () => 1000 });
    await tools.execute("design_taste_set", { palette: ["#111111", "#f5f0e8"], fonts: ["Inter"], notes: "Calm, lots of room." });
    const options = [
      { id: "a", traits: ["airy", "serif"] },
      { id: "b", traits: ["dense", "serif"] },
      { id: "c", traits: ["airy", "bold"] },
    ];
    await tools.execute("design_pick", { brief: "poster", options, picked: "a", reason: "calmer" });
    await tools.execute("design_pick", { brief: "logo", options, picked: "c", reason: "cleaner" });
    const taste = await (await get("/api/app/taste")).json();
    assert.deepEqual(taste.guide, { palette: ["#111111", "#f5f0e8"], fonts: ["Inter"], notes: "Calm, lots of room." });
    assert.equal(taste.picks, 2);
    assert.equal(taste.likes[0].trait, "airy");
    assert.ok(taste.dislikes.some((entry) => entry.trait === "dense"));
    assert.ok(taste.likes.length <= 5 && taste.dislikes.length <= 5);
  });
});
