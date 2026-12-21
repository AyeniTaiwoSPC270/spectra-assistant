import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { bgraToRgb, createNativeExec, keyCodes, keyboardPacket, mousePacket, virtualMousePoint } from "../pc-helper/native-windows.js";

function fakeApi(overrides = {}) {
  const sent = [];
  const api = {
    sent,
    hwnd: 77,
    titles: { 77: "Untitled - Notepad" },
    ticks: { now: 1000, lastInput: 400 },
    screen: { width: 2560, height: 1440 },
    foreground() {
      return api.hwnd;
    },
    title: (hwnd) => api.titles[hwnd] ?? "",
    tick: () => api.ticks.now,
    lastInputTick: () => api.ticks.lastInput,
    virtualScreen: () => ({ left: 0, top: 0, width: api.screen.width, height: api.screen.height }),
    send(packets) {
      sent.push(packets);
      return api.accept ?? packets.length;
    },
    capture: () => ({ width: api.screen.width, height: api.screen.height, bgra: Buffer.alloc(api.screen.width * api.screen.height * 4) }),
    ...overrides,
  };
  return api;
}
const noSleep = async () => {};

test("INPUT packets have the layout Windows reads: type, then the union at byte 8", () => {
  const key = keyboardPacket(0x41, 2, 7);
  assert.equal(key.length, 40);
  assert.deepEqual([key.readUInt32LE(0), key.readUInt16LE(8), key.readUInt16LE(10), key.readUInt32LE(12)], [1, 0x41, 7, 2]);
  const mouse = mousePacket(0x8001, -120, 100, 200);
  assert.deepEqual([mouse.readUInt32LE(0), mouse.readInt32LE(8), mouse.readInt32LE(12), mouse.readInt32LE(16), mouse.readUInt32LE(20)], [0, 100, 200, -120, 0x8001]);
});

test("a screen pixel maps onto the 0-65535 virtual desktop, corners and middle, with a desktop that starts left of the primary", () => {
  const screen = { left: 0, top: 0, width: 1366, height: 768 };
  assert.deepEqual(virtualMousePoint(0, 0, screen), { dx: 0, dy: 0 });
  assert.deepEqual(virtualMousePoint(1365, 767, screen), { dx: 65535, dy: 65535 });
  assert.deepEqual(virtualMousePoint(682.5, 383.5, screen), { dx: 32768, dy: 32768 });
  // A second monitor to the left makes the virtual desktop start at a negative x; the primary's 0 is then not the edge.
  const wide = { left: -1920, top: 0, width: 3286, height: 1080 };
  assert.equal(virtualMousePoint(-1920, 0, wide).dx, 0);
  assert.ok(Math.abs(virtualMousePoint(0, 0, wide).dx - (1920 * 65535) / 3285) <= 1);
  assert.equal(virtualMousePoint(NaN, 1, screen), null);
  assert.equal(virtualMousePoint(1, 1, { left: 0, top: 0, width: 0, height: 5 }), null);
});

test("only keys from the allowed list become key codes, chords in order", () => {
  assert.deepEqual(keyCodes("enter"), [0x0d]);
  assert.deepEqual(keyCodes("Ctrl+C"), [0x11, 0x43]);
  assert.deepEqual(keyCodes("alt+tab"), [0x12, 0x09]);
  for (const bad of ["win+r", "powershell", "ctrl+alt+delete", "", "ctrl", "ctrl+shift"]) assert.equal(keyCodes(bad), null, bad);
});

test("BGRA pixels become RGB", () => {
  assert.deepEqual([...bgraToRgb(Buffer.from([1, 2, 3, 255, 10, 20, 30, 255]), 2, 1)], [3, 2, 1, 30, 20, 10]);
});

test("the front window's title, and an empty one when nothing has focus", async () => {
  const api = fakeApi();
  const exec = createNativeExec({ api });
  assert.equal(await exec.foreground(), "Untitled - Notepad");
  api.hwnd = 0;
  assert.equal(await exec.foreground(), "");
});

test("idle time is the difference of two Windows tick counts, and survives the counter wrapping", async () => {
  const api = fakeApi();
  const exec = createNativeExec({ api });
  assert.equal(await exec.idleMs(), 600);
  api.ticks = { now: 5, lastInput: 4294967290 };
  assert.equal(await exec.idleMs(), 11);
});

test("a screenshot is cut to 1280 wide, keeps the screen's real size, and comes back as base64 JPEG", async () => {
  const seen = [];
  const exec = createNativeExec({ api: fakeApi(), encodeJpeg: async (rgb, w, h, ow, oh) => (seen.push([rgb.length, w, h, ow, oh]), Buffer.from("JPEGDATA")) });
  const shot = await exec.screenshot();
  assert.deepEqual(seen, [[2560 * 1440 * 3, 2560, 1440, 1280, 720]]);
  assert.deepEqual([shot.width, shot.height, shot.screen], [1280, 720, { width: 2560, height: 1440 }]);
  assert.equal(Buffer.from(shot.jpeg, "base64").toString(), "JPEGDATA");
  const small = createNativeExec({ api: fakeApi({ screen: { width: 1000, height: 500 } }), encodeJpeg: async (...args) => (seen.push(args.slice(1)), Buffer.from("x")) });
  assert.deepEqual([(await small.screenshot()).width, (await small.screenshot()).height], [1000, 500]);
});

test("a click is move, press, release at the mapped spot, in that order", async () => {
  const api = fakeApi({ screen: { width: 1366, height: 768 } });
  const exec = createNativeExec({ api, sleep: noSleep });
  await exec.click({ x: 1365, y: 767 });
  assert.equal(api.sent.length, 3);
  const [move, down, up] = api.sent.map((packets) => packets[0]);
  assert.deepEqual([move.readUInt32LE(20), move.readInt32LE(8), move.readInt32LE(12)], [0x8001 | 0x4000, 65535, 65535]);
  assert.equal(down.readUInt32LE(20), 2);
  assert.equal(up.readUInt32LE(20), 4);
  await assert.rejects(() => exec.click({ x: undefined, y: 1 }), /no position/);
});

test("when Windows refuses the input, the step fails instead of pretending", async () => {
  const api = fakeApi({ accept: 0 });
  const exec = createNativeExec({ api, sleep: noSleep });
  await assert.rejects(() => exec.click({ x: 1, y: 1 }), /did not accept/);
  await assert.rejects(() => exec.key({ text: "enter" }), /did not accept/);
});

test("scrolling is three wheel notches up or down", async () => {
  const api = fakeApi();
  const exec = createNativeExec({ api });
  await exec.scroll({ text: "up" });
  await exec.scroll({ text: "down" });
  assert.deepEqual(api.sent.map(([packet]) => [packet.readUInt32LE(20), packet.readInt32LE(16)]), [[0x800, 360], [0x800, -360]]);
});

test("a chord presses in order and releases in reverse, and a key outside the list is refused", async () => {
  const api = fakeApi();
  const exec = createNativeExec({ api });
  await exec.key({ text: "ctrl+c" });
  const events = api.sent[0].map((packet) => [packet.readUInt16LE(8), packet.readUInt32LE(12) & 2 ? "up" : "down"]);
  assert.deepEqual(events, [[0x11, "down"], [0x43, "down"], [0x43, "up"], [0x11, "up"]]);
  await assert.rejects(() => exec.key({ text: "win+r" }), /not allowed/);
  assert.equal(api.sent.length, 1);
});

test("typing sends each character as a Unicode key pair, turns new lines into Enter, and goes in batches of 12", async () => {
  const api = fakeApi();
  const exec = createNativeExec({ api, sleep: noSleep });
  await exec.type({ text: "hi\r\né😀" });
  const flat = api.sent.flat().map((packet) => ({ code: packet.readUInt16LE(8), scan: packet.readUInt16LE(10), flags: packet.readUInt32LE(12) }));
  // h, i, Enter (virtual key), é, then the emoji as two UTF-16 units; each is a down and an up packet.
  assert.deepEqual(flat.filter((p) => p.flags & 4 && !(p.flags & 2)).map((p) => p.scan), ["h".charCodeAt(0), "i".charCodeAt(0), "é".charCodeAt(0), 0xd83d, 0xde00]);
  assert.deepEqual(flat.filter((p) => p.code === 0x0d).length, 2);
  const long = fakeApi();
  await createNativeExec({ api: long, sleep: noSleep }).type({ text: "a".repeat(30) });
  assert.deepEqual(long.sent.map((batch) => batch.length), [24, 24, 12]);
});

test("opening a program: only a listed plain name reaches the command line, and a friendly name maps to it", async () => {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    calls.push([command, args, options.windowsVerbatimArguments]);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("exit", 0));
    return child;
  };
  const exec = createNativeExec({ api: fakeApi(), spawnImpl, lastChromeProfile: () => undefined });
  await exec.open_app({ app: "Google Chrome" });
  assert.deepEqual(calls, [["cmd.exe", ["/d", "/c", "start", '""', "chrome"], true]]);
  for (const bad of ["powershell", "cmd", "chrome & calc", "C:\\Windows\\notepad.exe", "VLC"]) {
    await assert.rejects(() => exec.open_app({ app: bad }), (error) => error.code === "APP_NOT_ALLOWED", bad);
  }
  assert.equal(calls.length, 1, "nothing refused ever reached a command line");
  assert.equal(typeof exec.killAll, "function");
});

test("after opening a program, the window that appeared is brought to the front after a tap of Alt; a refusal is retried once", async () => {
  const calls = [];
  const lists = [[{ hwnd: 1, title: "Visual Studio Code" }], [{ hwnd: 1, title: "Visual Studio Code" }], [{ hwnd: 1, title: "Visual Studio Code" }, { hwnd: 9, title: "Calculator" }]];
  let listed = 0;
  let activated = 0;
  const api = fakeApi({
    windows: () => lists[Math.min(listed++, lists.length - 1)],
    activate: (hwnd) => (calls.push(["activate", hwnd]), ++activated >= 2),
  });
  const spawnImpl = () => Object.assign(new EventEmitter(), {});
  const child = new EventEmitter();
  const exec = createNativeExec({ api, sleep: noSleep, spawnImpl: () => (queueMicrotask(() => child.emit("exit", 0)), child) });
  await exec.open_app({ app: "calc" });
  assert.deepEqual(calls, [["activate", 9], ["activate", 9]]);
  // Each attempt first taps Alt (down, up) so Windows lets this program take the front.
  const alts = api.sent.filter(([first]) => first.readUInt16LE(8) === 0x12);
  assert.equal(alts.length, 2);
  assert.deepEqual(alts[0].map((packet) => packet.readUInt32LE(12) & 2), [0, 2]);
  assert.equal(typeof spawnImpl, "function");
});

test("when no new window appears (a browser opening a tab), the program's existing window is found by its title", async () => {
  const chrome = { hwnd: 5, title: "Inbox - Google Chrome" };
  const activated = [];
  const api = fakeApi({ windows: () => [{ hwnd: 1, title: "Notes" }, chrome], activate: (hwnd) => (activated.push(hwnd), true) });
  const child = new EventEmitter();
  const exec = createNativeExec({ api, sleep: noSleep, spawnImpl: () => (queueMicrotask(() => child.emit("exit", 0)), child) });
  await exec.open_app({ app: "Google Chrome" });
  assert.deepEqual(activated, [5]);
  // A program with no matching window leaves everything alone and does not fail the step.
  const quiet = fakeApi({ windows: () => [{ hwnd: 1, title: "Notes" }], activate: () => assert.fail("nothing to activate") });
  const child2 = new EventEmitter();
  await createNativeExec({ api: quiet, sleep: noSleep, spawnImpl: () => (queueMicrotask(() => child2.emit("exit", 0)), child2) }).open_app({ app: "chrome" });
});

import { changedPercent, sampleGrid } from "../pc-helper/native-windows.js";

test("two pictures of the same screen differ by nothing, a clock tick by almost nothing, a new window by a lot", () => {
  const width = 960;
  const height = 540;
  const picture = (paint) => {
    const bgra = Buffer.alloc(width * height * 4, 40);
    paint?.(bgra);
    return sampleGrid(bgra, width, height);
  };
  const fill = (bgra, x0, y0, x1, y1, value) => {
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) bgra.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3);
  };
  const plain = picture();
  assert.equal(changedPercent(plain, picture()), 0);
  assert.ok(changedPercent(plain, picture((b) => fill(b, 900, 520, 960, 540, 255))) < 0.3, "a corner clock is not a change");
  assert.ok(changedPercent(plain, picture((b) => fill(b, 200, 100, 760, 440, 255))) > 20, "a big new window is");
});

test("a screenshot says how much of the screen changed since the last one, and null the first time", async () => {
  let paint = 0;
  const api = fakeApi({
    screen: { width: 960, height: 540 },
    capture: () => ({ width: 960, height: 540, bgra: Buffer.alloc(960 * 540 * 4, paint) }),
  });
  const exec = createNativeExec({ api, encodeJpeg: async () => Buffer.from("x") });
  assert.equal((await exec.screenshot()).changed, null);
  assert.equal((await exec.screenshot()).changed, 0);
  paint = 200;
  assert.equal((await exec.screenshot()).changed, 100);
});

// The fourteenth live run: with five Chrome profiles, every fresh launch showed the profile picker (a window titled just
// "Google Chrome"), so the plan's keys and text never reached a page. Chrome now opens straight into the last-used profile.
test("Chrome is started in the profile used last, so the profile picker never appears", async () => {
  const calls = [];
  const spawnImpl = (command, args) => {
    calls.push(args);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("exit", 0));
    return child;
  };
  const exec = createNativeExec({ api: fakeApi(), spawnImpl, lastChromeProfile: () => "Profile 5" });
  await exec.open_app({ app: "Google Chrome" });
  assert.deepEqual(calls[0], ["/d", "/c", "start", '""', "chrome", '--profile-directory="Profile 5"']);
  const plain = createNativeExec({ api: fakeApi(), spawnImpl, lastChromeProfile: () => "Default" });
  await plain.open_app({ app: "chrome" });
  assert.equal(calls[1].at(-1), '--profile-directory="Default"');
});

test("only Chrome's own folder names are ever passed on, and other programs never get the option", async () => {
  const calls = [];
  const spawnImpl = (command, args) => {
    calls.push(args);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("exit", 0));
    return child;
  };
  for (const odd of ['Profile 5" & calc', "Profile 5000", "..\\..\\x", "", undefined, null, 5, "profile 5", "Default ", 'Default"']) {
    const exec = createNativeExec({ api: fakeApi(), spawnImpl, lastChromeProfile: () => odd });
    await exec.open_app({ app: "chrome" });
    assert.deepEqual(calls.at(-1), ["/d", "/c", "start", '""', "chrome"], JSON.stringify(odd));
  }
  const notepad = createNativeExec({ api: fakeApi(), spawnImpl, lastChromeProfile: () => "Profile 5" });
  await notepad.open_app({ app: "notepad" });
  assert.deepEqual(calls.at(-1), ["/d", "/c", "start", '""', "notepad"]);
});

test("a Chrome with no readable Local State just starts normally", async () => {
  const { readLastChromeProfile } = await import("../pc-helper/native-windows.js");
  const saved = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = "C:\\this\\folder\\does\\not\\exist";
  try {
    assert.equal(readLastChromeProfile(), undefined);
  } finally {
    if (saved === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = saved;
  }
});
