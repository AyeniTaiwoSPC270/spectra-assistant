import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createDesktopService } from "../lib/spectra/desktopService.js";
import { createDesktopTools } from "../lib/spectra/desktop.js";

function fakeSpawn() {
  const started = [];
  const spawnProcess = (command, args) => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.kill = () => {
      child.exitCode = 0;
      started.push(`killed:${command}`);
    };
    child.stderr = new EventEmitter();
    started.push(`${command} ${args.join(" ")}`);
    return child;
  };
  return { spawnProcess, started };
}

test("the screen starts Xvfb, the viewer and her browser, and stops them together", async () => {
  const { spawnProcess, started } = fakeSpawn();
  const asked = [];
  const service = createDesktopService({
    token: "t",
    spawnProcess,
    // The X socket exists the moment Xvfb is launched, as it does in reality after a moment.
    exists: () => true,
    browserToken: "bt",
    idleMs: 60_000,
  });
  const result = await service.start();
  assert.equal(result.ok, true);
  assert.match(result.url, /vnc\.html\?autoconnect=1/);
  assert.ok(started.some((line) => line.startsWith("Xvfb :99")));
  assert.ok(started.some((line) => line.startsWith("x11vnc")));
  assert.ok(started.some((line) => line.startsWith("websockify")));
  // x11vnc has no password, so the web viewer in front of it must not face the network.
  const viewer = started.find((line) => line.startsWith("websockify"));
  assert.match(viewer, /\s127\.0\.0\.1:6080\s/, viewer);
  assert.match(started.find((line) => line.startsWith("x11vnc")), /-localhost/);
  assert.equal(service.running(), true);
  await service.stop("test");
  assert.equal(service.running(), false);
  assert.ok(started.includes("killed:Xvfb"));
  assert.ok(asked.length === 0);
});

test("a screen that never comes up is reported, not pretended", async () => {
  const { spawnProcess } = fakeSpawn();
  const service = createDesktopService({ token: "t", spawnProcess, exists: () => false, idleMs: 60_000 });
  const result = await service.start();
  assert.equal(result.ok, false);
  assert.equal(result.code, "XVFB_FAILED");
});

test("auth is required for everything except health", async () => {
  const service = createDesktopService({ token: "secret", spawnProcess: fakeSpawn().spawnProcess, exists: () => true });
  const server = await service.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/url`)).status, 401);
    assert.equal((await fetch(`${base}/start`, { method: "POST" })).status, 401);
    const ok = await fetch(`${base}/url`, { headers: { "x-spectra-desktop-token": "secret" } });
    assert.equal(ok.status, 200);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("she can ask for a screen and give it back, and the answer carries the link", async () => {
  const calls = [];
  const tools = createDesktopTools({
    env: { SPECTRA_DESKTOP_TOKEN: "t" },
    fetchImpl: async (url, options) => {
      calls.push({ url, body: options.body });
      return new Response(JSON.stringify({ ok: true, url: "http://127.0.0.1:6080/vnc.html", display: ":99" }));
    },
  });
  const shown = await tools.execute("show_desktop", { reason: "his bank" });
  assert.equal(shown.ok, true);
  assert.match(shown.message, /http:\/\/127\.0\.0\.1:6080/);
  // A loopback link is useless on a phone, so the port-forward command comes with it.
  assert.match(shown.message, /-L 6080:127\.0\.0\.1:6080/);
  const hidden = await tools.execute("hide_desktop", {});
  assert.equal(hidden.ok, true);
  assert.equal(calls.length, 2);
});

test("an unreachable screen is a refusal, never a claim that it opened", async () => {
  const tools = createDesktopTools({
    env: { SPECTRA_DESKTOP_TOKEN: "t" },
    fetchImpl: async () => {
      throw new Error("connect ECONNREFUSED");
    },
  });
  const result = await tools.execute("show_desktop", {});
  assert.equal(result.ok, false);
  assert.equal(result.code, "DESKTOP_DOWN");
});

test("the viewer has a password: random per session, in a private file, never on the command line, gone when it stops", async () => {
  const { spawnProcess, started } = fakeSpawn();
  const files = new Map();
  const service = createDesktopService({
    token: "t",
    spawnProcess,
    exists: () => true,
    browserToken: "bt",
    idleMs: 60_000,
    writeSecret: (file, text) => files.set(file, text),
    removeSecret: (file) => files.delete(file),
  });
  const first = await service.start();
  assert.match(first.password, /^[A-HJ-NP-Z2-9]{8}$/, "eight unambiguous characters, the most a VNC password holds");
  const vnc = started.find((line) => line.startsWith("x11vnc"));
  assert.doesNotMatch(vnc, /-nopw/);
  assert.match(vnc, /-passwdfile \S+/);
  assert.ok(!vnc.includes(first.password), "the password is not in the process list");
  const [file] = [...files.keys()];
  assert.equal(files.get(file), `${first.password}\n`);

  const again = await service.start();
  assert.equal(again.password, first.password, "asking again while it is open gives the same password");
  await service.stop("test");
  assert.equal(files.size, 0, "the file is removed");
  const second = await service.start();
  assert.notEqual(second.password, first.password, "a new session gets a new password");
  await service.stop("test");
});

test("the password is given to the authenticated caller and to nobody else", async () => {
  const { spawnProcess } = fakeSpawn();
  const service = createDesktopService({ token: "secret", spawnProcess, exists: () => true, writeSecret: () => {}, removeSecret: () => {} });
  await service.start();
  const server = await service.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(JSON.stringify(health).includes("password"), false, "health is open and never carries it");
    assert.equal((await fetch(`${base}/url`)).status, 401);
    const url = await (await fetch(`${base}/url`, { headers: { "x-spectra-desktop-token": "secret" } })).json();
    assert.match(url.password, /^[A-HJ-NP-Z2-9]{8}$/);
  } finally {
    await service.close();
  }
});

test("she tells him the viewer password with the link, and says it opens only for him", async () => {
  const tools = createDesktopTools({
    env: { SPECTRA_DESKTOP_TOKEN: "t" },
    fetchImpl: async () => new Response(JSON.stringify({ ok: true, url: "http://127.0.0.1:6080/vnc.html", display: ":99", password: "K7M2QXPD" })),
  });
  const shown = await tools.execute("show_desktop", {});
  assert.equal(shown.password, "K7M2QXPD");
  assert.match(shown.message, /K7M2QXPD/);
  assert.match(shown.message, /password/i);
});
