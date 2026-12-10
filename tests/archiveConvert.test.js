import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import JSZip from "jszip";
import { convertArchive, safeName, tarHeader } from "../lib/spectra/archiveConvert.js";

async function makeZip(files) {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return zip.generateAsync({ type: "nodebuffer" });
}

async function readZip(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const out = {};
  for (const entry of Object.values(zip.files)) if (!entry.dir) out[entry.name] = await entry.async("string");
  return out;
}

test("a zip goes to tar.gz and back with the same files and words", async () => {
  const files = { "notes.txt": "hello", "deep/er/path/data.csv": "a,b\n1,2\n", "big.bin": "x".repeat(1500) };
  const tgz = await convertArchive({ buffer: await makeZip(files), from: "zip", to: "tar.gz" });
  assert.equal(tgz.format, "tar.gz");
  assert.equal(tgz.buffer[0], 0x1f);
  const back = await convertArchive({ buffer: tgz.buffer, from: "tar.gz", to: "zip" });
  assert.deepEqual(await readZip(back.buffer), files);
  assert.match(back.report, /Not carried over: permissions/);
});

test("a tar name that climbs out of the folder is left out and the report says so", async () => {
  const entry = (name, text) => {
    const data = Buffer.from(text);
    return Buffer.concat([tarHeader(name, data.length, false, 0), data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
  };
  const tar = Buffer.concat([entry("ok.txt", "fine"), entry("../evil.txt", "bad"), entry("/abs.txt", "bad"), Buffer.alloc(1024)]);
  const out = await convertArchive({ buffer: gzipSync(tar), from: "tar.gz", to: "zip" });
  assert.match(out.report, /2 entries left out/);
  assert.deepEqual(await readZip(out.buffer), { "ok.txt": "fine" });
  assert.equal(safeName("a/../b"), null);
  assert.equal(safeName("C:/x"), null);
  assert.equal(safeName("./a/b.txt"), "a/b.txt");
});

test("things that are not archives, empty files and unsupported pairs are refused plainly", async () => {
  await assert.rejects(convertArchive({ buffer: Buffer.from("not a zip"), from: "zip", to: "tar.gz" }), (e) => e.code === "INVALID_INPUT");
  await assert.rejects(convertArchive({ buffer: gzipSync(Buffer.from("not a tar")), from: "tar.gz", to: "zip" }), (e) => e.code === "EMPTY_FILE" || e.code === "INVALID_INPUT");
  await assert.rejects(convertArchive({ buffer: Buffer.alloc(0), from: "zip", to: "tar.gz" }), (e) => e.code === "EMPTY_FILE");
  await assert.rejects(convertArchive({ buffer: Buffer.from("x"), from: "zip", to: "7z" }), (e) => e.code === "UNSUPPORTED");
});
