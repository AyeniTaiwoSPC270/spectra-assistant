import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";

const text = async (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("startup does not schedule or run automatic remote pulls", async () => {
  const source = await text("index.js");
  assert.doesNotMatch(source, /pullLatestUpdates|setInterval\s*\(/);
});

test("remote update command is check-only", async () => {
  const source = await text("plugins/update.js");
  assert.doesNotMatch(source, /pullLatestUpdates|git\.pull|execSync|exec\(/);
  assert.match(source, /No update was installed|Automatic updates are disabled/);
});

test("remote plugin installation has no download, file-write, or dynamic import path", async () => {
  const source = await text("plugins/plugin.js");
  assert.doesNotMatch(source, /fetch\(|axios|writeFile|import\(/);
  assert.match(source, /Remote plugin installation is disabled/);
});

test("remote session bootstrap was removed", async () => {
  await assert.rejects(access(new URL("../lib/session.js", import.meta.url)));
  const source = await text("index.js");
  assert.doesNotMatch(source, /SESSION_ID|initSession|validateCreds/);
});

test("postinstall does not download executables or run shell installers", async () => {
  const source = await text("setup.js");
  assert.doesNotMatch(source, /https?:\/\/|curl|yt-dlp|yarn add/);
});

test("secret and runtime data paths are ignored by git", async () => {
  const source = await text(".gitignore");
  for (const rule of ["config.env", ".env", "session/", "data/*.db*", "data/docs/", "data/audio/"]) {
    assert.ok(source.includes(rule), `missing ignore rule ${rule}`);
  }
  assert.doesNotMatch(source, /^yarn\.lock$/m);
});
