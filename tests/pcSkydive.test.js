import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import sharp from "sharp";
import { parseHotkey, hotkeyRisk, isAllowedHotkey } from "../pc-helper/hotkeys.js";
import { matchPhrase, createOcr } from "../pc-helper/ocr.js";
import { createNativeExec } from "../pc-helper/native-windows.js";
import { createPcHelper } from "../pc-helper/helper.js";
import { createPcLinkClient } from "../pc-helper/link.js";
import { createPcLoop } from "../lib/spectra/pcAgent/loop.js";
import { createApprovals } from "../lib/spectra/pcAgent/approvals.js";
import { createAutoMode } from "../lib/spectra/pcAgent/auto.js";
import { judgeAction } from "../lib/spectra/pcAgent/policy.js";
import { createClickVerifier, markPoint } from "../lib/spectra/pcAgent/verify.js";
import { actionSchema, normalizeAction, parseAction, parsePlan, toScreen } from "../lib/spectra/pcAgent/vision.js";

// ---- hotkeys: any ordinary shortcut, never the ones that reach the system ----

test("ordinary shortcuts become key codes, in order", () => {
  assert.deepEqual(parseHotkey("win+up"), [0x5b, 0x26]);
  assert.deepEqual(parseHotkey("Win+D"), [0x5b, 0x44]);
  assert.deepEqual(parseHotkey("ctrl+shift+t"), [0x11, 0x10, 0x54]);
  assert.deepEqual(parseHotkey("alt+tab"), [0x12, 0x09]);
  assert.deepEqual(parseHotkey("f11"), [0x7a]);
  assert.deepEqual(parseHotkey("printscreen"), [0x2c]);
  assert.deepEqual(parseHotkey("win+printscreen"), [0x5b, 0x2c]);
  assert.deepEqual(parseHotkey("win+shift+s"), [0x5b, 0x10, 0x53]);
  assert.deepEqual(parseHotkey("ctrl+1"), [0x11, 0x31]);
  assert.ok(isAllowedHotkey("enter"));
});

test("shortcuts that reach the system, or are not shortcuts at all, are refused", () => {
  const refused = ["win+r", "win+x", "win+l", "win+s", "ctrl+alt+delete", "ctrl+alt+t", "ctrl+shift+esc", "ctrl+esc", "ctrl", "ctrl+shift", "", "ctrl++", "powershell", "f13", "ctrl+ctrl+a", "ctrl+shift+alt+win+a", "ctrl+a+b", "win"];
  for (const name of refused) assert.equal(parseHotkey(name), null, name);
  assert.equal(parseHotkey(undefined), null);
  assert.equal(parseHotkey("a".repeat(100)), null);
});

test("shortcuts that close or quit something are allowed but always ask", () => {
  for (const name of ["alt+f4", "ctrl+w", "Ctrl+Shift+W", "ctrl+q", "ctrl+f4"]) {
    assert.ok(parseHotkey(name), name);
    assert.equal(hotkeyRisk(name), "change_settings", name);
  }
  for (const name of ["ctrl+c", "win+up", "enter", "ctrl+l"]) assert.equal(hotkeyRisk(name), null, name);
  // Asking even in auto mode.
  assert.equal(judgeAction({ kind: "key", text: "alt+f4" }, { window: "Notepad", auto: true }).verdict, "ask");
  assert.equal(judgeAction({ kind: "key", text: "win+up" }, { window: "Notepad", auto: true }).verdict, "free");
  assert.equal(judgeAction({ kind: "key", text: "win+up" }, { window: "Notepad", auto: false }).verdict, "ask");
});

// ---- finding words on the screen ----

const word = (text, x0, y0, x1, y1) => ({ text, bbox: { x0, y0, x1, y1 } });

test("a phrase is found as consecutive words on one line, and placed at the centre of the whole phrase", () => {
  const words = [word("Welcome", 10, 10, 90, 30), word("back", 100, 10, 140, 30), word("Sign", 500, 300, 540, 320), word("in", 548, 300, 560, 320), word("Forgot", 10, 400, 60, 420)];
  assert.deepEqual(matchPhrase(words, "sign in"), [{ x: 530, y: 310, width: 60 }]);
  assert.deepEqual(matchPhrase(words, "SIGN IN", { scaleX: 2, scaleY: 2 }), [{ x: 1060, y: 620, width: 120 }]);
  assert.deepEqual(matchPhrase(words, "forgot"), [{ x: 35, y: 410, width: 50 }]);
  assert.deepEqual(matchPhrase(words, "welcome back").map((m) => m.x), [75]);
});

test("a phrase that is not there, or that wraps across lines, or an empty one, matches nothing", () => {
  const words = [word("Sign", 500, 300, 540, 320), word("up", 10, 400, 40, 420), word("in", 548, 600, 560, 620)];
  assert.deepEqual(matchPhrase(words, "banana"), []);
  assert.deepEqual(matchPhrase(words, "sign in"), [], "words on different lines are not one thing to click");
  assert.deepEqual(matchPhrase(words, ""), []);
  assert.deepEqual(matchPhrase(null, "sign"), []);
  // Punctuation and case do not matter; a word inside a longer one counts only for words of three letters or more.
  assert.equal(matchPhrase([word("Sign-in!", 1, 1, 50, 20)], "sign in").length, 0);
  assert.equal(matchPhrase([word("Settings…", 1, 1, 80, 20)], "settings").length, 1);
  assert.equal(matchPhrase([word("inbox", 1, 1, 80, 20)], "in").length, 0);
});

test("matches come back top to bottom, left to right, and at most five", () => {
  const words = Array.from({ length: 8 }, (_, index) => word("ok", 100 - index * 10, 10 + index * 40, 130 - index * 10, 30 + index * 40));
  const found = matchPhrase(words, "ok");
  assert.equal(found.length, 5);
  assert.deepEqual(found.map((m) => m.y), [...found.map((m) => m.y)].sort((a, b) => a - b));
});

test("the reader loads its engine on first use, scales matches to the real screen, and lets the engine go when idle", async () => {
  const events = [];
  let loaded = 0;
  const timers = [];
  const ocr = createOcr({
    loadTesseract: async () => (loaded += 1, { createWorker: async () => ({ recognize: async (buffer) => (events.push(`read ${buffer.toString()}`), { data: { words: [word("Save", 100, 50, 160, 90)] } }), terminate: async () => events.push("terminate") }) }),
    setTimer: (fn) => (timers.push(fn), { unref() {} }),
    clearTimer: () => {},
  });
  const shot = { jpeg: Buffer.from("PIC").toString("base64"), width: 1280, height: 720, screen: { width: 2560, height: 1440 } };
  assert.equal(loaded, 0, "nothing is loaded until it is asked");
  assert.deepEqual(await ocr.findText(shot, "save"), [{ x: 260, y: 140, width: 120 }]);
  await ocr.findText(shot, "save");
  assert.equal(loaded, 1, "one engine is kept");
  timers.at(-1)();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(events.includes("terminate"), "an idle engine is released");
});

test("the real engine reads a drawn button and finds it where it was drawn", { timeout: 120_000 }, async (t) => {
  let tesseract;
  try {
    tesseract = await import("../pc-helper/node_modules/tesseract.js/src/index.js");
  } catch {
    return t.skip("tesseract.js is not installed in pc-helper");
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="#fff"/><text x="500" y="300" font-size="40" font-family="Arial" fill="#000">Sign in</text></svg>';
  const jpeg = (await sharp(Buffer.from(svg)).jpeg().toBuffer()).toString("base64");
  const ocr = createOcr({ loadTesseract: async () => tesseract, cachePath: new URL("../pc-helper/.ocr-cache", import.meta.url).pathname.replace(/^\/(\w:)/, "$1") });
  try {
    const [match] = await ocr.findText({ jpeg, width: 800, height: 400, screen: { width: 800, height: 400 } }, "sign in");
    assert.ok(match, "found the words");
    assert.ok(Math.abs(match.x - 570) < 40 && Math.abs(match.y - 288) < 30, `centre ${match.x},${match.y}`);
  } finally {
    await ocr.close();
  }
});

// ---- the native mouse actions ----

function mouseApi() {
  const sent = [];
  return { sent, virtualScreen: () => ({ left: 0, top: 0, width: 1000, height: 1000 }), send: (packets) => (sent.push(packets), packets.length) };
}
const flagsOf = (api) => api.sent.flat().map((packet) => packet.readUInt32LE(20));
const pointOf = (packet) => [packet.readInt32LE(8), packet.readInt32LE(12)];

test("a double click is move, press, release, press, release, and a right click uses the right button", async () => {
  const api = mouseApi();
  const exec = createNativeExec({ api, sleep: async () => {} });
  await exec.double_click({ x: 500, y: 500 });
  assert.deepEqual(flagsOf(api), [0x8001 | 0x4000, 2, 4, 2, 4]);
  api.sent.length = 0;
  await exec.right_click({ x: 500, y: 500 });
  assert.deepEqual(flagsOf(api), [0x8001 | 0x4000, 8, 16]);
  await assert.rejects(() => exec.double_click({ x: undefined, y: 1 }), /no position/);
  await assert.rejects(() => exec.right_click({ x: 1, y: NaN }), /no position/);
});

test("a drag presses at the start, moves in small steps to the end, and lets go there", async () => {
  const api = mouseApi();
  const exec = createNativeExec({ api, sleep: async () => {} });
  await exec.drag({ x: 100, y: 100, x2: 900, y2: 500 });
  const flags = flagsOf(api);
  assert.equal(flags[0], 0x8001 | 0x4000, "starts by moving to the start");
  assert.equal(flags[1], 2, "then presses");
  assert.equal(flags.at(-1), 4, "ends by releasing");
  const moves = api.sent.flat().filter((packet) => packet.readUInt32LE(20) === (0x8001 | 0x4000));
  assert.ok(moves.length >= 10, "many small moves, not one jump");
  const last = pointOf(moves.at(-1));
  const first = pointOf(moves[0]);
  assert.ok(last[0] > first[0] && last[1] > first[1], "moved towards the end");
  await assert.rejects(() => exec.drag({ x: 1, y: 1, x2: undefined, y2: 5 }), /no position/);
});

// ---- the helper link answers "where are these words" ----

async function linkRig({ window = "Notepad", ocr }) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const exec = { foreground: async () => window, screenshot: async () => ({ jpeg: "AAAA", width: 10, height: 5, screen: { width: 20, height: 10 } }), idleMs: async () => 60_000 };
  const helper = createPcHelper({ token: "t".repeat(30), exec });
  const sockets = [];
  server.on("connection", (socket) => {
    sockets.push(socket);
    socket.on("message", (data) => JSON.parse(String(data)).type === "hello" && socket.send(JSON.stringify({ type: "welcome" })));
  });
  const client = createPcLinkClient({ url: `ws://127.0.0.1:${server.address().port}`, token: "t".repeat(30), helper, exec, ocr, minMs: 20, maxMs: 40 });
  client.start();
  while (!sockets.length) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 60));
  let n = 0;
  const ask = (body) =>
    new Promise((resolve) => {
      const id = String(++n);
      const onMessage = (data) => {
        const message = JSON.parse(String(data));
        if (message.id === id) (sockets[0].off("message", onMessage), resolve(message));
      };
      sockets[0].on("message", onMessage);
      sockets[0].send(JSON.stringify({ id, ...body }));
    });
  return { ask, finish: async () => (client.stop(), [...server.clients].forEach((c) => c.terminate()), new Promise((resolve) => server.close(resolve))) };
}

test("find_text returns the places and the screen size, never the words that were read", async () => {
  const seen = [];
  const r = await linkRig({ ocr: { findText: async (shot, phrase) => (seen.push(phrase), [{ x: 12, y: 7, width: 30 }]) } });
  try {
    await r.ask({ type: "session", action: "start" });
    const reply = await r.ask({ type: "find_text", text: "Sign in" });
    assert.deepEqual(reply.matches, [{ x: 12, y: 7, width: 30 }]);
    assert.deepEqual(reply.screen, { width: 20, height: 10 });
    assert.equal(reply.ok, true);
    assert.deepEqual(seen, ["Sign in"]);
    assert.equal(JSON.stringify(reply).includes("AAAA"), false, "the picture is not sent back");
    assert.equal((await r.ask({ type: "find_text", text: "   " })).ok, false);
  } finally {
    await r.finish();
  }
});

test("find_text reads nothing when the front window is blocked, or when no reader is available", async () => {
  const blocked = await linkRig({ window: "Bitwarden - Vault", ocr: { findText: async () => assert.fail("read a blocked window") } });
  try {
    await blocked.ask({ type: "session", action: "start" });
    assert.equal((await blocked.ask({ type: "find_text", text: "x" })).code, "FOREGROUND_BLOCKED");
  } finally {
    await blocked.finish();
  }
  const none = await linkRig({ ocr: null });
  try {
    await none.ask({ type: "session", action: "start" });
    assert.equal((await none.ask({ type: "find_text", text: "x" })).code, "OCR_UNAVAILABLE");
  } finally {
    await none.finish();
  }
  const broken = await linkRig({ ocr: { findText: async () => { throw new Error("engine fell over at C:\\secret"); } } });
  try {
    await broken.ask({ type: "session", action: "start" });
    const reply = await broken.ask({ type: "find_text", text: "x" });
    assert.equal(reply.code, "OCR_UNAVAILABLE");
    assert.equal(JSON.stringify(reply).includes("secret"), false, "the engine's own message stays on the PC");
  } finally {
    await broken.finish();
  }
});

// ---- what the model may say, and how it becomes a step ----

test("the new action kinds are read, with the common near-misses fixed", () => {
  assert.equal(parseAction('{"kind":"double_click","x":100,"y":200,"label":"report.docx"}').kind, "double_click");
  assert.equal(parseAction('{"action":"right-click","coordinate":[10,20],"label":"desktop"}').kind, "right_click");
  assert.deepEqual(parseAction('{"action":"left_click_drag","start_coordinate":[10,20],"end_coordinate":[300,400],"label":"file","to":"Documents"}'), { kind: "drag", x: 10, y: 20, x2: 300, y2: 400, label: "file", to: "Documents" });
  assert.deepEqual(parseAction('{"kind":"click_text","text":"Sign in"}'), { kind: "click_text", text: "Sign in", label: "" });
  assert.equal(parseAction('{"kind":"click_text","text":""}'), null, "an empty phrase is not an action");
  assert.equal(parseAction('{"kind":"drag","x":1,"y":2}'), null, "a drag needs an end");
  assert.ok(actionSchema.options.length >= 12);
  assert.equal(normalizeAction({ action: "double" }).kind, "double_click");
});

test("a drag's two points both go from the 0 to 1000 grid to real screen pixels", () => {
  const shot = { width: 1280, height: 720, screen: { width: 2560, height: 1440 } };
  assert.deepEqual(toScreen({ kind: "drag", x: 500, y: 500, x2: 1000, y2: 0, label: "a", to: "b" }, shot), { kind: "drag", label: "a", x: 1280, y: 720, x2: 2559, y2: 0 });
  assert.deepEqual(toScreen({ kind: "double_click", x: 250, y: 500, label: "f" }, shot), { kind: "double_click", label: "f", x: 640, y: 720 });
  assert.deepEqual(toScreen({ kind: "right_click", x: 0, y: 1000, label: "f" }, shot), { kind: "right_click", label: "f", x: 0, y: 1439 });
});

test("a plan may use any allowed shortcut, and nothing the system keeps for itself", () => {
  const task = "open Chrome and make it full screen";
  assert.deepEqual(parsePlan("1. open_app chrome\n2. key win+up", task).map((a) => a.text ?? a.app), ["chrome", "win+up"]);
  assert.deepEqual(parsePlan("1. open_app chrome\n2. key win+r\n3. key ctrl+l", task).map((a) => a.text ?? a.app), ["chrome"]);
});

// ---- risk: new ways to do the risky things still ask ----

test("every click-like action asks for its risky labels, even in auto mode", () => {
  for (const kind of ["click", "double_click", "right_click"]) {
    assert.equal(judgeAction({ kind, x: 1, y: 1, label: "Send" }, { window: "Chrome", auto: true }).verdict, "ask", kind);
    assert.equal(judgeAction({ kind, x: 1, y: 1, label: "Delete" }, { window: "Chrome", auto: true }).verdict, "ask", kind);
    assert.equal(judgeAction({ kind, x: 1, y: 1, label: "report.docx" }, { window: "Chrome", auto: true }).verdict, "free", kind);
    assert.equal(judgeAction({ kind, x: 1, y: 1, label: "report.docx" }, { window: "Chrome", auto: false }).verdict, "ask", kind);
  }
});

test("a drag is judged by where it drops: onto the bin or a send button asks, a folder does not", () => {
  const drag = (to, extra = {}) => judgeAction({ kind: "drag", x: 1, y: 1, x2: 2, y2: 2, label: "report.docx", to, ...extra }, { window: "File Explorer", auto: true });
  assert.equal(drag("Recycle Bin").verdict, "ask");
  assert.equal(drag("Recycle Bin").risk, "delete");
  assert.equal(drag("the trash").verdict, "ask");
  assert.equal(drag("Send").verdict, "ask");
  assert.equal(drag("Documents folder").verdict, "free");
  assert.equal(drag("Documents folder", { label: "Delete" }).verdict, "ask");
});

test("the words a click_text is asked to click are judged like any label", () => {
  assert.equal(judgeAction({ kind: "click_text", text: "Send" }, { window: "Chrome", auto: true }).verdict, "ask");
  assert.equal(judgeAction({ kind: "click_text", text: "Sign in" }, { window: "Chrome", auto: true }).verdict, "free");
  assert.equal(judgeAction({ kind: "click_text", text: "Pay now" }, { window: "Chrome", auto: true }).verdict, "never");
  assert.equal(judgeAction({ kind: "click_text", text: "Card number" }, { window: "Chrome", auto: true }).verdict, "never");
});

// ---- the loop: text clicks and looking before clicking ----

function rigLoop({ decisions, finds = [], verify = null, auto = true }) {
  const calls = [];
  const audits = [];
  const queue = [...decisions];
  const look = () => ({ ok: true, jpeg: `p${Math.random()}`, width: 100, height: 50, screen: { width: 2000, height: 1000 }, window: "Google Chrome", changed: 50 });
  const link = {
    status: () => ({ connected: true, lastSeenAt: 0 }),
    async request(type, payload) {
      calls.push([type, payload]);
      if (type === "look") return look();
      if (type === "find_text") return finds.shift() ?? { ok: true, matches: [], screen: { width: 2000, height: 1000 } };
      return { ok: true };
    },
  };
  const mode = createAutoMode({ now: () => 0 });
  if (auto) mode.start(30);
  const loop = createPcLoop({
    link,
    decide: async () => ({ ok: true, action: queue.shift() ?? { kind: "done", summary: "ok" } }),
    judge: judgeAction,
    auto: mode,
    approvals: createApprovals({ now: () => 0 }),
    verify,
    audit: (event, detail) => audits.push([event, detail]),
    settleMs: 0,
    sleep: async () => {},
    now: () => 0,
  });
  const acts = () => calls.filter(([type]) => type === "act").map(([, payload]) => payload);
  return { loop, calls, audits, acts };
}

test("click_text asks the PC where the words are, then clicks that spot", async () => {
  const r = rigLoop({ decisions: [{ kind: "click_text", text: "Sign in" }], finds: [{ ok: true, matches: [{ x: 500, y: 250, width: 90 }], screen: { width: 2000, height: 1000 } }] });
  const result = await r.loop.run({ task: "sign in" });
  assert.equal(result.status, "done");
  assert.deepEqual(r.calls.find(([type]) => type === "find_text")[1], { text: "Sign in" });
  const [act] = r.acts();
  assert.deepEqual([act.kind, act.x, act.y, act.label], ["click", 500, 250, "Sign in"]);
});

test("click_text that finds nothing clicks nothing, tells the model, and counts as a step", async () => {
  const r = rigLoop({ decisions: [{ kind: "click_text", text: "Nowhere" }, { kind: "done", summary: "gave up" }] });
  const result = await r.loop.run({ task: "x" });
  assert.deepEqual(r.acts(), []);
  assert.equal(result.status, "done");
  assert.deepEqual(r.audits.filter(([event]) => event === "pc_text_not_found").map(([, d]) => d), [{ readable: true }]);
});

test("when the PC cannot read the screen, click_text is told so and nothing is clicked", async () => {
  const r = rigLoop({ decisions: [{ kind: "click_text", text: "Save" }], finds: [{ ok: false, code: "OCR_UNAVAILABLE" }] });
  await r.loop.run({ task: "x" });
  assert.deepEqual(r.acts(), []);
  assert.deepEqual(r.audits.filter(([event]) => event === "pc_text_not_found").map(([, d]) => d), [{ readable: false }]);
});

test("click_text on a blocked window ends the task instead of reading it", async () => {
  const r = rigLoop({ decisions: [{ kind: "click_text", text: "Save" }], finds: [{ ok: false, code: "FOREGROUND_BLOCKED" }] });
  const result = await r.loop.run({ task: "x" });
  assert.equal(result.status, "stuck");
  assert.deepEqual(r.acts(), []);
});

test("click_text for a risky word still asks in auto mode, at the spot that was found", async () => {
  const r = rigLoop({ decisions: [{ kind: "click_text", text: "Send" }], finds: [{ ok: true, matches: [{ x: 100, y: 100, width: 40 }], screen: { width: 2000, height: 1000 } }] });
  const result = await r.loop.run({ task: "send it" });
  assert.equal(result.status, "needs_approval");
  assert.deepEqual(r.acts(), []);
});

test("a click is checked first: when the mark is on the target it goes ahead exactly as proposed", async () => {
  const checked = [];
  const r = rigLoop({ decisions: [{ kind: "click", x: 500, y: 500, label: "Search" }], verify: async (input) => (checked.push(input.action.label), { ok: true }) });
  await r.loop.run({ task: "x" });
  assert.deepEqual(checked, ["Search"]);
  assert.deepEqual([r.acts()[0].x, r.acts()[0].y], [1000, 500]);
});

test("a click whose mark is off the target goes to the corrected spot, once", async () => {
  let calls = 0;
  const r = rigLoop({ decisions: [{ kind: "double_click", x: 500, y: 500, label: "report.docx" }], verify: async () => (calls += 1, { ok: false, x: 200, y: 800 }) });
  await r.loop.run({ task: "x" });
  assert.equal(calls, 1, "checked once, not in a loop");
  assert.deepEqual([r.acts()[0].kind, r.acts()[0].x, r.acts()[0].y], ["double_click", 400, 800]);
  assert.ok(r.audits.some(([event]) => event === "pc_click_corrected"));
});

test("a click whose target cannot be found is not made, and she looks again", async () => {
  const r = rigLoop({ decisions: [{ kind: "click", x: 500, y: 500, label: "Missing" }, { kind: "done", summary: "stopped" }], verify: async () => ({ ok: false }) });
  const result = await r.loop.run({ task: "x" });
  assert.deepEqual(r.acts(), []);
  assert.equal(result.status, "done");
  assert.ok(r.audits.some(([event]) => event === "pc_click_unverified"));
});

test("clicks with no label, plan steps and text clicks are not checked", async () => {
  let calls = 0;
  const verify = async () => (calls += 1, { ok: true });
  await rigLoop({ decisions: [{ kind: "click", x: 5, y: 5, label: "" }], verify }).loop.run({ task: "x" });
  await rigLoop({ decisions: [{ kind: "click_text", text: "Go" }], finds: [{ ok: true, matches: [{ x: 5, y: 5, width: 5 }], screen: { width: 2000, height: 1000 } }], verify }).loop.run({ task: "x" });
  assert.equal(calls, 0);
});

test("a risky click is not checked or made without a yes, and a refused one never reaches the check", async () => {
  let calls = 0;
  const verify = async () => (calls += 1, { ok: true });
  const ask = rigLoop({ decisions: [{ kind: "right_click", x: 5, y: 5, label: "Delete" }], verify });
  assert.equal((await ask.loop.run({ task: "x" })).status, "needs_approval");
  const never = rigLoop({ decisions: [{ kind: "click", x: 5, y: 5, label: "Pay now" }], verify });
  assert.equal((await never.loop.run({ task: "x" })).status, "refused");
  assert.deepEqual([...ask.acts(), ...never.acts()], []);
  assert.equal(calls, 1, "only the one that was going to ask was checked, and the refused one was not");
});

test("a drag goes to the helper with both points, and the same click guard counts it", async () => {
  const r = rigLoop({ decisions: [{ kind: "drag", x: 100, y: 100, x2: 500, y2: 500, label: "report.docx", to: "Documents" }] });
  await r.loop.run({ task: "x" });
  const [act] = r.acts();
  assert.deepEqual([act.kind, act.x, act.y, act.x2, act.y2], ["drag", 200, 100, 1000, 500]);
});

// ---- the click check itself ----

const fakeProvider = (reply, seen = []) => ({ generate: async (request) => (seen.push(request), typeof reply === "function" ? reply() : { text: reply }) });

test("the check asks about the labelled target on a marked picture, and reads yes, a correction, or not found", async () => {
  const seen = [];
  const marks = [];
  const mark = async (jpeg, x, y) => (marks.push([jpeg, x, y]), "MARKED");
  const action = { kind: "click", x: 300, y: 400, label: "Search box" };
  const shot = { jpeg: "ORIGINAL" };
  const yes = await createClickVerifier({ provider: fakeProvider('{"on_target":true}', seen), mark })({ task: "t", action, shot });
  assert.deepEqual(yes, { ok: true });
  assert.deepEqual(marks[0], ["ORIGINAL", 300, 400]);
  const request = seen[0];
  assert.equal(request.task, "vision");
  assert.match(JSON.stringify(request.messages), /MARKED/);
  assert.equal(JSON.stringify(request.messages).includes("ORIGINAL"), false, "the unmarked picture is not sent");
  assert.match(JSON.stringify(request.messages), /Search box/);
  assert.deepEqual(await createClickVerifier({ provider: fakeProvider('{"on_target":false,"x":120,"y":340}'), mark })({ task: "t", action, shot }), { ok: false, x: 120, y: 340 });
  assert.deepEqual(await createClickVerifier({ provider: fakeProvider('{"on_target":false}'), mark })({ task: "t", action, shot }), { ok: false });
  assert.deepEqual(await createClickVerifier({ provider: fakeProvider('{"on_target":false,"x":5000,"y":1}'), mark })({ task: "t", action, shot }), { ok: false }, "an off-grid correction is not trusted");
});

test("trouble in the check never blocks a click: errors, unreadable replies, no label, no model", async () => {
  const action = { kind: "click", x: 1, y: 1, label: "Go" };
  const shot = { jpeg: "J" };
  const mark = async () => "M";
  assert.deepEqual(await createClickVerifier({ provider: fakeProvider(() => { throw new Error("down"); }), mark })({ task: "t", action, shot }), { ok: true });
  assert.deepEqual(await createClickVerifier({ provider: fakeProvider("I think so."), mark })({ task: "t", action, shot }), { ok: true });
  assert.deepEqual(await createClickVerifier({ provider: fakeProvider('{"on_target":"maybe"}'), mark })({ task: "t", action, shot }), { ok: true });
  assert.deepEqual(await createClickVerifier({ provider: fakeProvider('{"on_target":false}'), mark })({ task: "t", action: { ...action, label: " " }, shot }), { ok: true });
  assert.deepEqual(await createClickVerifier({ provider: null, mark })({ task: "t", action, shot }), { ok: true });
  assert.deepEqual(await createClickVerifier({ provider: fakeProvider('{"on_target":false}'), mark: async () => { throw new Error("no picture"); } })({ task: "t", action, shot }), { ok: true });
});

test("the mark is drawn on the picture at the right place and the picture keeps its size", async () => {
  const base = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
  const marked = Buffer.from(await markPoint(base.toString("base64"), 500, 500), "base64");
  const meta = await sharp(marked).metadata();
  assert.deepEqual([meta.width, meta.height], [200, 100]);
  const { data, info } = await sharp(marked).raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => [0, 1, 2].map((c) => data[(y * info.width + x) * info.channels + c]);
  const [r, g, b] = at(100, 50 - 5);
  assert.ok(r > 150 && g < 120 && b < 120, `red near the centre, got ${r},${g},${b}`);
  const far = at(5, 5);
  assert.ok(far.every((value) => value > 230), "the corner is untouched");
});
