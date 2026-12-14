import test from "node:test";
import assert from "node:assert/strict";
import { defaultShellBin, shellInvocation, spawnFailureMessage } from "../src/shell.js";

const GIT = "C:\\Program Files\\Git\\bin\\bash.exe";

test("an explicit SPECTRA_SHELL_BIN always wins", () => {
  assert.equal(defaultShellBin({ SPECTRA_SHELL_BIN: "D:\\tools\\bash.exe" }, "win32", () => true), "D:\\tools\\bash.exe");
  assert.equal(shellInvocation("ls", { SPECTRA_SHELL_BIN: "/opt/bash" }, "linux").file, "/opt/bash");
});

test("on Linux and Mac the shell is /bin/bash, as before", () => {
  assert.equal(defaultShellBin({}, "linux", () => false), "/bin/bash");
  assert.equal(defaultShellBin({}, "darwin", () => false), "/bin/bash");
});

test("on Windows, Git Bash is found in its usual folders when bash is not on PATH", () => {
  const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" };
  assert.equal(defaultShellBin(env, "win32", (file) => file === GIT), GIT);
  assert.equal(defaultShellBin(env, "win32", (file) => file === "C:\\Program Files (x86)\\Git\\bin\\bash.exe"), "C:\\Program Files (x86)\\Git\\bin\\bash.exe");
  assert.equal(defaultShellBin(env, "win32", (file) => file === "C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe"), "C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe");
});

test("on Windows with no Git Bash found it falls back to bash on PATH", () => {
  assert.equal(defaultShellBin({ ProgramFiles: "C:\\Program Files" }, "win32", () => false), "bash");
  assert.equal(defaultShellBin({}, "win32", () => false), "bash");
});

test("shellInvocation uses the found Git Bash on Windows", () => {
  const env = { ProgramFiles: "C:\\Program Files" };
  assert.deepEqual(shellInvocation("ls", env, "win32", [], (file) => file === GIT), { file: GIT, args: ["-lc", "ls"] });
});

test("a missing bash on Windows is explained in plain words, with the way out", () => {
  const message = spawnFailureMessage({ code: "ENOENT", message: "spawn bash ENOENT" }, "win32");
  assert.match(message, /Git for Windows/);
  assert.match(message, /SPECTRA_SHELL_BIN/);
  assert.match(spawnFailureMessage({ code: "EACCES", message: "spawn x EACCES" }, "win32"), /EACCES/);
  assert.ok(!/Git for Windows/.test(spawnFailureMessage({ code: "ENOENT", message: "spawn bash ENOENT" }, "linux")));
});
