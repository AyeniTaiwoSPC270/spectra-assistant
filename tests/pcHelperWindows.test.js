import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PS_TIMEOUT_MS, UTF8_PREFIX, allowedApp, createPs, createWindowsExec, escapeSendKeys, keyFor } from "../pc-helper/windows.js";
import { createPcHelper } from "../pc-helper/helper.js";

test("typed text is escaped so no character is read as a SendKeys command", () => {
  assert.equal(escapeSendKeys("a+b^c%d~e"), "a{+}b{^}c{%}d{~}e");
  assert.equal(escapeSendKeys("(x){y}[z]"), "{(}x{)}{{}y{}}{[}z{]}");
  assert.equal(escapeSendKeys("plain words 123"), "plain words 123");
  assert.equal(escapeSendKeys("line1\nline2"), "line1{ENTER}line2");
});

test("only a short list of named keys can be pressed", () => {
  assert.equal(keyFor("enter"), "{ENTER}");
  assert.equal(keyFor("Ctrl+C"), "^c");
  assert.equal(keyFor("alt+tab"), "%{TAB}");
  assert.equal(keyFor("ctrl+alt+delete"), null);
  assert.equal(keyFor("win+r"), null);
  assert.equal(keyFor("{F4}"), null);
});

test("only apps on the owner's list can be opened, and never a shell", () => {
  const list = ["notepad", "calc", "msedge"];
  assert.equal(allowedApp("Notepad", list), "notepad");
  assert.equal(allowedApp("calc.exe", list), "calc");
  assert.equal(allowedApp("powershell", list), null);
  assert.equal(allowedApp("cmd", list), null);
  assert.equal(allowedApp("C:\\Windows\\System32\\cmd.exe", list), null);
  assert.equal(allowedApp("notepad; calc", list), null);
  assert.equal(allowedApp("", list), null);
});

async function run(foreground, steps) {
  const done = [];
  const helper = createPcHelper({
    token: "t",
    exec: { type: async (s) => done.push(["type", s.text]), click: async () => done.push(["click"]), scroll: async () => done.push(["scroll"]), foreground: async () => foreground },
  });
  helper.start();
  const server = await helper.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const out = [];
    for (const step of steps) {
      out.push(await (await fetch(`${base}/step`, { method: "POST", headers: { "x-spectra-pc-token": "t", "content-type": "application/json" }, body: JSON.stringify(step) })).json());
    }
    return { out, done };
  } finally {
    await helper.close();
  }
}

test("while a terminal or a banking window is in front, she touches nothing", async () => {
  for (const title of ["Windows PowerShell", "Command Prompt", "Windows Terminal", "Ubuntu — WSL", "GTBank Online - Microsoft Edge", "Bitwarden"]) {
    const { out, done } = await run(title, [{ kind: "type", text: "dir" }, { kind: "click", x: 1, y: 1 }]);
    assert.equal(out[0].code, "FOREGROUND_BLOCKED", title);
    assert.equal(out[1].code, "FOREGROUND_BLOCKED", title);
    assert.equal(done.length, 0, title);
  }
  const fine = await run("Untitled - Notepad", [{ kind: "type", text: "hello" }]);
  assert.equal(fine.out[0].ok, true);
  assert.deepEqual(fine.done, [["type", "hello"]]);
});

/** A stand-in for spawn: records the call and gives back a child that only finishes when the test says so. */
function fakeSpawn() {
  const children = [];
  const spawnImpl = (file, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.file = file;
    child.args = args;
    child.options = options;
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      setImmediate(() => child.emit("close", null));
      return true;
    };
    child.finish = (out = "", code = 0) => {
      child.stdout.emit("data", out);
      child.emit("close", code);
    };
    children.push(child);
    return child;
  };
  return { spawnImpl, children };
}

test("every PowerShell script is told to write UTF-8, so non-ASCII window titles come back whole", async () => {
  const { spawnImpl, children } = fakeSpawn();
  const { run } = createPs({ spawnImpl });
  const pending = run("$x = 1; $x", { A: "b" });
  const script = children[0].args.at(-1);
  assert.ok(script.startsWith(UTF8_PREFIX), script.slice(0, 80));
  assert.match(UTF8_PREFIX, /\[Console\]::OutputEncoding = \[System\.Text\.Encoding\]::UTF8;/);
  assert.ok(script.endsWith("$x = 1; $x"));
  assert.equal(children[0].options.env.A, "b");
  children[0].finish("Café — Notepad\n");
  assert.equal(await pending, "Café — Notepad");
});

test("a PowerShell call that hangs is killed after its time and rejects", async () => {
  assert.equal(PS_TIMEOUT_MS, 30_000);
  const { spawnImpl, children } = fakeSpawn();
  const { run } = createPs({ spawnImpl, timeoutMs: 30 });
  await assert.rejects(run("Start-Sleep 999"), /timed out/);
  assert.equal(children[0].killed, true);
});

test("killAll ends every PowerShell child still running, so nothing clicks or types afterwards", async () => {
  const { spawnImpl, children } = fakeSpawn();
  const exec = createWindowsExec({ spawnImpl, timeoutMs: 60_000 });
  const click = exec.click({ x: 5, y: 5 });
  const typing = exec.type({ text: "hello" });
  assert.equal(children.length, 2);
  exec.killAll();
  assert.deepEqual(children.map((child) => child.killed), [true, true]);
  await assert.rejects(click);
  await assert.rejects(typing);
  // A finished child is forgotten; a later killAll has nothing left to kill.
  const done = exec.foreground();
  children[2].finish("Notepad");
  assert.equal(await done, "Notepad");
  exec.killAll();
  assert.equal(children[2].killed, false);
});
