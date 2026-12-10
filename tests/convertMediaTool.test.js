import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createMediaTools } from "../lib/spectra/media.js";

// readLocalSource only reads inside the working folder, so the fixtures live in a scratch folder here.
const dir = path.join(process.cwd(), ".tmp-convert-media-test");

test("convert_media refuses what the matrix does not support, says what is missing, and asks for a file when none was sent", async () => {
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(path.join(dir, "song.mp3"), Buffer.from("not really audio"));
    const tools = createMediaTools({ attachments: { latest: () => null } });
    assert.equal(tools.handles("convert_media"), true);

    const unsupported = await tools.execute("convert_media", { source: path.join(dir, "song.mp3"), format: "mp4" });
    assert.equal(unsupported.ok, false);
    assert.equal(unsupported.code, "UNSUPPORTED");

    const nothing = await tools.execute("convert_media", { format: "mp3" });
    assert.equal(nothing.ok, false);
    assert.equal(nothing.code, "NO_SOURCE");

    const bad = await tools.execute("convert_media", { source: path.join(dir, "song.mp3"), format: "exe" });
    assert.equal(bad.code, "INVALID_TOOL_ARGS");

    writeFileSync(path.join(dir, "empty.wav"), Buffer.alloc(0));
    const empty = await tools.execute("convert_media", { source: path.join(dir, "empty.wav"), format: "mp3" });
    assert.equal(empty.ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
