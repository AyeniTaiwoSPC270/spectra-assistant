import test from "node:test";
import assert from "node:assert/strict";
import { tagEveryoneIntent } from "../lib/spectra/tagIntent.js";

test("his ways of asking for the whole room are recognised", () => {
  for (const said of [
    "Tag everyone spectra",
    "tag everyone in this group spectra",
    "mention everybody here",
    "spectra tagall",
    "mentionall please",
    "ping everyone",
  ])
    assert.equal(tagEveryoneIntent(said), true, said);
});

test("tagging one person is not tagging the room", () => {
  for (const said of ["tag Chizzy", "mention Natty please", "why did you tag me", "tag all of them except me"])
    assert.equal(tagEveryoneIntent(said), false, said);
});

test("other uses of tag and all do not trip it", () => {
  for (const said of ["what does tag mean", "all good", "remove the tag", ""])
    assert.equal(tagEveryoneIntent(said), false, said);
});
