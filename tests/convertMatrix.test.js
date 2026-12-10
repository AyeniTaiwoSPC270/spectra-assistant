import test from "node:test";
import assert from "node:assert/strict";
import { CONVERT_MATRIX, ffmpegPlan, findPair, lossReport, renderMatrix } from "../lib/spectra/convertMatrix.js";

test("every pair names its engine, what is kept and what is lost, and a status that tells the truth", () => {
  assert.ok(CONVERT_MATRIX.length > 40);
  for (const pair of CONVERT_MATRIX) {
    assert.ok(["built", "engine_ready", "not_supported"].includes(pair.status), `${pair.from}->${pair.to}`);
    assert.ok(pair.engine && Array.isArray(pair.keeps) && Array.isArray(pair.loses), `${pair.from}->${pair.to}`);
    if (pair.status === "not_supported") assert.ok(pair.answer, "an unsupported pair carries the answer she gives");
  }
  const keys = CONVERT_MATRIX.map((pair) => `${pair.from}>${pair.to}`);
  assert.equal(new Set(keys).size, keys.length, "no pair is listed twice");
});

test("documents carry words but not layout, and the loss report says so", () => {
  const pair = findPair("docx", "pdf");
  assert.equal(pair.status, "built");
  assert.match(lossReport("docx", "pdf"), /layout/i);
  assert.match(lossReport("pdf", "md"), /pictures|columns/i);
});

test("an unknown or unsupported pair gets a clear answer, never silence", () => {
  assert.equal(findPair("docx", "mp3"), null);
  assert.match(lossReport("docx", "mp3"), /not supported/i);
  assert.match(lossReport("mobi", "epub"), /not supported|not built/i);
});

test("ffmpeg plans: audio formats, video to audio, video to gif, and a refusal for the rest", () => {
  assert.deepEqual(ffmpegPlan("wav", "mp3"), { args: ["-vn", "-codec:a", "libmp3lame", "-q:a", "2"], ext: "mp3" });
  assert.deepEqual(ffmpegPlan("mp4", "mp3"), { args: ["-vn", "-codec:a", "libmp3lame", "-q:a", "2"], ext: "mp3" });
  assert.deepEqual(ffmpegPlan("wav", "opus"), { args: ["-vn", "-codec:a", "libopus", "-b:a", "64k"], ext: "opus" });
  assert.deepEqual(ffmpegPlan("mp4", "gif"), {
    args: ["-vf", "fps=12,scale=480:-1:flags=lanczos", "-loop", "0"],
    ext: "gif",
  });
  assert.equal(ffmpegPlan("mp3", "mp4"), null, "audio cannot become video");
  assert.equal(ffmpegPlan("docx", "mp3"), null);
});

test("the rendered matrix lists the gaps so they show", () => {
  const text = renderMatrix();
  assert.match(text, /\| from \| to \| status \|/);
  assert.match(text, /not_supported/);
  assert.match(text, /docx \| pdf \| built/);
});
