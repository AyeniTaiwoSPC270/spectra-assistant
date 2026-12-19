import test from "node:test";
import assert from "node:assert/strict";
import { decideNext, parseAction, toScreen } from "../lib/spectra/pcAgent/vision.js";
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

test("toScreen scales picture coordinates to the real screen and clamps them", () => {
  const out = toScreen({ kind: "click", x: 640, y: 360, label: "File" }, shot);
  assert.deepEqual([out.x, out.y], [1280, 720]);
  const far = toScreen({ kind: "click", x: 99999, y: 99999, label: "" }, shot);
  assert.deepEqual([far.x, far.y], [2559, 1439]);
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
