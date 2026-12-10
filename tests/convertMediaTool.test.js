import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createMediaTools } from "../lib/spectra/media.js";

// readLocalSource only reads inside the working folder, so the fixtures live in a scratch folder here.
const dir = path.join(process.cwd(), ".tmp-convert-media-test");

test("convert_data turns a real csv into json and a vcf into csv, and says what was lost", async () => {
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(path.join(dir, "people.csv"), "name,age\nAda,36\n");
    writeFileSync(path.join(dir, "book.vcf"), "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada\r\nTEL:+2348000000000\r\nEND:VCARD\r\n");
    writeFileSync(path.join(dir, "notes.txt"), "just words");
    const tools = createMediaTools({ attachments: { latest: () => null } });
    assert.equal(tools.handles("convert_data"), true);

    const json = await tools.execute("convert_data", { source: path.join(dir, "people.csv"), format: "json" });
    assert.equal(json.ok, true);
    assert.equal(json.fileName, "people.json");
    assert.match(json.text, /numbers and dates stay text/);
    const kept = tools.take(json.id);
    assert.deepEqual(JSON.parse(kept.buffer.toString()), [{ name: "Ada", age: "36" }]);

    const csv = await tools.execute("convert_data", { source: path.join(dir, "book.vcf"), format: "csv" });
    assert.equal(csv.ok, true);
    assert.match(tools.take(csv.id).buffer.toString(), /Ada,\+2348000000000/);
    assert.match(csv.text, /photos/);

    const book = await tools.execute("convert_data", { source: path.join(dir, "people.csv"), format: "xlsx" });
    assert.equal(book.ok, true);
    assert.equal(book.fileName, "people.xlsx");
    const xlsx = tools.take(book.id);
    assert.equal(xlsx.buffer.subarray(0, 2).toString(), "PK", "a real zip container");
    writeFileSync(path.join(dir, "back.xlsx"), xlsx.buffer);
    const again = await tools.execute("convert_data", { source: path.join(dir, "back.xlsx"), format: "csv" });
    assert.equal(again.ok, true);
    assert.equal(tools.take(again.id).buffer.toString(), "name,age\nAda,36\n");

    const refused = await tools.execute("convert_data", { source: path.join(dir, "notes.txt"), format: "json" });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "UNSUPPORTED");
    assert.equal((await tools.execute("convert_data", { format: "csv" })).code, "NO_SOURCE");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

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
