import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const html = readFileSync(path.join(PUBLIC, "index.html"), "utf8");
const script = readFileSync(path.join(PUBLIC, "app.js"), "utf8");

test("the preview iframe is sandboxed and cannot navigate the control window", () => {
  const frame = /<iframe[^>]*id="previewFrame"[^>]*>/.exec(html)?.[0] ?? "";
  assert.ok(frame, "no preview iframe");
  const sandbox = /sandbox="([^"]*)"/.exec(frame)?.[1] ?? null;
  assert.notEqual(sandbox, null, "the iframe has no sandbox attribute");
  assert.ok(!sandbox.includes("allow-top-navigation"));
  assert.ok(sandbox.includes("allow-scripts"));
});

test("the page script never uses innerHTML and only frames a 127.0.0.1 address", () => {
  assert.ok(!/\.innerHTML\b|insertAdjacentHTML|document\.write/.test(script), "the script writes HTML");
  // The address pattern is written in the script as 127\.0\.0\.1, so match the backslashes literally.
  assert.ok(script.includes("127\\.0\\.0\\.1"), "no 127.0.0.1 address check");
});

test("the old placeholder is gone and the bar has its controls", () => {
  assert.ok(!html.includes("is coming in the next step"));
  for (const id of ["previewDot", "previewUrl", "previewReload", "previewOpen", "previewStop", "previewLogs", "previewLog", "previewMsg"]) assert.ok(html.includes(`id="${id}"`), id);
});

test("an empty log on a plain HTML preview explains itself instead of looking broken", () => {
  assert.match(script, /static/);
  assert.match(script, /prints nothing/);
});
