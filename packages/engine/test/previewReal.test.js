import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPreviewManager } from "../src/preview/manager.js";
import { startStaticServer } from "../src/preview/staticServer.js";

const SERVER = `
const http = require("node:http");
http.createServer((req, res) => res.end(String(process.pid))).listen(Number(process.env.PORT), process.env.HOST);
console.log("server up");
`;

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const refused = async (url) => {
  for (let i = 0; i < 30; i += 1) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(500) });
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
};

test("a real dev script is started, answers, reports status, and stop leaves no process or port behind", { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "preview-real-"));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { dev: "node server.js" } }));
  writeFileSync(path.join(dir, "server.js"), SERVER);
  const manager = createPreviewManager({ root: dir, readyTimeoutMs: 30_000 });
  try {
    const started = await manager.start();
    assert.equal(started.ok, true, JSON.stringify(started));
    assert.equal(started.ready, true);
    const pid = Number(await (await fetch(started.url)).text());
    assert.ok(pid > 0);
    const status = await manager.status();
    assert.equal(status.running, true);
    assert.equal(status.httpStatus, 200);
    assert.ok(status.log.some((line) => line.includes("server up")));
    manager.stop();
    assert.equal(await refused(started.url), true, "the port is still open after stop");
    for (let i = 0; i < 30 && alive(pid); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(alive(pid), false, "the server process is still alive after stop");
  } finally {
    manager.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the real static server is started for plain HTML through the manager", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "preview-static-"));
  writeFileSync(path.join(dir, "index.html"), "<h1>hello preview</h1>");
  const manager = createPreviewManager({ root: dir, startStatic: startStaticServer });
  try {
    const started = await manager.start();
    assert.equal(started.kind, "static");
    assert.match(await (await fetch(started.url)).text(), /hello preview/);
    manager.stop();
    assert.equal(await refused(started.url), true);
  } finally {
    manager.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a dev script that fails at once is reported with its output and leaves nothing running", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "preview-bad-"));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { dev: "node broken.js" } }));
  writeFileSync(path.join(dir, "broken.js"), `console.error("boom: missing thing"); process.exit(3);`);
  const manager = createPreviewManager({ root: dir, readyTimeoutMs: 20_000 });
  try {
    const result = await manager.start();
    assert.equal(result.ok, false);
    assert.equal(result.code, "NOT_READY");
    assert.ok(result.log.some((line) => line.includes("boom")), result.log.join("|"));
    assert.equal((await manager.status()).running, false);
  } finally {
    manager.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
