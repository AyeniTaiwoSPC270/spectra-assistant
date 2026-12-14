import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startStaticServer } from "../src/preview/staticServer.js";

// A raw request, so "../" reaches the server exactly as written instead of being tidied by fetch.
const raw = (port, requestPath) =>
  new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: requestPath }, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
    }).on("error", reject);
  });

async function boot() {
  const parent = mkdtempSync(path.join(os.tmpdir(), "static-"));
  const root = path.join(parent, "site");
  mkdirSync(path.join(root, "sub"), { recursive: true });
  writeFileSync(path.join(root, "index.html"), "<h1>home</h1>");
  writeFileSync(path.join(root, "app.js"), "console.log(1)");
  writeFileSync(path.join(root, "sub", "index.html"), "<h1>sub</h1>");
  writeFileSync(path.join(root, ".env"), "SECRET=1");
  writeFileSync(path.join(parent, "outside.txt"), "OUTSIDE");
  const server = await startStaticServer({ root });
  return { server, cleanup: () => { server.close(); rmSync(parent, { recursive: true, force: true }); } };
}

test("serves index.html at / and a sub folder, with the right type and no caching", async () => {
  const t = await boot();
  try {
    const home = await raw(t.server.port, "/");
    assert.equal(home.status, 200);
    assert.match(home.body, /home/);
    assert.match(home.headers["content-type"], /text\/html/);
    assert.equal(home.headers["cache-control"], "no-store");
    assert.match((await raw(t.server.port, "/sub")).body, /sub/);
    assert.match((await raw(t.server.port, "/app.js")).headers["content-type"], /javascript/);
  } finally {
    t.cleanup();
  }
});

test("a path that climbs out of the folder never returns the outside file", async () => {
  const t = await boot();
  try {
    for (const p of ["/../outside.txt", "/%2e%2e/outside.txt", "/..%2foutside.txt", "/sub/../../outside.txt"]) {
      const r = await raw(t.server.port, p);
      assert.notEqual(r.status, 200, p);
      assert.ok(!r.body.includes("OUTSIDE"), p);
    }
  } finally {
    t.cleanup();
  }
});

test("secret files and the .git folder are refused, and a missing file is a plain 404", async () => {
  const t = await boot();
  try {
    assert.equal((await raw(t.server.port, "/.env")).status, 404);
    assert.equal((await raw(t.server.port, "/.git/config")).status, 404);
    assert.equal((await raw(t.server.port, "/nope.html")).status, 404);
  } finally {
    t.cleanup();
  }
});

test("only GET and HEAD are answered, and the server is bound to 127.0.0.1", async () => {
  const t = await boot();
  try {
    const status = await new Promise((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: t.server.port, path: "/", method: "POST" }, (res) => { res.resume(); resolve(res.statusCode); });
      req.end();
    });
    assert.equal(status, 405);
    assert.match(t.server.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  } finally {
    t.cleanup();
  }
});
