import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectPreview } from "../src/preview/detect.js";

function project(files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "detect-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const pkg = (scripts, extra = {}) => JSON.stringify({ scripts, ...extra });

test("a vite dev script gets the host, port and strictPort flags", () => {
  const t = project({ "package.json": pkg({ dev: "vite" }), "node_modules/.keep": "" });
  try {
    const plan = detectPreview(t.dir, 5555);
    assert.equal(plan.kind, "dev-script");
    assert.deepEqual(plan.args, ["run", "dev", "--", "--host", "127.0.0.1", "--port", "5555", "--strictPort"]);
    assert.equal(plan.env.PORT, "5555");
    assert.equal(plan.env.HOST, "127.0.0.1");
  } finally { t.cleanup(); }
});

test("a next dev script gets -H and -p", () => {
  const t = project({ "package.json": pkg({ dev: "next dev" }), "node_modules/.keep": "" });
  try {
    assert.deepEqual(detectPreview(t.dir, 5556).args, ["run", "dev", "--", "-H", "127.0.0.1", "-p", "5556"]);
  } finally { t.cleanup(); }
});

test("any other dev script gets only the environment", () => {
  const t = project({ "package.json": pkg({ dev: "node server.js" }) });
  try {
    const plan = detectPreview(t.dir, 5557);
    assert.deepEqual(plan.args, ["run", "dev"]);
    assert.deepEqual(plan.env, { HOST: "127.0.0.1", PORT: "5557" });
  } finally { t.cleanup(); }
});

test("dependencies with no node_modules are flagged so nothing starts", () => {
  const t = project({ "package.json": pkg({ dev: "vite" }, { dependencies: { react: "^18" } }) });
  try {
    assert.equal(detectPreview(t.dir, 5558).needsInstall, true);
  } finally { t.cleanup(); }
});

test("no package.json but an index.html is a static preview", () => {
  const t = project({ "index.html": "<p>hi</p>" });
  try {
    assert.equal(detectPreview(t.dir, 5559).kind, "static");
  } finally { t.cleanup(); }
});

test("a package.json with no dev script falls back to index.html, else refuses plainly", () => {
  const withHtml = project({ "package.json": pkg({ build: "x" }), "index.html": "<p/>" });
  const without = project({ "package.json": pkg({ build: "x" }) });
  try {
    assert.equal(detectPreview(withHtml.dir, 1).kind, "static");
    const refused = detectPreview(without.dir, 1);
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "NOTHING_TO_PREVIEW");
    assert.match(refused.message, /dev/);
  } finally { withHtml.cleanup(); without.cleanup(); }
});

test("a package.json that is not JSON is reported, not thrown", () => {
  const t = project({ "package.json": "{nope" });
  try {
    assert.equal(detectPreview(t.dir, 1).code, "BAD_PACKAGE_JSON");
  } finally { t.cleanup(); }
});
