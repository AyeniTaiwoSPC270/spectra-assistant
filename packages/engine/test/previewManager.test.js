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
    // The loop logs a result without ok:true as a failure, so a successful look must say ok.
    assert.equal(status.ok, true);
    assert.equal(status.running, true);
    assert.equal(status.httpStatus, 500);
    assert.equal(status.url, "http://127.0.0.1:5555");
  } finally { p.cleanup(); }
});
