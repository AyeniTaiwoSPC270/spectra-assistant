import test from "node:test";
import assert from "node:assert/strict";
import { BUILD_GUIDE, YOLO_GUIDE, classifyRequest, classifyWithModel, inspectFolder, wantsDefaults } from "../src/intake.js";

const folder = (...entries) => inspectFolder("/x", () => entries);

test("an empty folder ignores .git, a README and a licence", () => {
  assert.equal(folder().empty, true);
  assert.equal(folder(".git", "README.md", "LICENSE", ".gitignore").empty, true);
  assert.equal(folder("package.json").hasProject, true);
  assert.equal(folder("notes.txt").hasProject, false);
  assert.equal(inspectFolder("/missing", () => { throw new Error("ENOENT"); }).empty, true);
});

test("a build request in an empty folder is a build", () => {
  for (const message of ["build me a habit tracker", "Make a landing page for my bakery", "i want a bookstore website", "create a discord bot that posts memes", "I'd like to build a todo app"])
    assert.equal(classifyRequest({ message, folder: folder() }), "build", message);
});

test("anything in an existing project is an edit, even if it sounds like a build", () => {
  assert.equal(classifyRequest({ message: "build me a settings page", folder: folder("package.json", "src") }), "edit");
  assert.equal(classifyRequest({ message: "fix the failing add test", folder: folder("package.json") }), "edit");
});

test("a folder with only notes still counts as new for a build request, but a question there is an edit", () => {
  assert.equal(classifyRequest({ message: "make a landing page", folder: folder("notes.txt") }), "build");
  assert.equal(classifyRequest({ message: "summarise notes.txt", folder: folder("notes.txt") }), "edit");
});

test("an empty folder with a message that is not clearly a build is unsure", () => {
  assert.equal(classifyRequest({ message: "hello", folder: folder() }), "unsure");
});

test("classifyWithModel asks once, answers build or edit, and falls back to edit on any failure", async () => {
  const says = (text) => ({ generate: async () => ({ text }) });
  assert.equal(await classifyWithModel({ model: says("build"), message: "x" }), "build");
  assert.equal(await classifyWithModel({ model: says("Build."), message: "x" }), "build");
  assert.equal(await classifyWithModel({ model: says("edit"), message: "x" }), "edit");
  assert.equal(await classifyWithModel({ model: { generate: async () => { throw new Error("down"); } }, message: "x" }), "edit");
});

test("the 'just build it' phrases are recognised", () => {
  for (const message of ["just build it", "Just build it please", "no questions, build a todo app", "use defaults", "just build a todo app"]) assert.equal(wantsDefaults(message), true, message);
  for (const message of ["build me a todo app", "just make sure the tests pass"]) assert.equal(wantsDefaults(message), false, message);
});

test("the guides tell the model the order of work and never promise a result", () => {
  assert.match(BUILD_GUIDE, /ask_user/);
  assert.match(BUILD_GUIDE, /submit_plan/);
  assert.match(BUILD_GUIDE, /unverified/);
  assert.match(YOLO_GUIDE, /defaults/);
  assert.ok(!/guarantee/i.test(BUILD_GUIDE + YOLO_GUIDE));
});
