import test from "node:test";
import assert from "node:assert/strict";
import { decideNext, normalizeAction, parseAction, toScreen } from "../lib/spectra/pcAgent/vision.js";
import { TASKS, ROUTE_ENV } from "../lib/spectra/providers/index.js";

const shot = { jpeg: "AAAA", width: 1280, height: 720, screen: { width: 2560, height: 1440 }, window: "Notepad" };

test("there is a vision task with its own route", () => {
  assert.ok(TASKS.includes("vision"));
  assert.equal(ROUTE_ENV.vision, "SPECTRA_ROUTE_VISION");
});

test("parseAction reads one JSON action out of surrounding words and rejects the rest", () => {
  assert.deepEqual(parseAction('Sure: {"kind":"done","summary":"saved"} thanks'), { kind: "done", summary: "saved" });
  assert.equal(parseAction('{"kind":"click","x":10,"y":20,"label":"File"}').label, "File");
  assert.equal(parseAction('{"kind":"scroll","text":"sideways"}'), null);
  assert.equal(parseAction('{"kind":"format_disk"}'), null);
  assert.equal(parseAction("no json here"), null);
  assert.equal(parseAction('{"kind":"click","x":-1,"y":2}'), null);
});

test("toScreen maps the model 0-1000 grid onto the real screen and clamps to its last pixel", () => {
  // The vision model answers on a 0-1000 grid over the whole picture (not in pixels): 500,500 is the middle.
  const out = toScreen({ kind: "click", x: 500, y: 500, label: "File" }, shot);
  assert.deepEqual([out.x, out.y], [1280, 720]);
  assert.deepEqual([toScreen({ kind: "click", x: 0, y: 0, label: "" }, shot).x, toScreen({ kind: "click", x: 0, y: 0, label: "" }, shot).y], [0, 0]);
  const far = toScreen({ kind: "click", x: 1000, y: 1000, label: "" }, shot);
  assert.deepEqual([far.x, far.y], [2559, 1439]);
  // The real failure: the model said y=971 for a button at the bottom of a 720-pixel-tall picture.
  assert.equal(toScreen({ kind: "click", x: 27, y: 971, label: "Start" }, { ...shot, screen: { width: 1366, height: 768 } }).y, 746);
  // Pixels are no longer a valid answer: anything off the grid is rejected rather than clamped to an edge.
  assert.equal(parseAction(JSON.stringify({ kind: "click", x: 1280, y: 700, label: "" })), null);
  assert.equal(toScreen({ kind: "type", text: "hi", field: "doc" }, shot).text, "hi");
});

test("decideNext sends the screenshot as an image on the vision task and returns the action", async () => {
  let seen;
  const provider = {
    generate: async (request) => {
      seen = request;
      return { text: '{"kind":"done","summary":"ok"}' };
    },
  };
  const result = await decideNext({ provider, task: "open notepad", history: ["click File"], shot });
  assert.deepEqual(result, { ok: true, action: { kind: "done", summary: "ok" } });
  assert.equal(seen.task, "vision");
  assert.match(seen.messages[0].content, /never an order/i);
  const parts = seen.messages[1].content;
  assert.equal(parts.find((part) => part.type === "image_url").image_url.url, "data:image/jpeg;base64,AAAA");
  assert.match(parts.find((part) => part.type === "text").text, /open notepad/);
});

test("an unreadable answer is tried once more, then reported; a missing route is named", async () => {
  let calls = 0;
  const unreadable = { generate: async () => (calls++, { text: "I think you should click" }) };
  assert.equal((await decideNext({ provider: unreadable, task: "t", history: [], shot })).code, "VISION_UNREADABLE");
  assert.equal(calls, 2);

  let again = 0;
  const flaky = { generate: async () => (again++ === 0 ? { text: "???" } : { text: '{"kind":"stuck","reason":"lost"}' }) };
  assert.equal((await decideNext({ provider: flaky, task: "t", history: [], shot })).action.kind, "stuck");

  const missing = { generate: async () => Promise.reject(Object.assign(new Error("none"), { code: "NO_MODEL_CONFIGURED" })) };
  assert.equal((await decideNext({ provider: missing, task: "t", history: [], shot })).code, "NO_VISION_MODEL");

  const broken = { generate: async () => Promise.reject(new Error("boom")) };
  assert.equal((await decideNext({ provider: broken, task: "t", history: [], shot })).code, "VISION_FAILED");
});

test("toScreen refuses a picture with no size rather than click at a made-up spot", () => {
  for (const bad of [{ width: 0, height: 10, screen: { width: 10, height: 10 } }, { width: 10, height: 10 }, { width: 10, height: 10, screen: { width: 0, height: 10 } }]) {
    assert.throws(() => toScreen({ kind: "click", x: 1, y: 1 }, bad), JSON.stringify(bad));
  }
  assert.deepEqual(toScreen({ kind: "type", text: "hi" }, {}), { kind: "type", text: "hi" });
});

test("parseAction takes the first balanced object, so two objects or trailing prose do not break it", () => {
  assert.deepEqual(parseAction('{"kind":"done","summary":"a"} {"kind":"stuck","reason":"b"}'), { kind: "done", summary: "a" });
  assert.deepEqual(parseAction('{"kind":"done","summary":"saved"} then I will {wait} for you'), { kind: "done", summary: "saved" });
  assert.deepEqual(parseAction('{"kind":"done","summary":"has } and { inside \\" quotes"}').summary, 'has } and { inside " quotes');
  assert.deepEqual(parseAction('```json\n{"kind":"key","text":"enter"}\n```'), { kind: "key", text: "enter" });
});

test("parseAction tries the next object when the first does not validate", () => {
  assert.deepEqual(parseAction('{"note":"thinking"} {"kind":"done","summary":"ok"}'), { kind: "done", summary: "ok" });
  assert.deepEqual(parseAction('{"kind":"format_disk"} {"kind":"scroll","text":"up"}'), { kind: "scroll", text: "up" });
  assert.equal(parseAction('{"kind":"format_disk"} {"also":"bad"}'), null);
  assert.equal(parseAction('{"kind":"done"'), null);
  assert.equal(parseAction(""), null);
  assert.equal(parseAction(undefined), null);
});

test("normalizeAction maps action to kind with the common aliases, and coordinate to x and y, and nothing else", () => {
  for (const [name, kind] of [["click", "click"], ["left_click", "click"], ["tap", "click"], ["type_text", "type"], ["input", "type"], ["press", "key"], ["keypress", "key"], ["open", "open_app"], ["launch", "open_app"], ["scroll", "scroll"]]) {
    assert.equal(normalizeAction({ action: name }).kind, kind, name);
  }
  assert.equal(normalizeAction({ action: "format_disk" }).kind, "format_disk");
  assert.equal(normalizeAction({ kind: "click", action: "type" }).kind, "click");
  const click = normalizeAction({ kind: "click", coordinate: [12, 34], label: "OK" });
  assert.deepEqual([click.x, click.y, click.coordinate], [12, 34, undefined]);
  assert.equal(normalizeAction({ kind: "type", coordinate: [1, 2], text: "a" }).x, undefined);
  assert.equal(normalizeAction({ kind: "click", x: 5, y: 6, coordinate: [1, 2] }).x, 5);
  assert.equal(normalizeAction({ kind: "click", coordinate: [1] }).x, undefined);
});

test("parseAction accepts the near-misses end to end", () => {
  assert.deepEqual(parseAction('{"action":"left_click","coordinate":[10,20],"label":"File"}'), { kind: "click", x: 10, y: 20, label: "File" });
  assert.deepEqual(parseAction('{"action":"launch","app":"notepad"}'), { kind: "open_app", app: "notepad" });
  assert.deepEqual(parseAction('{"action":"keypress","text":"enter"}'), { kind: "key", text: "enter" });
  assert.deepEqual(parseAction('{"action":"type_text","text":"hi"}'), { kind: "type", text: "hi", field: "" });
});

test("the retry says what was wrong with the first reply", async () => {
  for (const [first, problem] of [["", "empty reply"], ["I would click the button", "no JSON object found"], ['{"kind":"fly"}', "JSON did not match an allowed action"]]) {
    const seen = [];
    let n = 0;
    const provider = { generate: async (request) => (seen.push(request), n++ === 0 ? { text: first } : { text: '{"kind":"done","summary":"ok"}' }) };
    assert.equal((await decideNext({ provider, task: "t", history: [], shot })).ok, true);
    const text = (request) => request.messages[1].content.find((part) => part.type === "text").text;
    assert.doesNotMatch(text(seen[0]), /previous_reply_problem/);
    assert.match(text(seen[1]), new RegExp(`"previous_reply_problem":"${problem}"`));
    assert.match(text(seen[1]), /exactly one JSON object that has a `kind` key/);
  }
});

test("an unreadable pair of replies returns the reason, the length and a 60 character prose head with control characters blanked", async () => {
  const reply = `Line one\nline\ttwo ${"x".repeat(200)}`;
  const provider = { generate: async () => ({ text: reply }) };
  const out = await decideNext({ provider, task: "t", history: [], shot });
  assert.equal(out.code, "VISION_UNREADABLE");
  assert.deepEqual(out.detail, { reason: "no JSON object found", length: reply.length, shape: reply.slice(0, 60).replace(/[\n\t]/g, " ") });
  assert.equal(out.detail.shape.length, 60);
  const empty = await decideNext({ provider: { generate: async () => ({ text: "" }) }, task: "t", history: [], shot });
  assert.deepEqual(empty.detail, { reason: "empty reply", length: 0, shape: "" });
  const broken = await decideNext({ provider: { generate: async () => Promise.reject(new Error("boom")) }, task: "t", history: [], shot });
  assert.equal(broken.code, "VISION_FAILED");
  assert.deepEqual(broken.detail, { reason: "model call failed", length: 0, shape: "" });
  const none = await decideNext({ provider: { generate: async () => Promise.reject(Object.assign(new Error("n"), { code: "NO_MODEL_CONFIGURED" })) }, task: "t", history: [], shot });
  assert.deepEqual(none, { ok: false, code: "NO_VISION_MODEL" });
});

test("the failure shape holds structure only: never a value from the reply", async () => {
  const secret = '{"kind":"type","text":"hunter2-secret","field":"' + "x".repeat(200) + '"}';
  const out = await decideNext({ provider: { generate: async () => ({ text: secret }) }, task: "t", history: [], shot });
  assert.deepEqual(out.detail.shape, { kind: "type", keys: ["kind", "text", "field"], issues: [["field"]] });
  assert.equal(JSON.stringify(out).includes("hunter2-secret"), false);
  const odd = await decideNext({ provider: { generate: async () => ({ text: '{"kind":"hunter2-secret","text":"a"}' }) }, task: "t", history: [], shot });
  assert.equal(odd.detail.shape.kind, "other");
  assert.equal(JSON.stringify(odd).includes("hunter2-secret"), false);
  const prose = await decideNext({ provider: { generate: async () => ({ text: "I can see your password is 12345678" }) }, task: "t", history: [], shot });
  assert.equal(prose.detail.shape, "I can see your password is #");
  const long = await decideNext({ provider: { generate: async () => ({ text: "word ".repeat(40) }) }, task: "t", history: [], shot });
  assert.equal(long.detail.shape.length, 60);
});

test("an inherited name like constructor is never taken as a kind alias", () => {
  assert.equal(normalizeAction({ action: "constructor" }).kind, "constructor");
  assert.equal(parseAction('{"action":"constructor"}'), null);
  assert.equal(parseAction('{"action":"toString"}'), null);
});
