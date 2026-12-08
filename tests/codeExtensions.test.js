import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { listExtensions, loadAgent, loadCommand, loadSkill, parseFrontmatter, renderSkillList } from "../lib/spectra/coding/extensions.js";

/** An in-memory .spectra: files keyed by path relative to the repo, folders derived from them. */
function fake(files) {
  const key = (file) => path.relative("/r", file).split(path.sep).join("/");
  return {
    read: (file) => {
      const text = files[key(file)];
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
    readdir: (dir) => {
      const prefix = `${key(dir)}/`;
      const names = new Set(Object.keys(files).filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length).split("/")[0]));
      if (!names.size) throw new Error("ENOENT");
      return [...names];
    },
  };
}
const doc = (fields, body = "the body") => `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n${body}`;

test("frontmatter is read as a small key-value block, and a file without it is all body", () => {
  assert.deepEqual(parseFrontmatter("---\nname: review\ndescription: Check a diff\n---\nbody"), { data: { name: "review", description: "Check a diff" }, body: "body" });
  assert.deepEqual(parseFrontmatter("just text\nmore"), { data: {}, body: "just text\nmore" });
  assert.equal(parseFrontmatter('---\nname: "quoted"\n---\nx').data.name, "quoted");
  assert.deepEqual(parseFrontmatter("---\r\nname: a\r\n---\r\nbody").data, { name: "a" });
});

test("skills, commands and agents are found, and a file with no name is skipped with a warning", () => {
  const found = listExtensions({
    root: "/r",
    ...fake({
      ".spectra/skills/testing/SKILL.md": doc({ name: "testing", description: "How we test" }),
      ".spectra/skills/nameless/SKILL.md": doc({ description: "no name" }),
      ".spectra/commands/review.md": doc({ name: "review", description: "Review the diff" }, "Look at $ARGUMENTS"),
      ".spectra/agents/reviewer.md": doc({ name: "reviewer", description: "Reads diffs", tools: "read_file, grep", model: "code" }),
    }),
  });
  assert.deepEqual(found.skills.map((skill) => skill.name), ["testing"]);
  assert.deepEqual(found.commands.map((command) => command.name), ["review"]);
  assert.deepEqual(found.agents[0].tools, ["read_file", "grep"]);
  assert.equal(found.agents[0].model, "code");
  assert.equal(found.warnings.length, 1);
  assert.match(found.warnings[0], /nameless\/SKILL\.md: no name/);
});

test("long bodies and descriptions are cut, and names must be plain", () => {
  const found = listExtensions({
    root: "/r",
    ...fake({
      ".spectra/skills/big/SKILL.md": doc({ name: "big", description: "d".repeat(500) }, "b".repeat(20_000)),
      ".spectra/skills/bad/SKILL.md": doc({ name: "Bad Name!" }),
      ".spectra/skills/dots/SKILL.md": doc({ name: "../../etc" }),
    }),
  });
  assert.deepEqual(found.skills.map((skill) => skill.name), ["big"]);
  assert.equal(found.skills[0].description.length, 200);
  assert.ok(found.skills[0].body.length <= 8_000);
  assert.match(found.skills[0].body, /…\[cut to fit\]$/);
  assert.equal(found.warnings.filter((warning) => /not a valid name/.test(warning)).length, 2);
});

test("a name used by a command and a skill goes to the command, with a warning", () => {
  const found = listExtensions({
    root: "/r",
    ...fake({
      ".spectra/skills/review/SKILL.md": doc({ name: "review", description: "skill" }),
      ".spectra/commands/review.md": doc({ name: "review", description: "command" }),
    }),
  });
  assert.deepEqual(found.skills, []);
  assert.deepEqual(found.commands.map((command) => command.description), ["command"]);
  assert.ok(found.warnings.some((warning) => /command wins/.test(warning)));
});

test("a repo with no .spectra folder simply has no extensions", () => {
  assert.deepEqual(listExtensions({ root: "/r", ...fake({}) }), { skills: [], commands: [], agents: [], warnings: [] });
});

test("loaders refuse anything that is not a plain name before they build a path", () => {
  const files = fake({
    ".spectra/skills/testing/SKILL.md": doc({ name: "testing", description: "How we test" }, "run yarn test"),
    ".spectra/commands/review.md": doc({ name: "review" }, "Look at $ARGUMENTS"),
    ".spectra/agents/reviewer.md": doc({ name: "reviewer", tools: "read_file" }),
  });
  assert.equal(loadSkill("/r", "testing", files).body, "run yarn test");
  assert.equal(loadCommand("/r", "review", files).body, "Look at $ARGUMENTS");
  assert.deepEqual(loadAgent("/r", "reviewer", files).tools, ["read_file"]);
  assert.equal(loadSkill("/r", "../commands/review", files), null);
  assert.equal(loadSkill("/r", "missing", files), null);
  assert.equal(loadSkill("/r", undefined, files), null);
});

test("the skill list is one short line per skill and never includes a body", () => {
  const list = renderSkillList([{ name: "a", description: "first", body: "SECRET BODY" }, { name: "b", description: "", body: "x" }]);
  assert.equal(list, "- a: first\n- b");
});
