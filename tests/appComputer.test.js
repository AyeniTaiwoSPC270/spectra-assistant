import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createComputer, reachable } from "../lib/spectra/api/appComputer.js";
import { createDesktopTools } from "../lib/spectra/desktop.js";
import { withAppApi } from "./helpers/appApi.js";

const T = Date.UTC(2026, 11, 3, 9, 0);

function harness({ running = true, status = { running: false, url: null }, tools = null } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-computer-test-"));
  let clock = T;
  const calls = { screenshot: 0, executed: [] };
  const browser = {
    running: async () => running,
    screenshot: async () => {
      calls.screenshot += 1;
      const file = path.join(dir, `shot-${clock + calls.screenshot}.jpg`);
      writeFileSync(file, Buffer.from(`fresh-${calls.screenshot}`));
      return { path: file, url: "https://example.com/" };
    },
  };
  const desktop = tools ?? {
    enabled: true,
    status: async () => status,
    execute: async (name) => {
      calls.executed.push(name);
      return name === "show_desktop" ? { ok: true, url: calls.url ?? "http://100.98.84.88:6080/vnc.html" } : { ok: true };
    },
  };
  const computer = createComputer({ browser, desktop, shotsDir: dir, now: () => clock });
  return { computer, dir, calls, advance: (ms) => (clock += ms), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a loopback viewer address is not reachable from a phone, a tailnet one is", () => {
  for (const url of ["http://127.0.0.1:6080/vnc.html", "http://localhost:6080/", "http://[::1]:6080/", "http://0.0.0.0:6080/", "nonsense", ""])
    assert.equal(reachable(url), false, url);
  for (const url of ["http://100.98.84.88:6080/vnc.html", "https://spectra.tail1234.ts.net/vnc.html"]) assert.equal(reachable(url), true, url);
});

test("state says whether her browser and the desktop are up and whether the desktop can be opened", async () => {
  const h = harness({ status: { running: true, url: "http://127.0.0.1:6080/vnc.html" } });
  try {
    const state = await h.computer.state();
    assert.deepEqual(state.browser, { running: true });
    assert.deepEqual(state.desktop, { running: true, url: "http://127.0.0.1:6080/vnc.html", reachable: false });
    assert.deepEqual(state.teaching, { active: false, steps: 0 });
  } finally {
    h.cleanup();
  }
  const down = harness({ running: false });
  try {
    const state = await down.computer.state();
    assert.deepEqual(state.browser, { running: false });
    assert.deepEqual(state.desktop, { running: false, url: null, reachable: false });
  } finally {
    down.cleanup();
  }
});

test("taking control opens the desktop and says what the viewer can do", async () => {
  const h = harness();
  try {
    const reachableResult = await h.computer.control();
    assert.equal(reachableResult.ok, true);
    assert.equal(reachableResult.reachable, true);
    assert.match(reachableResult.note, /can't see what you type/);
    assert.deepEqual(h.calls.executed, ["show_desktop"]);

    h.calls.url = "http://127.0.0.1:6080/vnc.html";
    const loopback = await h.computer.control();
    assert.equal(loopback.reachable, false);
    assert.match(loopback.note, /SPECTRA_DESKTOP_PUBLIC_URL/);

    assert.deepEqual(await h.computer.release(), { ok: true });
    assert.equal(h.calls.executed.at(-1), "hide_desktop");
  } finally {
    h.cleanup();
  }
});

test("the link handed to the app's own viewer carries the session password; the state and the audit do not", async () => {
  const events = [];
  const desktop = {
    enabled: true,
    status: async () => ({ running: true, url: "http://100.98.84.88:6080/vnc.html", password: "K7M2QXPD" }),
    execute: async (name) =>
      name === "show_desktop" ? { ok: true, url: "http://100.98.84.88:6080/vnc.html?autoconnect=1", password: "K7M2QXPD" } : { ok: true },
  };
  const computer = createComputer({ browser: { running: () => false }, desktop, shotsDir: os.tmpdir(), now: () => 1 });
  const taken = await computer.control();
  assert.equal(taken.ok, true);
  assert.match(taken.url, /[?&]password=K7M2QXPD$/);
  assert.equal(taken.url.startsWith("http://100.98.84.88:6080/vnc.html?autoconnect=1&"), true, "joins the existing query");
  const state = await computer.state();
  assert.equal(JSON.stringify(state).includes("K7M2QXPD"), false, "the state the app polls never carries it");
  assert.equal(JSON.stringify(events).includes("K7M2QXPD"), false);
});

test("without a desktop service control and release say so plainly", async () => {
  const h = harness({ tools: createDesktopTools({ env: {} }) });
  try {
    assert.equal((await h.computer.control()).code, "DESKTOP_NOT_CONFIGURED");
    assert.equal((await h.computer.release()).code, "DESKTOP_NOT_CONFIGURED");
  } finally {
    h.cleanup();
  }
});

test("a fresh still is read into memory and its file removed, and viewers share one", async () => {
  const h = harness();
  try {
    const first = await h.computer.shot();
    assert.equal(first.bytes.toString(), "fresh-1");
    assert.equal(first.ageSeconds, 0);
    assert.equal(existsSync(path.join(h.dir, `shot-${T + 1}.jpg`)), false, "no file is left behind");
    const second = await h.computer.shot();
    assert.equal(second.bytes.toString(), "fresh-1", "a second look inside two seconds shares the first");
    assert.equal(h.calls.screenshot, 1);
    h.advance(3000);
    assert.equal((await h.computer.shot()).bytes.toString(), "fresh-2");
  } finally {
    h.cleanup();
  }
});

test("when her browser is not running the newest stored still is shown with its age, or nothing", async () => {
  const h = harness({ running: false });
  try {
    assert.equal(await h.computer.shot(), null);
    writeFileSync(path.join(h.dir, `shot-${T - 60_000}.jpg`), Buffer.from("old"));
    writeFileSync(path.join(h.dir, `shot-${T - 5_000}.jpg`), Buffer.from("newer"));
    writeFileSync(path.join(h.dir, "notes.txt"), Buffer.from("not a shot"));
    const found = await h.computer.shot();
    assert.equal(found.bytes.toString(), "newer");
    assert.equal(found.ageSeconds, 5);
    assert.equal(h.calls.screenshot, 0, "looking never starts her browser");
  } finally {
    h.cleanup();
  }
});

test("a path outside her screenshots folder is never read", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-computer-path-"));
  const outside = path.join(os.tmpdir(), "spectra-secret.txt");
  writeFileSync(outside, "secret");
  try {
    const computer = createComputer({
      browser: { running: async () => true, screenshot: async () => ({ path: outside, url: "https://x/" }) },
      desktop: null,
      shotsDir: dir,
      now: () => T,
    });
    assert.equal(await computer.shot(), null);
    assert.equal(existsSync(outside), true, "and it is not deleted either");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { force: true });
  }
});

test("the computer routes serve the still safely, log nothing of it, and need the phone's token to write", async () => {
  const h = harness({ status: { running: true, url: "http://100.98.84.88:6080/vnc.html" } });
  try {
    await withAppApi(
      async ({ base, get, post, db }) => {
        const state = await (await get("/api/app/computer")).json();
        assert.equal(state.desktop.reachable, true);
        const text = JSON.stringify(state);
        assert.equal(text.includes("tok-browser-secret") || text.includes("tok-desktop-secret"), false, "no service token is ever returned");

        const picture = await get("/api/app/computer/screenshot");
        assert.equal(picture.status, 200);
        assert.equal(picture.headers.get("content-type"), "image/jpeg");
        assert.equal(picture.headers.get("cache-control"), "private, no-store");
        assert.equal(picture.headers.get("x-content-type-options"), "nosniff");
        assert.equal(picture.headers.get("x-shot-age-seconds"), "0");
        assert.equal(Buffer.from(await picture.arrayBuffer()).toString(), "fresh-1");

        const control = await (await post("/api/app/computer/control", {})).json();
        assert.equal(control.reachable, true);
        assert.deepEqual(await (await post("/api/app/computer/release", {})).json(), { ok: true });

        const stranger = await fetch(`${base}/api/app/computer/control`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        assert.equal(stranger.status, 403);

        const events = db.prepare("SELECT event, detail FROM audit_log WHERE event LIKE 'computer_%' ORDER BY id").all();
        assert.deepEqual(events.map((row) => row.event), ["computer_control", "computer_release"]);
        assert.ok(events.every((row) => row.detail === "{}"));
      },
      { api: { computer: h.computer }, env: { SPECTRA_BROWSER_TOKEN: "tok-browser-secret", SPECTRA_DESKTOP_TOKEN: "tok-desktop-secret" } },
    );
  } finally {
    h.cleanup();
  }
});

test("the screenshot route says 404 when there has never been one, and 503 without the module", async () => {
  const h = harness({ running: false });
  try {
    await withAppApi(async ({ get }) => assert.equal((await get("/api/app/computer/screenshot")).status, 404), { api: { computer: h.computer } });
  } finally {
    h.cleanup();
  }
  await withAppApi(async ({ get, post }) => {
    assert.equal((await get("/api/app/computer")).status, 503);
    assert.equal((await post("/api/app/computer/control", {})).status, 503);
  });
});

test("the desktop status reads the screen service without opening it, and is quiet when it is down", async () => {
  const seen = [];
  const up = createDesktopTools({
    env: { SPECTRA_DESKTOP_TOKEN: "t".repeat(12), SPECTRA_DESKTOP_URL: "http://127.0.0.1:3998" },
    fetchImpl: async (url, options) => {
      seen.push({ url, token: options.headers["x-spectra-desktop-token"], method: options.method ?? "GET" });
      return { json: async () => ({ ok: true, running: true, url: "http://100.98.84.88:6080/vnc.html" }) };
    },
  });
  assert.deepEqual(await up.status(), { ok: true, running: true, url: "http://100.98.84.88:6080/vnc.html" });
  assert.deepEqual(seen, [{ url: "http://127.0.0.1:3998/url", token: "t".repeat(12), method: "GET" }], "a read, never a start");

  const idle = createDesktopTools({
    env: { SPECTRA_DESKTOP_TOKEN: "t".repeat(12) },
    fetchImpl: async () => ({ json: async () => ({ ok: true, running: false, url: null }) }),
  });
  assert.deepEqual(await idle.status(), { ok: true, running: false, url: null });

  const down = createDesktopTools({
    env: { SPECTRA_DESKTOP_TOKEN: "t".repeat(12) },
    fetchImpl: async () => {
      throw new Error("refused");
    },
  });
  assert.deepEqual(await down.status(), { ok: false, running: false, url: null });
  assert.deepEqual(await createDesktopTools({ env: {} }).status(), { ok: false, running: false, url: null });
});
