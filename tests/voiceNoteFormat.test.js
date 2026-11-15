import assert from "node:assert/strict";
import { access, writeFile } from "node:fs/promises";
import test from "node:test";
import { toVoiceNote, voiceConvertArgs } from "../lib/spectra/voiceNoteFormat.js";

test("the conversion asks ffmpeg for ogg/opus suitable for a voice note", () => {
  const args = voiceConvertArgs("in.mp3", "out.ogg");
  assert.ok(args.includes("libopus"));
  assert.equal(args[args.indexOf("-application") + 1], "voip");
  assert.equal(args[args.indexOf("-i") + 1], "in.mp3");
  assert.equal(args.at(-1), "out.ogg");
});

test("a successful conversion yields an ogg that is cleaned up afterwards", async () => {
  const calls = [];
  const run = async (binary, args) => {
    calls.push({ binary, args });
    const output = args.at(-1);
    await writeFile(output, Buffer.from("OggS-not-really"));
    return { stdout: "", stderr: "" };
  };
  const converted = await toVoiceNote("some.mp3", { ffmpegPath: "/usr/bin/ffmpeg", run });
  assert.ok(converted);
  assert.match(converted.path, /voice\.ogg$/);
  await access(converted.path);
  const { dirname } = await import("node:path");
  const dir = dirname(converted.path);

  await converted.cleanup();
  await assert.rejects(access(converted.path));
  await assert.rejects(access(dir));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].binary, "/usr/bin/ffmpeg");
});

test("missing ffmpeg degrades to no conversion instead of failing the reply", async () => {
  const run = async () => {
    const error = new Error("spawn ffmpeg ENOENT");
    error.code = "ENOENT";
    throw error;
  };
  assert.equal(await toVoiceNote("some.mp3", { run }), null);
});

test("a broken input file degrades the same way", async () => {
  const run = async () => {
    const error = new Error("Conversion failed");
    error.code = 1;
    throw error;
  };
  assert.equal(await toVoiceNote("some.wav", { run }), null);
  assert.equal(await toVoiceNote("", { run }), null);
});
