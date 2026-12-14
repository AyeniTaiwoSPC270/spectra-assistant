# Spectra Code Web Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the standalone Spectra Code agent start, watch and stop one preview server for a project, and show it in the web window's Preview tab and the terminal.

**Architecture:** A preview manager in the engine (`packages/engine/src/preview/`) decides what to run (a `dev` script, or a built-in static server for plain HTML), starts it on a free port, polls until it answers, keeps a 200-line log, and kills the whole process tree on stop. Three tools (`start_preview`, `preview_status`, `stop_preview`) are offered by the loop only when a manager is passed in, and only the standalone driver passes one. The driver turns manager state changes into `preview` session events, which the existing event stream carries to the web page and terminal.

**Tech Stack:** Node >= 22 ESM, `node:http`, `node:child_process`, `node --test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-14-spectra-code-web-preview-design.md`

## Global Constraints

- The engine imports nothing outside `packages/engine/` except `node:*` and the two allowed bare packages; `packages/engine/test/boundary.test.js` enforces it. New files may import `node:*` and other engine files only.
- The agent never supplies a command to start a preview. The manager decides what to run.
- `start_preview` asks in `manual` and `acceptEdits`, runs in `auto`, is refused in `plan`. `preview_status` and `stop_preview` never ask.
- Nothing installs automatically. A project with dependencies and no `node_modules` is refused with a message to install first.
- Only the standalone driver gets the preview tools. The server-bound harness (`lib/spectra/coding/*` wrappers) must not.
- The preview binds `127.0.0.1` only. One preview per session; two sessions get different ports.
- Model-written and process-written text is shown with `textContent`, never `innerHTML`.
- "Verified" keeps its meaning (a build/test command passed after the last change). A running preview is worded as "the server answers", never as "it works".
- Tests use `node --test` with quoted globs (Node 24 fails on a bare directory). New test folders already have `.gitignore` re-includes; new files in `packages/engine/test/` and `apps/*/test/` are tracked.
- Run all git commands as separate simple commands (the worktree guard refuses loops and compound commands). End every commit message with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Setup

- [ ] **Step 1: Make a worktree**

Same pattern as last time: branch `feat/spectra-code-preview` from `main` in `../spectra-code-preview`, then give it the main checkout's `node_modules` with a junction (`mklink /J` in cmd, or `New-Item -ItemType Junction`). Remove the junction with `rmdir` (not a recursive delete) before `git worktree remove`.

- [ ] **Step 2: Baseline**

Run: `node --test "packages/engine/test/*.test.js" "apps/cli/test/*.test.js" "apps/web/test/*.test.js"`
Expected: all pass (80 tests from sub-project 1). If not, stop and report.

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/engine/src/preview/staticServer.js` (new) | Serve one folder over HTTP on 127.0.0.1 for plain HTML projects |
| `packages/engine/src/preview/detect.js` (new) | Decide what to run for a folder and a port |
| `packages/engine/src/preview/manager.js` (new) | Log buffer, port, spawn, readiness polling, status, stop, tree kill |
| `packages/engine/src/preview/tools.js` (new) | The three tool definitions and `runPreviewTool` |
| `packages/engine/src/permissions.js` (modify) | `preview_status` and `stop_preview` always run |
| `packages/engine/src/loop.js` (modify) | Offer and execute the preview tools when a manager is passed |
| `packages/engine/src/intake.js` (modify) | `PREVIEW_GUIDE` |
| `packages/engine/src/driver.js` (modify) | Create the manager, emit `preview` events, expose `driver.preview`, stop on close |
| `packages/engine/src/index.js` (modify) | Export `createPreviewManager` |
| `apps/web/server.js` (modify) | `preview` in `/api/state`, `GET /api/preview`, `POST /api/preview/stop` |
| `apps/web/public/{index.html,app.js,style.css}` (modify) | The Preview tab |
| `apps/cli/terminal.js`, `apps/cli/main.js` (modify) | Preview lines, `/preview`, `/preview stop` |

Tests: `packages/engine/test/{staticServer,previewDetect,previewManager,previewReal,previewTools,previewDriver}.test.js`, `apps/web/test/server.test.js` and `apps/web/test/page.test.js`, `apps/cli/test/{terminal,main}.test.js`.

---

### Task 1: The static server

**Files:**
- Create: `packages/engine/src/preview/staticServer.js`
- Test: `packages/engine/test/staticServer.test.js`

**Interfaces:**
- Produces: `startStaticServer({ root, port = 0 }) -> Promise<{ port, url, close() }>`. `close()` is synchronous (stops accepting, drops open connections).

- [ ] **Step 1: Write the failing test**

```js
// packages/engine/test/staticServer.test.js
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
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test "packages/engine/test/staticServer.test.js"`
Expected: FAIL, cannot find module `../src/preview/staticServer.js`.

- [ ] **Step 3: Write the implementation**

```js
// packages/engine/src/preview/staticServer.js
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { GENERAL_SECRET_PATH, resolveInside } from "../paths.js";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2",
};
const GIT_PATH = /(^|\/)\.git(\/|$)/;

/** Serve one folder on 127.0.0.1 so a plain HTML project can be previewed without any dev server. */
export function startStaticServer({ root, port = 0 }) {
  const server = http.createServer(async (req, res) => {
    const reply = (status, body, type = "text/plain; charset=utf-8") => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (req.method !== "GET" && req.method !== "HEAD") return reply(405, "method not allowed");
    let relative;
    try {
      relative = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "");
    } catch {
      return reply(400, "bad path");
    }
    if (relative === "" || relative.endsWith("/")) relative += "index.html";
    if (GIT_PATH.test(relative)) return reply(404, "not found");
    try {
      let at = resolveInside(root, relative, { secretPattern: GENERAL_SECRET_PATH });
      if (!at.ok) return reply(404, "not found");
      let info = await stat(at.path);
      if (info.isDirectory()) {
        at = resolveInside(root, `${relative}/index.html`, { secretPattern: GENERAL_SECRET_PATH });
        if (!at.ok) return reply(404, "not found");
        info = await stat(at.path);
      }
      if (!info.isFile()) return reply(404, "not found");
      return reply(200, await readFile(at.path), TYPES[path.extname(at.path).toLowerCase()] ?? "application/octet-stream");
    } catch {
      return reply(404, "not found");
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = server.address().port;
      resolve({
        port: actual,
        url: `http://127.0.0.1:${actual}`,
        close() {
          server.close();
          server.closeAllConnections?.();
        },
      });
    });
  });
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `node --test "packages/engine/test/staticServer.test.js" "packages/engine/test/boundary.test.js"`
Expected: PASS. If a traversal case returns 200 for `/sub/../../outside.txt`, stop: `resolveInside` is not confining and the plan's assumption is wrong.

- [ ] **Step 5: Commit**

```
git add packages/engine/src/preview/staticServer.js packages/engine/test/staticServer.test.js
git commit -m "feat(preview): a static server for plain HTML projects"
```

---

### Task 2: Deciding what to run

**Files:**
- Create: `packages/engine/src/preview/detect.js`
- Test: `packages/engine/test/previewDetect.test.js`

**Interfaces:**
- Produces: `detectPreview(root, port) -> { ok: true, kind: "dev-script", args: string[], env: {HOST, PORT}, needsInstall: boolean } | { ok: true, kind: "static" } | { ok: false, code, message }`. `args` are the arguments to `npm`.
- Decision on the spec's open item: only Vite and Next get explicit flags; everything else gets `HOST`/`PORT` in the environment. A third explicit case is not added.

- [ ] **Step 1: Write the failing test**

```js
// packages/engine/test/previewDetect.test.js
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
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test "packages/engine/test/previewDetect.test.js"`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write the implementation**

```js
// packages/engine/src/preview/detect.js
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** What to run for this folder. The agent never names a command; this is the only place that decides. */
export function detectPreview(root, port) {
  const packagePath = path.join(root, "package.json");
  let pkg = null;
  if (existsSync(packagePath)) {
    try {
      pkg = JSON.parse(readFileSync(packagePath, "utf8"));
    } catch {
      return { ok: false, code: "BAD_PACKAGE_JSON", message: "package.json is not valid JSON, so I cannot tell how to start the project." };
    }
  }
  const dev = typeof pkg?.scripts?.dev === "string" ? pkg.scripts.dev : "";
  if (dev) {
    const flags = /\bvite\b/.test(dev)
      ? ["--host", "127.0.0.1", "--port", String(port), "--strictPort"]
      : /\bnext\b/.test(dev)
        ? ["-H", "127.0.0.1", "-p", String(port)]
        : [];
    const declared = Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length;
    return {
      ok: true,
      kind: "dev-script",
      args: ["run", "dev", ...(flags.length ? ["--", ...flags] : [])],
      env: { HOST: "127.0.0.1", PORT: String(port) },
      needsInstall: declared > 0 && !existsSync(path.join(root, "node_modules")),
    };
  }
  if (existsSync(path.join(root, "index.html"))) return { ok: true, kind: "static" };
  return {
    ok: false,
    code: "NOTHING_TO_PREVIEW",
    message: "There is nothing to preview here: no `dev` script in package.json and no index.html. Add one of them first.",
  };
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `node --test "packages/engine/test/previewDetect.test.js"`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```
git add packages/engine/src/preview/detect.js packages/engine/test/previewDetect.test.js
git commit -m "feat(preview): decide what to run for a folder and a port"
```

---

### Task 3: The manager (fake process, fake HTTP)

**Files:**
- Create: `packages/engine/src/preview/manager.js`
- Test: `packages/engine/test/previewManager.test.js`

**Interfaces:**
- Consumes: `detectPreview` (Task 2), `startStaticServer` (Task 1), `childEnvironment` from `../shell.js`.
- Produces: `createPreviewManager(options) -> { start(), status(), stop(), snapshot(), logTail(n) }` and `createLog()`.
  - Options (all but `root` optional, the rest are test seams): `root`, `onState(snapshot)`, `spawnImpl = spawn`, `probe(port) -> Promise<number|null>`, `pickPort() -> Promise<number>`, `startStatic = startStaticServer`, `kill(child) -> void`, `platform = process.platform`, `readyTimeoutMs = 30000`, `graceMs = 10000`, `pollMs = 250`.
  - `start() -> Promise<{ ok: true, url, kind, ready: true, log } | { ok: false, code, message, url?, kind?, ready?: false, log? }>`. `log` is the last 40 lines.
  - `status() -> Promise<{ running, ready, url, httpStatus, state, reason, log }>`, `log` the last 40 lines.
  - `stop() -> { ok: true }`, synchronous.
  - `snapshot() -> { state: "idle"|"starting"|"ready"|"failed"|"stopped", url, kind, reason }`.
  - `logTail(n = 200) -> string[]`.
  - `onState` is called with a snapshot at every state change.
- One deliberate refinement of the spec's failure table: a project with declared dependencies and no `node_modules` is refused *before* starting (`DEPS_MISSING`) instead of starting and showing the log. It says the same thing sooner and avoids a 30-second wait.

- [ ] **Step 1: Write the failing test**

```js
// packages/engine/test/previewManager.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLog, createPreviewManager } from "../src/preview/manager.js";

function project(files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mgr-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const devProject = (dev) => project({ "package.json": JSON.stringify({ scripts: { dev } }) });

function fakes({ answers = [200] } = {}) {
  const spawned = [];
  const killed = [];
  const states = [];
  let probes = 0;
  const spawnImpl = (...call) => {
    const child = Object.assign(new EventEmitter(), { pid: 1000 + spawned.length, stdout: new EventEmitter(), stderr: new EventEmitter() });
    spawned.push({ call, child });
    return child;
  };
  return {
    spawned, killed, states,
    options: {
      platform: "linux",
      spawnImpl,
      pickPort: async () => 5555,
      probe: async () => { const next = answers[Math.min(probes, answers.length - 1)]; probes += 1; return next; },
      kill: (child) => killed.push(child.pid),
      onState: (snap) => states.push(snap.state),
      pollMs: 2, readyTimeoutMs: 200, graceMs: 20,
    },
    get probes() { return probes; },
  };
}

test("a vite script is started with host, port and strictPort, and ready means something answered", async () => {
  const p = devProject("vite");
  const f = fakes();
  try {
    const manager = createPreviewManager({ root: p.dir, ...f.options });
    const result = await manager.start();
    assert.equal(result.ok, true);
    assert.equal(result.ready, true);
    assert.equal(result.kind, "dev-script");
    assert.equal(result.url, "http://127.0.0.1:5555");
    const [file, args, opts] = f.spawned[0].call;
    assert.equal(file, "npm");
    assert.deepEqual(args, ["run", "dev", "--", "--host", "127.0.0.1", "--port", "5555", "--strictPort"]);
    assert.equal(opts.cwd, p.dir);
    assert.equal(opts.env.PORT, "5555");
    assert.equal(opts.detached, true);
    manager.stop();
  } finally { p.cleanup(); }
});

test("a next script gets -H and -p, an unknown script gets only the environment", async () => {
  const next = devProject("next dev");
  const other = devProject("node server.js");
  try {
    const a = fakes();
    await createPreviewManager({ root: next.dir, ...a.options }).start();
    assert.deepEqual(a.spawned[0].call[1], ["run", "dev", "--", "-H", "127.0.0.1", "-p", "5555"]);
    const b = fakes();
    await createPreviewManager({ root: other.dir, ...b.options }).start();
    assert.deepEqual(b.spawned[0].call[1], ["run", "dev"]);
    assert.equal(b.spawned[0].call[2].env.HOST, "127.0.0.1");
  } finally { next.cleanup(); other.cleanup(); }
});

test("on Windows the command is one fixed string run through the shell, with no argument array", async () => {
  const p = devProject("vite");
  const f = fakes();
  try {
    await createPreviewManager({ root: p.dir, ...f.options, platform: "win32" }).start();
    const [command, opts, extra] = f.spawned[0].call;
    assert.equal(command, "npm run dev -- --host 127.0.0.1 --port 5555 --strictPort");
    assert.equal(opts.shell, true);
    assert.equal(extra, undefined);
  } finally { p.cleanup(); }
});

test("plain HTML is served by the built-in static server and starts no process", async () => {
  const p = project({ "index.html": "<p>hi</p>" });
  const f = fakes();
  let closed = false;
  try {
    const manager = createPreviewManager({ root: p.dir, ...f.options, startStatic: async ({ port }) => ({ port, close() { closed = true; } }) });
    const result = await manager.start();
    assert.equal(result.kind, "static");
    assert.equal(result.ready, true);
    assert.equal(f.spawned.length, 0);
    manager.stop();
    assert.equal(closed, true);
  } finally { p.cleanup(); }
});

test("it polls until something answers, and any HTTP status counts", async () => {
  const p = devProject("node s.js");
  const f = fakes({ answers: [null, null, 404] });
  try {
    const result = await createPreviewManager({ root: p.dir, ...f.options }).start();
    assert.equal(result.ready, true);
    assert.equal(f.probes, 3);
  } finally { p.cleanup(); }
});

test("nothing answering is reported with the log, then the process is stopped after the grace period", async () => {
  const p = devProject("node s.js");
  const f = fakes({ answers: [null] });
  try {
    const manager = createPreviewManager({ root: p.dir, ...f.options, readyTimeoutMs: 30 });
    const pending = manager.start();
    await new Promise((resolve) => setTimeout(resolve, 5));
    f.spawned[0].child.stdout.emit("data", "compiling...\n");
    const result = await pending;
    assert.equal(result.ok, false);
    assert.equal(result.code, "NOT_READY");
    assert.equal(result.ready, false);
    assert.ok(result.log.includes("compiling..."));
    assert.equal(manager.snapshot().state, "failed");
    assert.deepEqual(f.killed, []);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(f.killed, [1000]);
    assert.equal(manager.snapshot().state, "stopped");
  } finally { p.cleanup(); }
});

test("a process that exits before answering fails at once with what it printed", async () => {
  const p = devProject("node s.js");
  const f = fakes({ answers: [null] });
  try {
    const manager = createPreviewManager({ root: p.dir, ...f.options, readyTimeoutMs: 5000 });
    const pending = manager.start();
    await new Promise((resolve) => setTimeout(resolve, 5));
    f.spawned[0].child.stderr.emit("data", "Error: Cannot find module 'vite'\n");
    f.spawned[0].child.emit("exit", 1, null);
    const result = await pending;
    assert.equal(result.ok, false);
    assert.match(result.message, /exited/);
    assert.ok(result.log.some((line) => line.includes("Cannot find module")));
  } finally { p.cleanup(); }
});

test("a process that dies after it was ready turns the state to failed and status says it is not running", async () => {
  const p = devProject("node s.js");
  const f = fakes();
  try {
    const manager = createPreviewManager({ root: p.dir, ...f.options });
    await manager.start();
    f.spawned[0].child.emit("exit", 1, null);
    assert.equal(manager.snapshot().state, "failed");
    const status = await manager.status();
    assert.equal(status.running, false);
    assert.equal(status.ready, false);
  } finally { p.cleanup(); }
});

test("the log keeps the last 200 lines, strips colour codes and cuts long lines", () => {
  const log = createLog();
  const write = log.writer();
  for (let i = 0; i < 300; i += 1) write(`line ${i}\n`);
  write("\u001b[32mgreen\u001b[0m\n");
  write(`${"x".repeat(2000)}\n`);
  const tail = log.tail(200);
  assert.equal(tail.length, 200);
  assert.ok(tail.includes("green"));
  assert.ok(tail.every((line) => line.length <= 500));
  assert.ok(!tail.includes("line 0"));
});

test("a line split across two chunks is joined", () => {
  const log = createLog();
  const write = log.writer();
  write("hel");
  write("lo\nwor");
  write("ld\n");
  assert.deepEqual(log.tail(10), ["hello", "world"]);
});

test("starting again restarts: the first process is killed, a second is spawned", async () => {
  const p = devProject("node s.js");
  const f = fakes();
  try {
    const manager = createPreviewManager({ root: p.dir, ...f.options });
    await manager.start();
    await manager.start();
    assert.equal(f.spawned.length, 2);
    assert.deepEqual(f.killed, [1000]);
  } finally { p.cleanup(); }
});

test("stop kills the process, reports stopped, and a second stop is harmless", async () => {
  const p = devProject("node s.js");
  const f = fakes();
  try {
    const manager = createPreviewManager({ root: p.dir, ...f.options });
    await manager.start();
    assert.deepEqual(manager.stop(), { ok: true });
    assert.deepEqual(manager.stop(), { ok: true });
    assert.deepEqual(f.killed, [1000]);
    assert.equal(manager.snapshot().state, "stopped");
    assert.equal((await manager.status()).running, false);
    assert.deepEqual(f.states, ["starting", "ready", "stopped"]);
  } finally { p.cleanup(); }
});

test("missing dependencies are refused before anything starts, and nothing-to-run is refused plainly", async () => {
  const needs = project({ "package.json": JSON.stringify({ scripts: { dev: "vite" }, dependencies: { react: "^18" } }) });
  const empty = project({ "readme.md": "x" });
  const f = fakes();
  try {
    const a = await createPreviewManager({ root: needs.dir, ...f.options }).start();
    assert.equal(a.code, "DEPS_MISSING");
    assert.match(a.message, /install/i);
    const b = await createPreviewManager({ root: empty.dir, ...f.options }).start();
    assert.equal(b.code, "NOTHING_TO_PREVIEW");
    assert.equal(f.spawned.length, 0);
  } finally { needs.cleanup(); empty.cleanup(); }
});

test("status reports the http status of the running preview", async () => {
  const p = devProject("node s.js");
  const f = fakes({ answers: [200, 500] });
  try {
    const manager = createPreviewManager({ root: p.dir, ...f.options });
    await manager.start();
    const status = await manager.status();
    assert.equal(status.running, true);
    assert.equal(status.httpStatus, 500);
    assert.equal(status.url, "http://127.0.0.1:5555");
  } finally { p.cleanup(); }
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test "packages/engine/test/previewManager.test.js"`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write the implementation**

```js
// packages/engine/src/preview/manager.js
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { childEnvironment } from "../shell.js";
import { detectPreview } from "./detect.js";
import { startStaticServer } from "./staticServer.js";

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The last `maxLines` lines of output, colour codes removed, long lines cut. Each stream gets its own writer so half lines join. */
export function createLog({ maxLines = 200, maxLineChars = 500 } = {}) {
  let lines = [];
  const add = (line) => {
    lines.push(line.replace(ANSI, "").slice(0, maxLineChars));
    if (lines.length > maxLines) lines = lines.slice(-maxLines);
  };
  return {
    writer() {
      let pending = "";
      return (chunk) => {
        pending += String(chunk);
        const parts = pending.split(/\r?\n/);
        pending = parts.pop();
        parts.forEach(add);
        if (pending.length > maxLineChars) {
          add(pending);
          pending = "";
        }
      };
    },
    tail: (count = maxLines) => lines.slice(-count),
    clear() {
      lines = [];
    },
  };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Any HTTP answer counts as the page being up; no answer in time is null. */
function httpProbe(port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
  });
}

/** Kill the process and everything it started. Synchronous, so it also works inside an exit handler. */
function killTree(child, platform = process.platform) {
  if (!child?.pid) return;
  try {
    if (platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

export function createPreviewManager({
  root, onState = () => {}, spawnImpl = spawn, probe = httpProbe, pickPort = freePort, startStatic = startStaticServer,
  kill = (child) => killTree(child, process.platform), platform = process.platform, readyTimeoutMs = 30_000, graceMs = 10_000, pollMs = 250,
}) {
  const log = createLog();
  let current = null;
  let snap = { state: "idle", url: null, kind: null, reason: "" };

  const set = (state, patch = {}) => {
    snap = { ...snap, ...patch, state };
    onState({ ...snap });
  };

  // A preview left running when this process ends would hold its port until reboot.
  const onExit = () => teardown();

  function teardown() {
    const mine = current;
    current = null;
    process.removeListener("exit", onExit);
    if (!mine) return;
    clearTimeout(mine.graceTimer);
    if (mine.child) kill(mine.child);
    mine.staticServer?.close();
  }

  function stop() {
    if (!current) return { ok: true };
    teardown();
    set("stopped", { url: null, reason: "" });
    return { ok: true };
  }

  function fail(code, message, extra = {}) {
    set("failed", { reason: message, ...(extra.url ? { url: extra.url } : { url: null }) });
    return { ok: false, code, message, ...extra };
  }

  async function start() {
    teardown(); // a second start is a restart; no "stopped" event, the next state replaces it
    log.clear();
    const port = await pickPort();
    const plan = detectPreview(root, port);
    if (!plan.ok) return fail(plan.code, plan.message);
    if (plan.needsInstall)
      return fail("DEPS_MISSING", "The project's dependencies are not installed. Run the install command (for example `npm install`) first, then start the preview again.");

    const url = `http://127.0.0.1:${port}`;
    const mine = { kind: plan.kind, port, url, child: null, staticServer: null, exited: false, exitInfo: "", graceTimer: null };
    current = mine;
    process.once("exit", onExit);
    set("starting", { url, kind: plan.kind, reason: "" });

    try {
      if (plan.kind === "static") {
        mine.staticServer = await startStatic({ root, port });
      } else {
        const env = { ...childEnvironment(process.env), ...plan.env };
        const win = platform === "win32";
        // On Windows npm is a .cmd file and needs the shell; every token here is a constant or a number, so one fixed string is safe.
        const child = win
          ? spawnImpl(["npm", ...plan.args].join(" "), { cwd: root, env, shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
          : spawnImpl("npm", plan.args, { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
        mine.child = child;
        child.stdout?.on("data", log.writer());
        child.stderr?.on("data", log.writer());
        child.on("error", (error) => {
          mine.exited = true;
          mine.exitInfo = `could not start (${error.message})`;
        });
        child.on("exit", (code, signal) => {
          mine.exited = true;
          mine.exitInfo = `exited with ${code === null || code === undefined ? `signal ${signal}` : `code ${code}`}`;
          if (current === mine) {
            kill(child); // anything it left behind
            if (snap.state === "ready") set("failed", { reason: `The preview process ${mine.exitInfo}.` });
          }
        });
      }
    } catch (error) {
      teardown();
      return fail("START_FAILED", `Could not start the preview: ${error?.message ?? error}`, { url, kind: plan.kind, ready: false, log: log.tail(40) });
    }

    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() < deadline) {
      if (current !== mine) return { ok: false, code: "CANCELLED", message: "The preview was stopped or restarted while it was starting.", ready: false, log: log.tail(40) };
      if (mine.exited) break;
      if ((await probe(port)) !== null) {
        set("ready", { reason: "" });
        return { ok: true, url, kind: plan.kind, ready: true, log: log.tail(40) };
      }
      await sleep(pollMs);
    }
    if (current !== mine) return { ok: false, code: "CANCELLED", message: "The preview was stopped or restarted while it was starting.", ready: false, log: log.tail(40) };

    const message = mine.exited
      ? `The preview process ${mine.exitInfo} before anything answered. Read the log.`
      : `Nothing answered at ${url} within ${Math.round(readyTimeoutMs / 1000)} seconds. Read the log.`;
    const result = fail("NOT_READY", message, { url, kind: plan.kind, ready: false, log: log.tail(40) });
    if (mine.exited) teardown();
    else {
      // Left up a little longer in case it was only slow, then stopped so a failed start leaves nothing running.
      mine.graceTimer = setTimeout(() => {
        if (current === mine) stop();
      }, graceMs);
      mine.graceTimer.unref?.();
    }
    return result;
  }

  async function status() {
    const mine = current;
    const running = Boolean(mine && !mine.exited);
    return {
      running,
      ready: snap.state === "ready" && running,
      url: mine?.url ?? null,
      httpStatus: running ? await probe(mine.port) : null,
      state: snap.state,
      reason: snap.reason,
      log: log.tail(40),
    };
  }

  return { start, status, stop, snapshot: () => ({ ...snap }), logTail: (count = 200) => log.tail(count) };
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `node --test "packages/engine/test/previewManager.test.js" "packages/engine/test/boundary.test.js"`
Expected: PASS (13 + boundary). If "dies after ready" fails, check the `exit` handler order: `current === mine` must still hold when the process exits.

- [ ] **Step 5: Commit**

```
git add packages/engine/src/preview/manager.js packages/engine/test/previewManager.test.js
git commit -m "feat(preview): a manager that starts, watches and stops one preview"
```

---

### Task 4: A real process, end to end

**Files:**
- Test: `packages/engine/test/previewReal.test.js`
- Modify (only if the test finds a bug): `packages/engine/src/preview/manager.js`

**Interfaces:**
- Consumes: the real `createPreviewManager({ root })` with every default.

This is the check that the tree kill really works on this machine (Windows) and on the Linux server. It needs `npm` on `PATH`.

- [ ] **Step 1: Write the test**

```js
// packages/engine/test/previewReal.test.js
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
```

- [ ] **Step 2: Run it**

Run: `node --test "packages/engine/test/previewReal.test.js"`
Expected: PASS. Likely failure points, in order: (a) `npm` not found on `PATH` inside the filtered environment (check `childEnvironment` kept `PATH`/`Path`); (b) on Windows the server pid is still alive (the `taskkill /T` did not reach `node`; check the pid taken is the child of `cmd.exe`); (c) `status.log` lacks "server up" (stdout is buffered by npm; fine if the pid check passes, then drop that single assertion and note why in the commit). Fix in `manager.js` only if a real bug shows; do not weaken the "port closed" and "process dead" assertions.

- [ ] **Step 3: Commit**

```
git add packages/engine/test/previewReal.test.js packages/engine/src/preview/manager.js
git commit -m "test(preview): a real process is started, answers and leaves nothing behind when stopped"
```

---

### Task 5: The tools, their permissions and the loop

**Files:**
- Create: `packages/engine/src/preview/tools.js`
- Modify: `packages/engine/src/permissions.js` (the always-run line and one exported set)
- Modify: `packages/engine/src/loop.js` (import, `createCodeLoop` parameter, `executeOne`, `offered`)
- Test: `packages/engine/test/previewTools.test.js`

**Interfaces:**
- Produces from `tools.js`: `PREVIEW_START = "start_preview"`, `PREVIEW_STATUS = "preview_status"`, `PREVIEW_STOP = "stop_preview"`, `PREVIEW_TOOL_NAMES: Set<string>`, `previewToolDefinitions` (3 OpenAI-shaped definitions), `runPreviewTool(manager, name) -> Promise<object>`.
- Produces from `permissions.js`: `PREVIEW_LOOK_TOOLS = new Set(["preview_status", "stop_preview"])`, folded into the always-run rule.
- `createCodeLoop({ ..., preview = null })`: when a manager is passed the three definitions are offered; when not, a call to any of them is `UNKNOWN_TOOL` and never asks.

- [ ] **Step 1: Write the failing test**

```js
// packages/engine/test/previewTools.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createCodeSessions } from "../src/session.js";
import { createCodingTools } from "../src/tools.js";
import { createCodeLoop } from "../src/loop.js";
import { decide } from "../src/permissions.js";
import { PREVIEW_TOOL_NAMES, previewToolDefinitions, runPreviewTool } from "../src/preview/tools.js";

const call = (id, name, args = {}) => ({ id, name, args });

test("the three tools are defined with no parameters, so the agent can never name a command", () => {
  assert.deepEqual([...PREVIEW_TOOL_NAMES].sort(), ["preview_status", "start_preview", "stop_preview"]);
  for (const tool of previewToolDefinitions) {
    assert.deepEqual(Object.keys(tool.function.parameters.properties), []);
    assert.equal(tool.function.parameters.additionalProperties, false);
  }
});

test("permissions: start_preview asks in manual and acceptEdits, runs in auto, is refused in plan; look and stop never ask", () => {
  assert.equal(decide({ mode: "manual", tool: "start_preview" }), "ask");
  assert.equal(decide({ mode: "acceptEdits", tool: "start_preview" }), "ask");
  assert.equal(decide({ mode: "auto", tool: "start_preview" }), "run");
  assert.equal(decide({ mode: "plan", tool: "start_preview" }), "deny");
  for (const mode of ["manual", "acceptEdits", "plan", "auto"]) {
    assert.equal(decide({ mode, tool: "preview_status" }), "run", mode);
    assert.equal(decide({ mode, tool: "stop_preview" }), "run", mode);
  }
  assert.equal(decide({ mode: "auto", tool: "start_preview", rules: { deny: [{ tool: "start_preview" }] } }), "deny");
});

test("runPreviewTool maps each tool to the manager", async () => {
  const seen = [];
  const manager = {
    start: async () => { seen.push("start"); return { ok: true, ready: true }; },
    status: async () => { seen.push("status"); return { running: true }; },
    stop: () => { seen.push("stop"); return { ok: true }; },
  };
  assert.deepEqual(await runPreviewTool(manager, "start_preview"), { ok: true, ready: true });
  assert.deepEqual(await runPreviewTool(manager, "preview_status"), { running: true });
  assert.deepEqual(await runPreviewTool(manager, "stop_preview"), { ok: true });
  assert.deepEqual(seen, ["start", "status", "stop"]);
  assert.equal((await runPreviewTool(manager, "other")).code, "UNKNOWN_TOOL");
});

function setup({ replies, preview, mode = "auto" }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "preview-loop-"));
  const db = openStore(path.join(dir, "s.db"));
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: dir, mode }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const sent = [];
  const provider = {
    async generate(request) {
      sent.push({ ...request, messages: [...request.messages] });
      const next = replies.shift();
      if (!next) throw new Error("scripted replies ran out");
      return next;
    },
  };
  const shell = { async execute() { return { ok: true, exitCode: 0 }; }, async approve() { return { ok: true, exitCode: 0 }; } };
  const loop = createCodeLoop({ provider, tools, sessions, shell, db, preview });
  return { dir, sessions, session, loop, sent, cleanup: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("with a manager the loop offers the tools and runs them; the result goes back to the model", async () => {
  const manager = { start: async () => ({ ok: true, url: "http://127.0.0.1:1", kind: "static", ready: true, log: [] }), status: async () => ({ running: true }), stop: () => ({ ok: true }) };
  const t = setup({ preview: manager, replies: [{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "done", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "preview it", system: "s", mode: "auto", root: t.dir });
    const names = t.sent[0].tools.map((tool) => tool.function.name);
    for (const name of ["start_preview", "preview_status", "stop_preview"]) assert.ok(names.includes(name), name);
    assert.equal(JSON.parse(t.sent[1].messages.at(-1).content).url, "http://127.0.0.1:1");
  } finally { t.cleanup(); }
});

test("without a manager the tools are not offered, and a made-up call is unknown and never asks", async () => {
  const t = setup({ preview: null, mode: "manual", replies: [{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "ok", toolCalls: [] }] });
  try {
    let asked = false;
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "manual", root: t.dir, approve: async () => { asked = true; return true; } });
    assert.ok(!t.sent[0].tools.some((tool) => tool.function.name === "start_preview"));
    assert.equal(JSON.parse(t.sent[1].messages.at(-1).content).code, "UNKNOWN_TOOL");
    assert.equal(asked, false);
  } finally { t.cleanup(); }
});

test("plan mode refuses start_preview and the manager is never touched", async () => {
  let started = false;
  const manager = { start: async () => { started = true; return { ok: true }; }, status: async () => ({}), stop: () => ({ ok: true }) };
  const t = setup({ preview: manager, mode: "plan", replies: [{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "ok", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "plan", root: t.dir });
    assert.equal(started, false);
    assert.equal(JSON.parse(t.sent[1].messages.at(-1).content).code, "DENIED");
  } finally { t.cleanup(); }
});

test("in manual mode start_preview asks first, and a no means it does not start", async () => {
  let started = false;
  const manager = { start: async () => { started = true; return { ok: true }; }, status: async () => ({}), stop: () => ({ ok: true }) };
  const t = setup({ preview: manager, mode: "manual", replies: [{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "ok", toolCalls: [] }] });
  try {
    const asked = [];
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "manual", root: t.dir, approve: async (request) => { asked.push(request.tool); return false; } });
    assert.deepEqual(asked, ["start_preview"]);
    assert.equal(started, false);
    assert.equal(JSON.parse(t.sent[1].messages.at(-1).content).code, "DECLINED");
  } finally { t.cleanup(); }
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test "packages/engine/test/previewTools.test.js"`
Expected: FAIL, cannot find module `../src/preview/tools.js`.

- [ ] **Step 3: Write `tools.js`**

```js
// packages/engine/src/preview/tools.js
export const PREVIEW_START = "start_preview";
export const PREVIEW_STATUS = "preview_status";
export const PREVIEW_STOP = "stop_preview";
export const PREVIEW_TOOL_NAMES = new Set([PREVIEW_START, PREVIEW_STATUS, PREVIEW_STOP]);

const none = { type: "object", properties: {}, additionalProperties: false };

export const previewToolDefinitions = [
  {
    type: "function",
    function: {
      name: PREVIEW_START,
      description:
        "Start the project's preview so he can see it in the Preview tab. It runs the project's `dev` script, or serves index.html, and waits until something answers. You choose nothing: it picks the command and the port. It never installs packages: if dependencies are missing, run the install command first. Starting again restarts it. A running preview means the server answers, not that the app is right.",
      parameters: none,
    },
  },
  {
    type: "function",
    function: {
      name: PREVIEW_STATUS,
      description: "Check the preview: whether it is running, the HTTP status of its home page and the last lines of its output. Use it after a change to see compile errors.",
      parameters: none,
    },
  },
  { type: "function", function: { name: PREVIEW_STOP, description: "Stop the preview.", parameters: none } },
];

export async function runPreviewTool(manager, name) {
  if (name === PREVIEW_START) return manager.start();
  if (name === PREVIEW_STATUS) return manager.status();
  if (name === PREVIEW_STOP) return manager.stop();
  return { ok: false, code: "UNKNOWN_TOOL", message: `There is no preview tool named ${String(name).slice(0, 60)}.` };
}
```

- [ ] **Step 4: Edit `permissions.js`**

Below the `INTERVIEW_TOOLS` line add:

```js
// Looking at the preview and stopping it change nothing he would mind, so they never ask. Starting one runs a process and does ask.
export const PREVIEW_LOOK_TOOLS = new Set(["preview_status", "stop_preview"]);
```

In `byMode`, change the first line to:

```js
if (READ_TOOLS.has(tool) || tool === TODO_TOOL || tool === NOTE_TOOL || INTERVIEW_TOOLS.has(tool) || PREVIEW_LOOK_TOOLS.has(tool)) return "run";
```

(`start_preview` needs no new code: plan mode already denies unknown tools, and the closing "everything else is as consequential as a command" line asks in manual and acceptEdits and runs otherwise.)

- [ ] **Step 5: Edit `loop.js`**

Add the import after the interview import:

```js
import { PREVIEW_TOOL_NAMES, previewToolDefinitions, runPreviewTool } from "./preview/tools.js";
```

Change the signature to `createCodeLoop({ provider, tools, sessions, shell, db = null, now = Date.now, checkpoints = null, queue = null, hooks = null, mcp = null, preview = null, auditFn = () => {} })`.

In `executeOne`, directly after the MCP "unknown" block add:

```js
    // The preview tools exist only where a manager was given; elsewhere the name is simply unknown, and nobody is asked.
    if (PREVIEW_TOOL_NAMES.has(name) && !preview) {
      sessions.append(session.id, { kind: "tool_call", tool: name, verdict: "deny", resultCode: "UNKNOWN_TOOL" });
      return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${String(name).slice(0, 60)}.` };
    }
```

In the execution chain, add a branch before the final `else`:

```js
    } else if (PREVIEW_TOOL_NAMES.has(name)) {
      result = await runPreviewTool(preview, name);
    } else if (isMcpTool(name)) {
```

(Put it before the `isMcpTool` branch; preview names contain no `__`, so order is only for readability.) In `run`, extend `offered`:

```js
const offered = [...tools.definitions, ...(runCommandDefinition ? [runCommandDefinition] : []), ...(preview ? previewToolDefinitions : []), ...(mcp?.definitions() ?? []), ...interview];
```

- [ ] **Step 6: Run the new test and the regression set**

Run: `node --test "packages/engine/test/*.test.js"`
Then: `node --test "tests/coding*.test.js"` (the server wrappers' existing tests; list them with Glob `tests/*coding*` if the name differs).
Expected: all pass. The old server harness passes no `preview`, so nothing changes for it.

- [ ] **Step 7: Commit**

```
git add packages/engine/src/preview/tools.js packages/engine/src/permissions.js packages/engine/src/loop.js packages/engine/test/previewTools.test.js
git commit -m "feat(preview): the three preview tools, their permissions and the loop seam"
```

---

### Task 6: The driver owns the manager

**Files:**
- Modify: `packages/engine/src/intake.js` (add `PREVIEW_GUIDE`)
- Modify: `packages/engine/src/driver.js`
- Modify: `packages/engine/src/index.js`
- Test: `packages/engine/test/previewDriver.test.js`, plus one assertion in `packages/engine/test/intake.test.js`

**Interfaces:**
- Consumes: `createPreviewManager` (Task 3), the loop's `preview` param (Task 5).
- Produces:
  - `createDriver({ ..., createPreview = createPreviewManager })`. The seam lets tests inject a fake.
  - `driver.preview = { snapshot(), status(), logTail(n), stop() }` (the manager).
  - A `preview` session event on every state change: `{ kind: "preview", tool: "preview", resultCode: <state>, args: { url, kind, reason } }`. It reaches `front.onEvent` through the existing session hook, shaped as `{ kind: "preview", resultCode, args: { url, kind, reason } }`.
  - `driver.close()` stops the preview.
  - `PREVIEW_GUIDE` appended to the system prompt for build flows.

- [ ] **Step 1: Write the failing tests**

```js
// packages/engine/test/previewDriver.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createDriver } from "../src/driver.js";
import { PREVIEW_GUIDE } from "../src/intake.js";

const call = (id, name, args = {}) => ({ id, name, args });

function folder() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pd-"));
  const home = mkdtempSync(path.join(os.tmpdir(), "pd-home-"));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
  const db = openStore(path.join(home, "s.db"));
  return { dir, db, cleanup: () => { db.close(); rmSync(dir, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); } };
}

function fakeManager() {
  const log = [];
  let onState = () => {};
  const manager = {
    log,
    start: async () => { onState({ state: "starting", url: "http://127.0.0.1:9", kind: "dev-script", reason: "" }); onState({ state: "ready", url: "http://127.0.0.1:9", kind: "dev-script", reason: "" }); log.push("start"); return { ok: true, url: "http://127.0.0.1:9", kind: "dev-script", ready: true, log: [] }; },
    status: async () => ({ running: true }),
    stop: () => { log.push("stop"); return { ok: true }; },
    snapshot: () => ({ state: "idle", url: null, kind: null, reason: "" }),
    logTail: () => [],
  };
  return { manager, factory: (options) => { onState = options.onState; return manager; } };
}

function scripted(replies) {
  const sent = [];
  return { sent, generate: async (request) => { sent.push({ ...request, messages: [...request.messages] }); const next = replies.shift(); if (!next) throw new Error("ran out"); return next; } };
}

test("the standalone driver offers the preview tools and turns manager states into preview events", async () => {
  const t = folder();
  const fake = fakeManager();
  const events = [];
  try {
    const model = scripted([{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "running", toolCalls: [] }]);
    const driver = createDriver({
      root: t.dir, store: t.db, model, createPreview: fake.factory,
      front: { approve: async () => true, onEvent: (event) => events.push(event) },
    });
    driver.setMode("auto");
    await driver.send("tweak the header");
    assert.ok(model.sent[0].tools.some((tool) => tool.function.name === "start_preview"));
    const previews = events.filter((event) => event.kind === "preview");
    assert.deepEqual(previews.map((event) => event.resultCode), ["starting", "ready"]);
    assert.equal(previews[1].args.url, "http://127.0.0.1:9");
    assert.equal(driver.preview, fake.manager);
  } finally { t.cleanup(); }
});

test("plan mode refuses start_preview through the driver", async () => {
  const t = folder();
  const fake = fakeManager();
  try {
    const model = scripted([{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "ok", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, createPreview: fake.factory, front: { approve: async () => true } });
    driver.setMode("plan");
    await driver.send("tweak the header");
    assert.ok(!fake.manager.log.includes("start"));
    assert.equal(JSON.parse(model.sent[1].messages.at(-1).content).code, "DENIED");
  } finally { t.cleanup(); }
});

test("closing the session stops the preview", () => {
  const t = folder();
  const fake = fakeManager();
  try {
    const driver = createDriver({ root: t.dir, store: t.db, model: scripted([]), createPreview: fake.factory, front: { approve: async () => true } });
    driver.close();
    assert.deepEqual(fake.manager.log, ["stop"]);
  } finally { t.cleanup(); }
});

test("the preview guide tells the agent to check status, and never to claim the app works", () => {
  assert.match(PREVIEW_GUIDE, /start_preview/);
  assert.match(PREVIEW_GUIDE, /preview_status/);
  assert.match(PREVIEW_GUIDE, /never say it works/i);
  assert.ok(!/guarantee/i.test(PREVIEW_GUIDE));
});

test("a build request gets the preview guide in its system prompt", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pd-empty-"));
  const home = mkdtempSync(path.join(os.tmpdir(), "pd-empty-home-"));
  const db = openStore(path.join(home, "s.db"));
  const fake = fakeManager();
  try {
    const model = scripted([{ text: "hi", toolCalls: [] }]);
    const driver = createDriver({ root: dir, store: db, model, createPreview: fake.factory, front: { approve: async () => true, ask: async () => [], reviewPlan: async () => ({ decision: "approve" }) } });
    await driver.send("build me a habit tracker, just use defaults");
    assert.match(model.sent[0].system, /preview_status/);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test "packages/engine/test/previewDriver.test.js"`
Expected: FAIL (`PREVIEW_GUIDE` not exported, `createPreview` ignored).

- [ ] **Step 3: Add `PREVIEW_GUIDE` to `intake.js`** (after `YOLO_GUIDE`)

```js
export const PREVIEW_GUIDE = [
  "Preview: for a web app, once the build check has passed, call start_preview so he can see it, then call preview_status and report what it says (running, the HTTP status, and any errors in the output).",
  "A running preview only means the server answers. Say 'the preview is running', never say it works, and keep 'verified' for a build or test command that passed after your last change.",
  "If dependencies are missing, run the install command first. After a later change, call preview_status again to see compile errors.",
].join("\n");
```

- [ ] **Step 4: Edit `driver.js`**

Imports: add `import { createPreviewManager } from "./preview/manager.js";` and add `PREVIEW_GUIDE` to the `intake.js` import.

Signature: add `createPreview = createPreviewManager` to the destructured options.

After `const checkpoints = ...` create the manager, then pass it to the loop:

```js
  // Every state change is also a session event, which is how both front ends and a resumed session learn about it.
  const preview = createPreview({
    root: repo,
    onState: (state) => sessions.append(session.id, { kind: "preview", tool: "preview", resultCode: state.state, args: { url: state.url, kind: state.kind, reason: state.reason } }),
  });
  const loop = createCodeLoop({ provider: model, tools, sessions, shell: shellTools, db: store, auditFn, checkpoints, queue: createHeavyQueue(), preview });
```

(Replace the existing `const loop = ...` line.) In `send`, change the guide assembly:

```js
      const system = [buildCodingPrompt(input), guide, flow === "build" ? PREVIEW_GUIDE : ""].filter(Boolean).join("\n\n");
```

In the returned object add `preview,` next to `session,`, and change `close()` to stop the preview first:

```js
    close() {
      preview.stop();
      sessions.close(session.id, { status: "done", verifyState: sessions.get(session.id)?.verifyState ?? "none" });
    },
```

- [ ] **Step 5: Edit `index.js`**: add `export { createPreviewManager } from "./preview/manager.js";`

- [ ] **Step 6: Run the engine suite**

Run: `node --test "packages/engine/test/*.test.js"`
Expected: PASS, including `driver.test.js`, `e2e.test.js` and `boundary.test.js`. If an existing driver test now sees a preview event it did not expect, adjust only an assertion that counted all events, not behavior.

- [ ] **Step 7: Commit**

```
git add packages/engine/src/intake.js packages/engine/src/driver.js packages/engine/src/index.js packages/engine/test/previewDriver.test.js
git commit -m "feat(preview): the standalone driver owns a preview manager and reports its states"
```

---

### Task 7: The web server tells the page

**Files:**
- Modify: `apps/web/server.js`
- Test: `apps/web/test/server.test.js`

**Interfaces:**
- Consumes: `driver.preview` (Task 6): `snapshot()`, `logTail(n)`, `stop()`.
- Produces: `GET /api/state` gains `preview: { state, url, kind, reason } | null`. `GET /api/preview` returns `{ ...snapshot, log: string[] }` (last 200 lines). `POST /api/preview/stop` stops it and returns `{ ok: true }`. Both are behind the existing token, Host and Origin checks. A driver with no `preview` (the existing fake) gets `preview: null`, `GET /api/preview` returns `{ state: "idle", url: null, kind: null, reason: "", log: [] }`, and stop is a no-op `{ ok: true }`.

- [ ] **Step 1: Add a preview to the fake driver and write the failing tests**

In `fakeDriver` in `apps/web/test/server.test.js` add:

```js
    preview: {
      state: { state: "ready", url: "http://127.0.0.1:5173", kind: "dev-script", reason: "" },
      snapshot() { return this.state; },
      logTail: () => ["ready in 300 ms"],
      stop() { calls.push("preview-stop"); this.state = { state: "stopped", url: null, kind: null, reason: "" }; return { ok: true }; },
    },
```

Add tests (use the file's existing `boot()`/`call`/`raw` helpers; match how nearby tests destructure them):

```js
test("state carries the preview, and /api/preview returns it with the log", async () => {
  const t = await boot();
  try {
    const state = await (await t.call("/api/state")).json();
    assert.equal(state.preview.state, "ready");
    assert.equal(state.preview.url, "http://127.0.0.1:5173");
    const detail = await (await t.call("/api/preview")).json();
    assert.deepEqual(detail.log, ["ready in 300 ms"]);
  } finally { await t.cleanup(); }
});

test("POST /api/preview/stop stops it, and needs the token", async () => {
  const t = await boot();
  try {
    assert.deepEqual(await (await t.call("/api/preview/stop", { method: "POST", body: {} })).json(), { ok: true });
    assert.ok(t.calls.includes("preview-stop"));
    const noToken = await fetch(`${t.server.url}/api/preview/stop`, { method: "POST" });
    assert.equal(noToken.status, 403);
  } finally { await t.cleanup(); }
});

test("preview events pass through the event stream like any other event", async () => {
  const t = await boot();
  try {
    const seen = new Promise((resolve) => {
      const req = http.get({ host: "127.0.0.1", port: t.server.port, path: `/api/events?token=${t.server.token}` }, (res) => {
        let text = "";
        res.on("data", (chunk) => { text += chunk; if (text.includes('"kind":"preview"')) { req.destroy(); resolve(text); } });
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    t.front().onEvent({ sessionId: 1, seq: 9, kind: "preview", resultCode: "ready", args: { url: "http://127.0.0.1:5173" } });
    assert.match(await seen, /"resultCode":"ready"/);
  } finally { await t.cleanup(); }
});
```

If `boot()` does not already return `calls`, `front` (as a function) and `cleanup`, extend its returned object with them (the existing `front` variable is captured inside `boot`; return `front: () => front`, `calls`, `cleanup`). Check the existing return shape first and keep the existing tests unchanged.

- [ ] **Step 2: Run it to see it fail**

Run: `node --test "apps/web/test/server.test.js"`
Expected: the three new tests FAIL (`state.preview` undefined; 404 on `/api/preview`).

- [ ] **Step 3: Edit `server.js`**

In the `/api/state` reply add `preview: driver.preview?.snapshot() ?? null`. Add two routes next to the others:

```js
      if (req.method === "GET" && url.pathname === "/api/preview") {
        const shot = driver.preview?.snapshot() ?? { state: "idle", url: null, kind: null, reason: "" };
        return send(res, 200, { ...shot, log: driver.preview?.logTail(200) ?? [] });
      }
```

and inside the `POST` block, before the `/api/message` branch's sibling branches:

```js
        if (url.pathname === "/api/preview/stop") {
          driver.preview?.stop();
          return send(res, 200, { ok: true });
        }
```

- [ ] **Step 4: Run it**

Run: `node --test "apps/web/test/*.test.js"`
Expected: PASS.

- [ ] **Step 5: Commit**

```
git add apps/web/server.js apps/web/test/server.test.js
git commit -m "feat(web): the preview state, log and stop over the local API"
```

---

### Task 8: The Preview tab

**Files:**
- Modify: `apps/web/public/index.html`, `apps/web/public/app.js`, `apps/web/public/style.css`
- Test: `apps/web/test/page.test.js` (new)

**Interfaces:**
- Consumes: `/api/state` `.preview`, `/api/preview`, `/api/preview/stop`, and `preview` events on `/api/events` (shaped `{ kind: "preview", resultCode: state, args: { url, kind, reason } }`).

The page cannot be unit-tested without a browser, so the automated test checks the safety properties of the markup and script, and the real look is checked by hand in Task 10.

- [ ] **Step 1: Write the failing test**

```js
// apps/web/test/page.test.js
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
  assert.ok(!script.includes("innerHTML"));
  assert.match(script, /127\\\.0\\\.0\\\.1/);
});

test("the old placeholder is gone and the bar has its controls", () => {
  assert.ok(!html.includes("is coming in the next step"));
  for (const id of ["previewDot", "previewUrl", "previewReload", "previewOpen", "previewStop", "previewLogs", "previewLog", "previewMsg"]) assert.ok(html.includes(`id="${id}"`), id);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test "apps/web/test/page.test.js"`
Expected: FAIL (no iframe).

- [ ] **Step 3: Replace the placeholder pane in `index.html`**

Replace the `<div id="preview" ...>` line with:

```html
      <div id="preview" class="pane" hidden>
        <div id="previewBar">
          <span id="previewDot" class="dot" title="idle"></span>
          <span id="previewUrl" class="muted">no preview running</span>
          <span class="grow"></span>
          <button type="button" id="previewReload">Reload</button>
          <button type="button" id="previewOpen">Open</button>
          <button type="button" id="previewStop">Stop</button>
          <button type="button" id="previewLogs">Logs</button>
        </div>
        <p id="previewMsg" class="muted">Ask for a web app and the preview appears here once it is running. A running preview only means the page answers, not that it is right.</p>
        <iframe id="previewFrame" title="Preview of the project" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" hidden></iframe>
        <pre id="previewLog" hidden></pre>
      </div>
```

- [ ] **Step 4: Edit `app.js`**

Replace the nav handler block with a reusable `showTab`:

```js
function showTab(name) {
  document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x.dataset.tab === name));
  for (const id of ["files", "diff", "preview"]) $(id).hidden = id !== name;
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
```

Add the preview code above `listen()`:

```js
// The preview is model-written code, so it is framed only at a local address and always in a sandboxed iframe.
const LOCAL_URL = /^http:\/\/127\.0\.0\.1:\d+$/;
let previewUrl = null;
let logsOpen = false;

async function refreshPreviewLog() {
  if (!logsOpen) return;
  const detail = await (await api("/api/preview")).json();
  $("previewLog").textContent = detail.log.join("\n") || "no output yet";
}

function renderPreview(preview) {
  const state = preview?.state ?? "idle";
  const url = preview?.url && LOCAL_URL.test(preview.url) ? preview.url : null;
  $("previewDot").className = `dot ${state}`;
  $("previewDot").title = state;
  $("previewUrl").textContent = url ?? "no preview running";
  const frame = $("previewFrame");
  if (state === "ready" && url) {
    if (previewUrl !== url) frame.src = url;
    previewUrl = url;
    frame.hidden = false;
    $("previewMsg").textContent = "Running: the page answers. That does not mean it is right.";
  } else {
    previewUrl = null;
    frame.removeAttribute("src");
    frame.hidden = true;
    $("previewMsg").textContent =
      state === "failed" ? `The preview failed: ${preview.reason || "unknown reason"}. Open Logs for the last output.`
      : state === "starting" ? "Starting the preview…"
      : state === "stopped" ? "The preview is stopped."
      : "Ask for a web app and the preview appears here once it is running. A running preview only means the page answers, not that it is right.";
    if (state === "failed") { logsOpen = true; $("previewLog").hidden = false; }
  }
  refreshPreviewLog();
}

$("previewReload").addEventListener("click", () => { if (previewUrl) $("previewFrame").src = previewUrl; });
$("previewOpen").addEventListener("click", () => { if (previewUrl) window.open(previewUrl, "_blank", "noopener"); });
$("previewStop").addEventListener("click", async () => { await post("/api/preview/stop"); });
$("previewLogs").addEventListener("click", () => {
  logsOpen = !logsOpen;
  $("previewLog").hidden = !logsOpen;
  refreshPreviewLog();
});
```

In `listen()`, inside the `data.type === "event"` branch, before `describe`:

```js
      if (data.event.kind === "preview") {
        const state = data.event.resultCode;
        renderPreview({ state, url: data.event.args?.url, reason: data.event.args?.reason });
        if (state === "ready") { showTab("preview"); add("note", `preview running at ${data.event.args?.url}`); }
        return;
      }
```

In the start-up block after `setRunning(state.running);` add `renderPreview(state.preview);`.

Note the preview's own `Stop` button sends `/api/preview/stop`; the manager emits `stopped`, which arrives as an event and re-renders. No local state change is needed.

- [ ] **Step 5: Add to `style.css`**

```css
#previewBar { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; }
#previewUrl { font: 13px ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; }
.dot { width: 10px; height: 10px; border-radius: 50%; background: var(--soft); display: inline-block; }
.dot.ready { background: var(--ok); } .dot.starting { background: var(--warn); } .dot.failed { background: #d33; }
#previewFrame { width: 100%; height: calc(100% - 90px); min-height: 320px; border: 1px solid var(--line); border-radius: 8px; background: #fff; }
#previewLog { max-height: 40%; overflow: auto; margin-top: 8px; padding: 8px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; }
```

(If `--ok` / `--warn` / `--soft` are not defined, the file already uses them; check `:root` at the top and reuse its names.)

- [ ] **Step 6: Run the web tests**

Run: `node --test "apps/web/test/*.test.js"`
Expected: PASS.

- [ ] **Step 7: Commit**

```
git add apps/web/public apps/web/test/page.test.js
git commit -m "feat(web): a Preview tab with a sandboxed frame, status, logs and stop"
```

---

### Task 9: The terminal

**Files:**
- Modify: `apps/cli/terminal.js` (`formatEvent`), `apps/cli/main.js` (`/preview`, help)
- Test: `apps/cli/test/terminal.test.js`, `apps/cli/test/main.test.js`

**Interfaces:**
- Consumes: `preview` events (Task 6), `driver.preview.snapshot()/logTail()/stop()`.
- Produces: `formatEvent` prints `· preview ready: <url>` and `· preview failed: <reason>`, nothing for `starting` and `stopped`. `/preview` prints the state, URL and the last 20 log lines; `/preview stop` stops it.

- [ ] **Step 1: Write the failing tests**

In `terminal.test.js` add:

```js
test("preview events print the address when ready and the reason when failed, and nothing else", () => {
  assert.equal(formatEvent({ kind: "preview", resultCode: "ready", args: { url: "http://127.0.0.1:5173" } }), "· preview ready: http://127.0.0.1:5173");
  assert.equal(formatEvent({ kind: "preview", resultCode: "failed", args: { reason: "Nothing answered" } }), "· preview failed: Nothing answered");
  assert.equal(formatEvent({ kind: "preview", resultCode: "starting", args: { url: "http://127.0.0.1:5173" } }), null);
  assert.equal(formatEvent({ kind: "preview", resultCode: "stopped", args: {} }), null);
});
```

In `main.test.js` add (uses the existing `run` helper; no browser is opened):

```js
test("/preview with nothing running says so, and /preview stop is harmless", async () => {
  const { text } = await run({ argv: [], lines: ["/preview", "/preview stop", "/quit"] });
  assert.match(text, /no preview/i);
  assert.match(text, /preview stopped|nothing to stop/i);
});

test("/help lists /preview", async () => {
  const { text } = await run({ argv: [], lines: ["/help", "/quit"] });
  assert.ok(text.includes("/preview"));
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test "apps/cli/test/*.test.js"`
Expected: the new tests FAIL.

- [ ] **Step 3: Edit `terminal.js`**

In `formatEvent`, before the final `return null`:

```js
  if (event.kind === "preview") {
    if (event.resultCode === "ready") return `· preview ready: ${event.args?.url ?? ""}`;
    if (event.resultCode === "failed") return `· preview failed: ${event.args?.reason ?? "unknown reason"}`;
    return null;
  }
```

- [ ] **Step 4: Edit `main.js`**

Add a line to `HELP` after `/diff`: `"/preview         show the running preview and its recent output; /preview stop stops it",`

Add before the `/model` handler:

```js
    if (text === "/preview" || text === "/preview stop") {
      const preview = driver.preview;
      const shot = preview.snapshot();
      if (text === "/preview stop") {
        say(shot.state === "ready" || shot.state === "starting" || shot.state === "failed" ? (preview.stop(), "preview stopped") : "nothing to stop");
        continue;
      }
      if (shot.state === "idle" || shot.state === "stopped") say("no preview is running. Ask for a web app, or have it start one.");
      else say([`preview ${shot.state}${shot.url ? `: ${shot.url}` : ""}${shot.reason ? ` (${shot.reason})` : ""}`, ...preview.logTail(20)].join("\n"));
      continue;
    }
```

- [ ] **Step 5: Run the CLI tests**

Run: `node --test "apps/cli/test/*.test.js"`
Expected: PASS.

- [ ] **Step 6: Commit**

```
git add apps/cli
git commit -m "feat(cli): preview lines in the terminal, /preview and /preview stop"
```

---

### Task 10: Docs, the whole suite, the server, and the live test

**Files:**
- Modify: `docs/SPECTRA_CODE.md` (a "Preview" section), `README.md` (honest-status bullet: preview exists, and its limit)
- Modify: `docs/superpowers/specs/2026-12-14-spectra-code-web-preview-design.md` (status line: built; the two open items settled, and the `DEPS_MISSING` refinement)
- Memory: update `spectra-code-chat-to-build.md` (preview built) in the memory folder and its `MEMORY.md` line

- [ ] **Step 1: Write the docs**

`docs/SPECTRA_CODE.md` "Preview" section must say, in plain words: what it starts (a `dev` script, or index.html served locally), that it asks first in manual and edits-allowed modes, that it never installs packages, that it only listens on this computer, what `/preview` and the Stop button do, and the two limits: errors that only happen in the browser are not seen by the agent, and "running" means the page answers, not that it is right. No guarantee wording.

- [ ] **Step 2: Full local suite**

Run: `node --test` (the repo's `npm test`)
Expected: everything passes except the one pre-existing skip. Report the exact counts. If a test fails, stop and report it with its output.

- [ ] **Step 3: Server regression**

The server-bound harness must be unchanged. Run `node --test "tests/*coding*.test.js"` (or the actual names found by Glob) and confirm it still passes, then confirm by reading `lib/spectra/coding/loop.js` that it passes no `preview` option.

- [ ] **Step 4: Finish the branch**

Use superpowers:finishing-a-development-branch: run the suite on the branch, ask the base-branch question, offer the menu, and wait for the owner. On "merge and deploy", the deploy is the usual `git pull --ff-only origin main` and `pm2 restart spectra --update-env` on the server. The server gets the code but never starts a preview (the server harness has no manager), so after the restart check `/api/code/*` still answers 200 and run the engine tests there (Node 22 prints TAP when piped; filter on `# pass` and `# fail`).

- [ ] **Step 5: The live test, by the owner (cannot be automated)**

In an empty folder with a real key:
1. `spectra-code --ui`, type "build me a landing page for a coffee shop". Answer the questions, approve the plan.
2. After the build check passes, the agent asks to start the preview (manual mode). Allow it. The window switches to the Preview tab and the page shows.
3. Ask "make the header dark blue". After the edit, Reload (or watch Vite reload) and see it change.
4. Press Stop: the dot goes grey, the frame empties, and `netstat` no longer lists the port.
5. Repeat step 1 in the terminal: the `· preview ready: http://127.0.0.1:…` line appears, `/preview` shows the log, `/preview stop` stops it, and Ctrl-C on a running preview leaves no `node` process behind.
6. Sandbox tuning (the spec's second open item): if the Vite page loads blank in the frame, note the console message and loosen or tighten the `sandbox` attribute in `index.html`, with a one-line test update in `page.test.js`.

Write what happened, honestly, into the memory file: what was seen working and what was not.

- [ ] **Step 6: Commit docs**

```
git add docs README.md
git commit -m "docs: the preview in Spectra Code, what it shows and what it cannot see"
```

---

## Self-review

**Spec coverage:** manager detection, port, readiness, 200-line log, one preview per session, tree kill, exit hooks (Tasks 2 to 4); the three tools and their permissions including the always-run set (Task 5); only the standalone driver gets them (Tasks 5 and 6, with a loop test for the no-manager case); `preview` events, `/api/state` field, Preview tab with dot, URL, Reload, Open, Stop, Logs, sandboxed iframe, switch-on-ready, failure view, text-only logs (Tasks 7 and 8); terminal line, `/preview`, `/preview stop` (Task 9); interview-guide sentence and "verified" wording (Task 6); failure table (Tasks 3 and 4; dependencies refinement noted); tests list including the real process and the manual live test (Tasks 4 and 10); out-of-scope items are not planned. The spec's two open items are settled: Vite and Next only, plus the environment fallback; the sandbox attribute is tuned during the live test.

**Placeholders:** none. Two steps say to check a fact in the repo first (the shape `boot()` returns in the web tests, and the CSS variable names); each says what to do in either case.

**Type consistency:** `createPreviewManager` returns `start/status/stop/snapshot/logTail` everywhere it is used (Tasks 5 to 9). The snapshot shape `{ state, url, kind, reason }` matches the `preview` event's `{ resultCode: state, args: { url, kind, reason } }`. `start()` failure results carry `code`, `message`, `ready: false`, `log` (array of lines) consistently with the tests.
