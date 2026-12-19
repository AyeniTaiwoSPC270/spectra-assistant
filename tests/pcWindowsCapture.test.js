import test from "node:test";
import assert from "node:assert/strict";
import { createWindowsExec, parseCapture } from "../pc-helper/windows.js";

test("a capture line becomes the picture and both sizes", () => {
  assert.deepEqual(parseCapture("1280 720 2560 1440 QUJD"), { jpeg: "QUJD", width: 1280, height: 720, screen: { width: 2560, height: 1440 } });
  assert.throws(() => parseCapture("garbage"));
  assert.throws(() => parseCapture("1 2 3 4"));
});

test("screenshot and idleMs go through the runner and read what comes back", async () => {
  const scripts = [];
  const exec = createWindowsExec({
    run: async (script) => {
      scripts.push(script);
      return script.includes("GetLastInputInfo") ? "4200" : "1280 720 2560 1440 QUJD";
    },
  });
  assert.equal((await exec.screenshot()).jpeg, "QUJD");
  assert.equal(await exec.idleMs(), 4200);
  assert.match(scripts[0], /SetProcessDPIAware/);
});

test("a click is made DPI-aware so it lands where the screenshot said", async () => {
  const scripts = [];
  const exec = createWindowsExec({ run: async (script) => (scripts.push(script), "") });
  await exec.click({ x: 10, y: 20 });
  assert.match(scripts[0], /SetProcessDPIAware\(\);\s*\[void\]\[W\]::SetCursorPos/);
});
