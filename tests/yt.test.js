import test from "node:test";
import assert from "node:assert/strict";
import { parseSoundcloudSearch, pickSoundcloudTrack } from "../lib/yt.js";

test("SoundCloud search lines become tracks", () => {
  const output = "NCS Mashup\t230.109\thttps://soundcloud.com/eletune/ncs-mashup-biggest\n";
  assert.deepEqual(parseSoundcloudSearch(output), [
    { title: "NCS Mashup", seconds: 230.109, url: "https://soundcloud.com/eletune/ncs-mashup-biggest" },
  ]);
});

test("a line without a usable url or duration is dropped", () => {
  const output = [
    "no url here\t120\t",
    "no duration\tn/a\thttps://soundcloud.com/x/y",
    "good\t95\thttps://soundcloud.com/a/b",
    "",
  ].join("\n");
  assert.deepEqual(parseSoundcloudSearch(output), [
    { title: "good", seconds: 95, url: "https://soundcloud.com/a/b" },
  ]);
});

test("empty search output is an empty list", () => {
  assert.deepEqual(parseSoundcloudSearch(""), []);
  assert.deepEqual(parseSoundcloudSearch(undefined), []);
});

test("the requested song wins over a merely similar title", () => {
  const track = pickSoundcloudTrack("Montagem Batida", [
    { title: "Montagem Batida Jumpstyle", seconds: 150, url: "a" },
    { title: "Batida Different", seconds: 200, url: "b" },
  ]);
  assert.equal(track.url, "a");
});

test("a thirty second preview loses to a full copy", () => {
  const track = pickSoundcloudTrack("Timaya Cold Outside", [
    { title: "Timaya - Cold Outside (preview)", seconds: 30, url: "preview" },
    { title: "Timaya Ft. Buju - Cold Outside", seconds: 181, url: "full" },
  ]);
  assert.equal(track.url, "full");
});

test("nothing close enough is no match at all", () => {
  const track = pickSoundcloudTrack("Montagem Batida", [
    { title: "Some Other Song", seconds: 200, url: "x" },
    { title: "Batida", seconds: 0, url: "y" },
  ]);
  assert.equal(track, null);
});

test("tracks longer than the limit are never chosen", () => {
  const track = pickSoundcloudTrack("Long Mix", [{ title: "Long Mix", seconds: 4000, url: "long" }]);
  assert.equal(track, null);
});
