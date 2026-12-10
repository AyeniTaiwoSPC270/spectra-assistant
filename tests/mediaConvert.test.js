import test from "node:test";
import assert from "node:assert/strict";
import { convertMedia, extensionOf } from "../lib/spectra/mediaConvert.js";

test("the source format comes from the file name, in lower case, and unknown names give null", () => {
  assert.equal(extensionOf("Voice Note.OGG"), "ogg");
  assert.equal(extensionOf("clip.final.mp4"), "mp4");
  assert.equal(extensionOf("noextension"), null);
  assert.equal(extensionOf(""), null);
});

test("a supported conversion runs ffmpeg with the planned arguments and returns the bytes with a loss report", async () => {
  const calls = [];
  const run = async ({ args, inputExt, outputExt, buffer }) => {
    calls.push({ args, inputExt, outputExt, size: buffer.length });
    return Buffer.from("MP3DATA");
  };
  const result = await convertMedia({ buffer: Buffer.from("wavbytes"), name: "memo.wav", to: "mp3", run });
  assert.equal(result.format, "mp3");
  assert.equal(result.buffer.toString(), "MP3DATA");
  assert.match(result.report, /Kept: the sound/);
  assert.deepEqual(calls[0].args, ["-vn", "-codec:a", "libmp3lame", "-q:a", "2"]);
  assert.equal(calls[0].inputExt, "wav");
  assert.equal(calls[0].outputExt, "mp3");
  assert.equal(result.fileName, "memo.mp3");
});

test("an unsupported pair is refused with the matrix's answer and never reaches ffmpeg", async () => {
  let ran = false;
  const run = async () => {
    ran = true;
    return Buffer.alloc(0);
  };
  await assert.rejects(
    convertMedia({ buffer: Buffer.from("x"), name: "song.mp3", to: "mp4", run }),
    (error) => error.code === "UNSUPPORTED" && /not supported/i.test(error.message),
  );
  await assert.rejects(convertMedia({ buffer: Buffer.from("x"), name: "mystery", to: "mp3", run }), (error) => error.code === "UNKNOWN_FORMAT");
  assert.equal(ran, false);
});

test("empty and oversized input are refused, and an ffmpeg failure is reported plainly", async () => {
  const run = async () => {
    throw Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" });
  };
  await assert.rejects(convertMedia({ buffer: Buffer.alloc(0), name: "a.wav", to: "mp3", run }), (e) => e.code === "EMPTY_FILE");
  await assert.rejects(
    convertMedia({ buffer: Buffer.alloc(10), name: "a.wav", to: "mp3", run, maxBytes: 5 }),
    (e) => e.code === "TOO_LARGE",
  );
  await assert.rejects(
    convertMedia({ buffer: Buffer.from("x"), name: "a.wav", to: "mp3", run }),
    (e) => e.code === "FFMPEG_MISSING" && /ffmpeg/i.test(e.message),
  );
  const broken = async () => {
    throw new Error("ffmpeg exited with code 1");
  };
  await assert.rejects(convertMedia({ buffer: Buffer.from("x"), name: "a.wav", to: "mp3", run: broken }), (e) => e.code === "CONVERSION_FAILED");
});
