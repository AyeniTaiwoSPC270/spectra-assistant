import test from "node:test";
import assert from "node:assert/strict";
import { buildRepoMap, countFolders, describeRepo, detectCommands, readManifest } from "../lib/spectra/coding/repoMap.js";

test("commands come from the manifest and are never invented", () => {
  const withTest = JSON.stringify({ name: "x", scripts: { test: "node --test", build: "tsc", dev: "vite" } });
  assert.deepEqual(detectCommands({ manifestName: "package.json", manifestText: withTest }), { test: "yarn test", build: "yarn build" });
  assert.deepEqual(detectCommands({ manifestName: "package.json", manifestText: JSON.stringify({ name: "x" }) }), {});
  assert.deepEqual(detectCommands({ manifestName: "package.json", manifestText: "{broken" }), {});
  assert.deepEqual(detectCommands({ manifestName: "README.md", manifestText: "run the tests" }), {});
});

test("pyproject with pytest and a Cargo manifest are separate cases", () => {
  assert.deepEqual(detectCommands({ manifestName: "pyproject.toml", manifestText: "[tool.pytest.ini_options]\n" }), { test: "pytest" });
  assert.deepEqual(detectCommands({ manifestName: "pyproject.toml", manifestText: "[project]\nname='x'\n" }), {});
  assert.deepEqual(detectCommands({ manifestName: "Cargo.toml", manifestText: "[package]\n" }), { test: "cargo test" });
  assert.deepEqual(readManifest({ names: ["Cargo.toml"], readFile: () => "[package]" }).commands, { test: "cargo test" });
  assert.equal(readManifest({ names: ["src"], readFile: () => "" }).manifestName, null);
});

test("the map lists folders by size, names the manifest and stays under the cap", () => {
  const map = buildRepoMap({
    folders: [{ name: "docs", count: 1 }, { name: "src", count: 1 }],
    manifests: ["package.json"],
    commands: { test: "yarn test" },
  });
  assert.match(map, /manifests: package\.json/);
  assert.match(map, /commands: test=yarn test/);
  assert.match(map, /src \(1\)/);
  assert.match(map, /docs \(1\)/);
  const many = buildRepoMap({ folders: Array.from({ length: 40 }, (_, index) => ({ name: `folder-number-${index}`, count: 40 - index })), manifests: [], commands: {} });
  assert.ok(many.length <= 1_500, `${many.length} characters`);
});

test("describing a repo reads only manifests", () => {
  const files = ["package.json", "src/a.js", "src/b.js", "docs/x.md", "README.md"];
  const read = [];
  const described = describeRepo({
    root: "/r",
    lsFiles: () => files,
    readFile: (file) => (read.push(file), JSON.stringify({ scripts: { test: "node --test" } })),
    branch: "main",
  });
  assert.deepEqual(read, ["/r/package.json"]);
  assert.deepEqual(described.commands, { test: "yarn test" });
  assert.deepEqual(described.folders.sort((a, b) => a.name.localeCompare(b.name)), [{ name: "docs", count: 1 }, { name: "src", count: 2 }]);
  assert.deepEqual(countFolders(["a.js"]), []);
});
