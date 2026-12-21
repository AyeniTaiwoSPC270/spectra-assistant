import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { DEFAULT_APPS, allowedApp } from "./windows.js";
import { parseHotkey } from "./hotkeys.js";

/**
 * The Windows half of the helper, done by calling Windows directly (no PowerShell started per step): the front
 * window's title, the time since the last real input, a screenshot, and mouse and keyboard input through SendInput.
 * A step costs milliseconds instead of 1 to 14 seconds, and there is no child process to hang.
 *
 * The approach (koffi calls into user32, SendInput packets with absolute virtual-desktop mouse positions, Unicode
 * key packets for typing, GetLastInputInfo tick counts to notice the owner) is adapted from Open Skydive's
 * desktop/windows.mjs (https://github.com/Valen-Team/open-skydive, Apache License 2.0), rewritten for this helper.
 * It has the same shape as createWindowsExec in windows.js, which stays as the fallback.
 */

const MAX_PICTURE_WIDTH = 1280;
const INPUT_SIZE = 40; // Win64 INPUT
const MOUSE_MOVE = 1;
const LEFT_DOWN = 2;
const LEFT_UP = 4;
const RIGHT_DOWN = 8;
const RIGHT_UP = 16;
const DOUBLE_CLICK_GAP_MS = 60;
const DRAG_STEPS = 12;
const WHEEL = 0x800;
const VIRTUAL_DESK = 0x4000;
const ABSOLUTE = 0x8000;
const MOVE_VIRTUAL = MOUSE_MOVE | ABSOLUTE | VIRTUAL_DESK;
const KEY_UP = 2;
const UNICODE = 4;
const EXTENDED_KEY = 1;
const SM_CXSCREEN = 0;
const SM_CYSCREEN = 1;
const SM_XVIRTUALSCREEN = 76;
const SM_YVIRTUALSCREEN = 77;
const SM_CXVIRTUALSCREEN = 78;
const SM_CYVIRTUALSCREEN = 79;
const CHUNK = 12; // characters per SendInput batch while typing
const CHUNK_PAUSE_MS = 18;

const VK = { ctrl: 0x11, shift: 0x10, alt: 0x12, enter: 0x0d, tab: 0x09, esc: 0x1b, escape: 0x1b, space: 0x20, backspace: 0x08, delete: 0x2e, f5: 0x74, f6: 0x75, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28 };

/** One keyboard INPUT: type 1 at byte 0, wVk at 8, wScan at 10, dwFlags at 12. */
export function keyboardPacket(code, flags = 0, scan = 0) {
  const packet = Buffer.alloc(INPUT_SIZE);
  packet.writeUInt32LE(1, 0);
  packet.writeUInt16LE(code, 8);
  packet.writeUInt16LE(scan, 10);
  packet.writeUInt32LE(flags, 12);
  return packet;
}

/** One mouse INPUT: type 0, dx at 8, dy at 12, mouseData at 16, dwFlags at 20. */
export function mousePacket(flags, delta = 0, dx = 0, dy = 0) {
  const packet = Buffer.alloc(INPUT_SIZE);
  packet.writeInt32LE(dx, 8);
  packet.writeInt32LE(dy, 12);
  packet.writeInt32LE(delta, 16);
  packet.writeUInt32LE(flags, 20);
  return packet;
}

const clamp65535 = (value) => Math.max(0, Math.min(65535, Math.round(value)));

/** A screen pixel as the 0-65535 absolute position SendInput wants, over the whole virtual desktop. */
export function virtualMousePoint(x, y, bounds) {
  if (!bounds || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const { left, top, width, height } = bounds;
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return {
    dx: width <= 1 ? 0 : clamp65535(((x - left) * 65535) / (width - 1)),
    dy: height <= 1 ? 0 : clamp65535(((y - top) * 65535) / (height - 1)),
  };
}

/** Virtual-key codes for a named key or chord from the allowed list ("enter", "ctrl+c"); null when it is not on it. */
export function keyCodes(name) {
  return parseHotkey(name);
}

const SAMPLE_COLUMNS = 96;
const SAMPLE_ROWS = 54;

/** A coarse grey grid of the screen, small enough to compare two pictures in microseconds. */
export function sampleGrid(bgra, width, height) {
  const grid = new Uint8Array(SAMPLE_COLUMNS * SAMPLE_ROWS);
  for (let row = 0; row < SAMPLE_ROWS; row += 1) {
    const y = Math.min(height - 1, Math.floor(((row + 0.5) * height) / SAMPLE_ROWS));
    for (let column = 0; column < SAMPLE_COLUMNS; column += 1) {
      const x = Math.min(width - 1, Math.floor(((column + 0.5) * width) / SAMPLE_COLUMNS));
      const at = (y * width + x) * 4;
      grid[row * SAMPLE_COLUMNS + column] = (bgra[at] + bgra[at + 1] + bgra[at + 2]) / 3;
    }
  }
  return grid;
}

/** The share of grid cells (0 to 100) that differ visibly between two samples. A clock or a progress bar is well under 1. */
export function changedPercent(before, after) {
  let changed = 0;
  for (let i = 0; i < after.length; i += 1) if (Math.abs(after[i] - before[i]) > 24) changed += 1;
  return Math.round((1000 * changed) / after.length) / 10;
}

/** Windows hands back BGRA rows; the encoder wants RGB. */
export function bgraToRgb(bgra, width, height) {
  const rgb = Buffer.alloc(width * height * 3);
  for (let from = 0, to = 0; to < rgb.length; from += 4, to += 3) {
    rgb[to] = bgra[from + 2];
    rgb[to + 1] = bgra[from + 1];
    rgb[to + 2] = bgra[from];
  }
  return rgb;
}

/** The low-level calls, bound once. Tests replace this whole object. */
export function loadWin32Api(koffi = createRequire(import.meta.url)("koffi")) {
  if (process.platform !== "win32") throw new Error("The native layer only runs on Windows");
  const user32 = koffi.load("user32.dll");
  const gdi32 = koffi.load("gdi32.dll");
  const kernel32 = koffi.load("kernel32.dll");
  // Pixel positions must be real pixels, not scaled ones, for the screenshot and for the clicks to agree.
  user32.func("int SetProcessDPIAware()")();
  const foreground = user32.func("uintptr_t GetForegroundWindow()");
  const windowText = user32.func("int GetWindowTextW(uintptr_t, void *, int)");
  const metric = user32.func("int GetSystemMetrics(int)");
  const sendInput = user32.func("uint32_t SendInput(uint32_t, const void *, int)");
  const lastInput = user32.func("int GetLastInputInfo(void *)");
  const tick = kernel32.func("uint32_t GetTickCount()");
  const getDc = user32.func("void * GetDC(void *)");
  const releaseDc = user32.func("int ReleaseDC(void *, void *)");
  const createDc = gdi32.func("void * CreateCompatibleDC(void *)");
  const createBitmap = gdi32.func("void * CreateCompatibleBitmap(void *, int, int)");
  const selectObject = gdi32.func("void * SelectObject(void *, void *)");
  const bitBlt = gdi32.func("int BitBlt(void *, int, int, int, int, void *, int, int, uint32_t)");
  const getBits = gdi32.func("int GetDIBits(void *, void *, uint32_t, uint32_t, void *, void *, uint32_t)");
  const deleteObject = gdi32.func("int DeleteObject(void *)");
  const deleteDc = gdi32.func("int DeleteDC(void *)");
  const topWindow = user32.func("uintptr_t GetTopWindow(uintptr_t)");
  const nextWindow = user32.func("uintptr_t GetWindow(uintptr_t, uint32_t)");
  const isVisible = user32.func("int IsWindowVisible(uintptr_t)");
  const titleLength = user32.func("int GetWindowTextLengthW(uintptr_t)");
  const longValue = user32.func("int32_t GetWindowLongW(uintptr_t, int)");
  const isIconic = user32.func("int IsIconic(uintptr_t)");
  const showWindow = user32.func("int ShowWindow(uintptr_t, int)");
  const setForeground = user32.func("int SetForegroundWindow(uintptr_t)");
  const setWindowPos = user32.func("int SetWindowPos(uintptr_t, intptr_t, int, int, int, int, uint32_t)");
  const cloakedAttribute = koffi.load("dwmapi.dll").func("int32_t DwmGetWindowAttribute(uintptr_t, uint32_t, void *, uint32_t)");
  const cloakedBuffer = Buffer.alloc(4);
  const info = Buffer.alloc(8);
  info.writeUInt32LE(8, 0);
  const titleOf = (hwnd) => {
    const buffer = Buffer.alloc(1024);
    const length = windowText(hwnd, buffer, 512);
    return buffer.toString("utf16le", 0, Math.max(0, length) * 2);
  };
  return {
    foreground: () => foreground(),
    title: titleOf,
    /** The windows a person would see on screen, front first: visible, titled, not a tool window, not hidden by Windows. */
    windows() {
      const found = [];
      let hwnd = topWindow(0);
      for (let guard = 0; hwnd && guard < 800; guard += 1, hwnd = nextWindow(hwnd, 2)) {
        if (!isVisible(hwnd) || titleLength(hwnd) <= 0 || longValue(hwnd, -20) & 0x80) continue;
        cloakedBuffer.writeUInt32LE(0, 0);
        if (cloakedAttribute(hwnd, 14, cloakedBuffer, 4) === 0 && cloakedBuffer.readUInt32LE(0) !== 0) continue;
        found.push({ hwnd, title: titleOf(hwnd) });
      }
      return found;
    },
    /** Brings a window to the front (restoring it if minimised); true when Windows now has it in front. */
    activate(hwnd) {
      if (isIconic(hwnd)) showWindow(hwnd, 9);
      setForeground(hwnd);
      if (foreground() !== hwnd) {
        // Windows may refuse the front to a background program. Pinning the window on top for a moment and then
        // releasing it raises it above the others (no focus needed) and, usually, makes it the active window.
        const noSizeNoMoveShow = 0x0001 | 0x0002 | 0x0040;
        setWindowPos(hwnd, -1, 0, 0, 0, 0, noSizeNoMoveShow);
        setWindowPos(hwnd, -2, 0, 0, 0, 0, noSizeNoMoveShow);
      }
      return foreground() === hwnd;
    },
    tick: () => tick(),
    lastInputTick() {
      if (!lastInput(info)) throw new Error("cannot read the last input time");
      return info.readUInt32LE(4);
    },
    virtualScreen: () => ({ left: metric(SM_XVIRTUALSCREEN), top: metric(SM_YVIRTUALSCREEN), width: metric(SM_CXVIRTUALSCREEN), height: metric(SM_CYVIRTUALSCREEN) }),
    send: (packets) => sendInput(packets.length, Buffer.concat(packets), INPUT_SIZE),
    /** The primary screen as BGRA pixels, top row first. */
    capture() {
      const width = metric(SM_CXSCREEN);
      const height = metric(SM_CYSCREEN);
      if (!(width > 0 && height > 0)) throw new Error("no screen size");
      const screenDc = getDc(null);
      const memoryDc = createDc(screenDc);
      const bitmap = createBitmap(screenDc, width, height);
      const previous = selectObject(memoryDc, bitmap);
      try {
        // SRCCOPY | CAPTUREBLT: also captures layered (translucent) windows.
        if (!bitBlt(memoryDc, 0, 0, width, height, screenDc, 0, 0, 0x40cc0020)) throw new Error("screen copy failed");
        const header = Buffer.alloc(40);
        header.writeUInt32LE(40, 0);
        header.writeInt32LE(width, 4);
        header.writeInt32LE(-height, 8); // negative height: rows top to bottom
        header.writeUInt16LE(1, 12);
        header.writeUInt16LE(32, 14);
        const bgra = Buffer.alloc(width * height * 4);
        if (!getBits(memoryDc, bitmap, 0, height, bgra, header, 0)) throw new Error("reading the screen failed");
        return { width, height, bgra };
      } finally {
        selectObject(memoryDc, previous);
        deleteObject(bitmap);
        deleteDc(memoryDc);
        releaseDc(null, screenDc);
      }
    },
  };
}

async function sharpJpeg(rgb, width, height, outWidth, outHeight) {
  const { default: sharp } = await import("sharp");
  return sharp(rgb, { raw: { width, height, channels: 3 } }).resize(outWidth, outHeight).jpeg({ quality: 60 }).toBuffer();
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * With several profiles, a freshly started Chrome shows its profile picker (a window titled just "Google Chrome") and
 * nothing typed or pressed reaches a page. Chrome records the profile folder used last in its "Local State" file; opening
 * Chrome straight into that profile skips the picker. Only that one value is read, and only a folder name of the exact
 * shape Chrome uses ("Default" or "Profile 5") is ever passed on.
 */
export function readLastChromeProfile() {
  try {
    const file = path.join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "User Data", "Local State");
    return JSON.parse(fs.readFileSync(file, "utf8"))?.profile?.last_used;
  } catch {
    return undefined;
  }
}

const SAFE_PROFILE = /^(Default|Profile \d{1,3})$/;

// Where a program's window can be found by title when opening it did not make a new window (a browser that opens a tab).
const APP_TITLE = { chrome: /Google Chrome/i, msedge: /Edge/i, firefox: /Firefox/i, notepad: /Notepad/i, calc: /Calculator/i, explorer: /File Explorer/i, winword: /Word/i, excel: /Excel/i, powerpnt: /PowerPoint/i, code: /Visual Studio Code/i, spotify: /Spotify/i };

/** Same interface as createWindowsExec (foreground, screenshot, idleMs, open_app, type, key, click, scroll, killAll). */
export function createNativeExec({ api = loadWin32Api(), apps = DEFAULT_APPS, encodeJpeg = sharpJpeg, spawnImpl = spawn, sleep = pause, lastChromeProfile = readLastChromeProfile } = {}) {
  let lastSample = null;
  const send = (packets) => {
    if (api.send(packets) !== packets.length) throw new Error("Windows did not accept the input");
  };
  /**
   * Windows will not let a program that has not just been touched take the front, so a program the helper starts
   * opens behind whatever is on screen and she would look at the wrong window. A tap of Alt counts as input from
   * this process, which lets the new window be brought forward. The new window is the one that was not there before;
   * when none appears (a browser opening a tab) the program's existing window is used.
   */
  async function bringNewWindowForward(name, before) {
    if (typeof api.windows !== "function" || typeof api.activate !== "function") return;
    let target = null;
    for (let tries = 0; tries < 16 && !target; tries += 1) {
      await sleep(250);
      const now = api.windows();
      target = now.find((window) => !before.has(window.hwnd)) ?? (tries >= 6 ? now.find((window) => APP_TITLE[name]?.test(window.title)) : null) ?? null;
    }
    if (!target) return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      send([keyboardPacket(VK.alt, 0), keyboardPacket(VK.alt, KEY_UP)]);
      if (api.activate(target.hwnd)) return;
      await sleep(150);
    }
  }
  return {
    async foreground() {
      const hwnd = api.foreground();
      return hwnd ? api.title(hwnd) : "";
    },
    // Both numbers are Windows tick counts, so the difference needs no clock of ours (and wraps correctly).
    async idleMs() {
      return (api.tick() - api.lastInputTick()) >>> 0;
    },
    async screenshot() {
      const { width, height, bgra } = api.capture();
      const outWidth = Math.min(MAX_PICTURE_WIDTH, width);
      const outHeight = Math.max(1, Math.round((height * outWidth) / width));
      const sample = sampleGrid(bgra, width, height);
      // How much of the screen differs from the previous picture (null the first time), so she can tell a click that did nothing.
      const changed = lastSample && lastSample.length === sample.length ? changedPercent(lastSample, sample) : null;
      lastSample = sample;
      const jpeg = await encodeJpeg(bgraToRgb(bgra, width, height), width, height, outWidth, outHeight);
      return { jpeg: Buffer.from(jpeg).toString("base64"), width: outWidth, height: outHeight, screen: { width, height }, changed };
    },
    async open_app(step) {
      const name = allowedApp(step.app, apps);
      if (!name) throw Object.assign(new Error("not on the list"), { code: "APP_NOT_ALLOWED" });
      // Only a plain program name from the owner's list ever reaches the command line.
      if (!/^[a-z0-9]+$/.test(name)) throw new Error("not a plain program name");
      const before = new Set((api.windows?.() ?? []).map((window) => window.hwnd));
      const profile = name === "chrome" ? lastChromeProfile() : undefined;
      const profileArgument = SAFE_PROFILE.test(String(profile)) ? [`--profile-directory="${profile}"`] : [];
      const child = spawnImpl("cmd.exe", ["/d", "/c", "start", '""', name, ...profileArgument], { windowsHide: true, stdio: "ignore", windowsVerbatimArguments: true });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(), 5000);
        timer.unref?.();
        child.once("error", (error) => (clearTimeout(timer), reject(error)));
        child.once("exit", (code) => (clearTimeout(timer), code === 0 ? resolve() : reject(new Error("start failed"))));
      });
      await bringNewWindowForward(name, before);
    },
    async click(step) {
      const point = virtualMousePoint(Number(step.x), Number(step.y), api.virtualScreen());
      if (!point) throw new Error("no position");
      send([mousePacket(MOVE_VIRTUAL, 0, point.dx, point.dy)]);
      await sleep(40);
      send([mousePacket(LEFT_DOWN)]);
      await sleep(30);
      send([mousePacket(LEFT_UP)]);
    },
    async double_click(step) {
      const point = virtualMousePoint(Number(step.x), Number(step.y), api.virtualScreen());
      if (!point) throw new Error("no position");
      send([mousePacket(MOVE_VIRTUAL, 0, point.dx, point.dy)]);
      await sleep(40);
      for (let tap = 0; tap < 2; tap += 1) {
        send([mousePacket(LEFT_DOWN)]);
        await sleep(25);
        send([mousePacket(LEFT_UP)]);
        if (tap === 0) await sleep(DOUBLE_CLICK_GAP_MS);
      }
    },
    async right_click(step) {
      const point = virtualMousePoint(Number(step.x), Number(step.y), api.virtualScreen());
      if (!point) throw new Error("no position");
      send([mousePacket(MOVE_VIRTUAL, 0, point.dx, point.dy)]);
      await sleep(40);
      send([mousePacket(RIGHT_DOWN)]);
      await sleep(30);
      send([mousePacket(RIGHT_UP)]);
    },
    // Press at one place, move to the other in small steps (programs ignore a jump), release.
    async drag(step) {
      const from = virtualMousePoint(Number(step.x), Number(step.y), api.virtualScreen());
      const to = virtualMousePoint(Number(step.x2), Number(step.y2), api.virtualScreen());
      if (!from || !to) throw new Error("no position");
      send([mousePacket(MOVE_VIRTUAL, 0, from.dx, from.dy)]);
      await sleep(60);
      send([mousePacket(LEFT_DOWN)]);
      await sleep(80);
      for (let part = 1; part <= DRAG_STEPS; part += 1) {
        const dx = Math.round(from.dx + ((to.dx - from.dx) * part) / DRAG_STEPS);
        const dy = Math.round(from.dy + ((to.dy - from.dy) * part) / DRAG_STEPS);
        send([mousePacket(MOVE_VIRTUAL, 0, dx, dy)]);
        await sleep(20);
      }
      await sleep(80);
      send([mousePacket(LEFT_UP)]);
    },
    async scroll(step) {
      const detents = String(step.text || "").toLowerCase() === "up" ? 3 : -3;
      send([mousePacket(WHEEL, 120 * detents)]);
    },
    async key(step) {
      const codes = keyCodes(step.text);
      if (!codes) throw new Error("key not allowed");
      const event = (code, flags) => keyboardPacket(code, flags | (code >= 0x21 && code <= 0x2e ? EXTENDED_KEY : 0));
      send([...codes.map((code) => event(code, 0)), ...[...codes].reverse().map((code) => event(code, KEY_UP))]);
    },
    async type(step) {
      const characters = Array.from(String(step.text ?? ""));
      for (let from = 0; from < characters.length; from += CHUNK) {
        const packets = [];
        for (const character of characters.slice(from, from + CHUNK)) {
          if (character === "\r") continue;
          if (character === "\n" || character === "\t") {
            const code = character === "\n" ? VK.enter : VK.tab;
            packets.push(keyboardPacket(code, 0), keyboardPacket(code, KEY_UP));
            continue;
          }
          // UTF-16 units as Unicode key packets: any character, any keyboard layout.
          for (let unit = 0; unit < character.length; unit += 1) {
            const code = character.charCodeAt(unit);
            packets.push(keyboardPacket(0, UNICODE, code), keyboardPacket(0, UNICODE | KEY_UP, code));
          }
        }
        if (packets.length) send(packets);
        if (from + CHUNK < characters.length) await sleep(CHUNK_PAUSE_MS);
      }
    },
    // No child process is ever left running, so there is nothing to kill.
    killAll() {},
  };
}
