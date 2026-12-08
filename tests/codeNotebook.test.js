import test from "node:test";
import assert from "node:assert/strict";
import { MAX_NOTEBOOK_BYTES, createNotebooks, parseNotebook, serializeNotebook } from "../lib/spectra/coding/notebook.js";

const PNG = "iVBORw0KGgo".repeat(2_000); // fake base64, large enough that inlining it would be obvious

function fixture({ ids = false, indent = 1, newline = true } = {}) {
  const nb = {
    cells: [
      { cell_type: "markdown", metadata: {}, source: ["# Title\n", "Some prose."], ...(ids ? { id: "aaaa1111" } : {}) },
      {
        cell_type: "code",
        execution_count: 3,
        metadata: { tags: ["keep"] },
        outputs: [
          { output_type: "stream", name: "stdout", text: ["hello world\n", "second line\n"] },
          { output_type: "display_data", data: { "image/png": PNG, "text/plain": ["<Figure>"] }, metadata: {} },
          { output_type: "error", ename: "ValueError", evalue: "bad input", traceback: ["..."] },
        ],
        source: ["print('hi')\n", "x = 1"],
        ...(ids ? { id: "bbbb2222" } : {}),
      },
    ],
    metadata: { kernelspec: { name: "python3", display_name: "Python 3" }, language_info: { name: "python" } },
    nbformat: 4,
    nbformat_minor: ids ? 5 : 4,
  };
  return { nb, text: `${JSON.stringify(nb, null, indent)}${newline ? "\n" : ""}` };
}

function files(initial) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    notebooks: createNotebooks({
      readFile: (file) => {
        if (!store.has(file)) throw new Error("ENOENT");
        return store.get(file);
      },
      writeFile: (file, text) => store.set(file, text),
    }),
  };
}

test("reading lists each cell with a numbered heading and summarises outputs without their data", () => {
  const { notebooks } = files({ "a.ipynb": fixture().text });
  const read = notebooks.read("a.ipynb");
  assert.equal(read.ok, true);
  assert.equal(read.cells, 2);
  assert.match(read.text, /^# \[1\] markdown\n# Title\nSome prose\./);
  assert.match(read.text, /# \[2\] code\nprint\('hi'\)\nx = 1/);
  assert.match(read.text, /output: stream stdout: "hello world" \(24 chars\)/);
  assert.match(read.text, /output: display_data: image\/png \d+ KB, text\/plain \d+ chars/);
  assert.match(read.text, /output: error ValueError: bad input/);
  assert.ok(read.text.length < 1_500, "the base64 image is never inlined");
  assert.equal(notebooks.read("a.ipynb", { cell: 2 }).text.startsWith("# [2] code"), true);
  assert.equal(notebooks.read("a.ipynb", { cell: 3 }).code, "NO_SUCH_CELL");
  assert.equal(notebooks.read("a.ipynb", { cell: 0 }).code, "NO_SUCH_CELL");
});

test("editing one cell changes only its source: outputs, metadata and the other cell are byte-identical", () => {
  const { nb, text } = fixture();
  const { store, notebooks } = files({ "a.ipynb": text });
  assert.equal(notebooks.edit("a.ipynb", { cell: 2, source: "print('changed')\ny = 2\n" }).ok, true);
  const after = JSON.parse(store.get("a.ipynb"));
  assert.deepEqual(after.cells[1].source, ["print('changed')\n", "y = 2\n"]);
  assert.equal(JSON.stringify(after.cells[1].outputs), JSON.stringify(nb.cells[1].outputs), "outputs are byte-identical");
  assert.equal(JSON.stringify(after.cells[1].metadata), JSON.stringify(nb.cells[1].metadata));
  assert.equal(after.cells[1].execution_count, 3, "the execution count stays unless outputs are cleared");
  assert.equal(JSON.stringify(after.cells[0]), JSON.stringify(nb.cells[0]));
  assert.equal(JSON.stringify(after.metadata), JSON.stringify(nb.metadata));
  assert.equal([after.nbformat, after.nbformat_minor].join("."), "4.4");
});

test("saving without changing anything reproduces the file exactly, whatever indentation it used", () => {
  for (const options of [{ indent: 1 }, { indent: 2 }, { indent: "\t" }, { indent: 1, newline: false }]) {
    const { text } = fixture(options);
    const parsed = parseNotebook(text);
    assert.equal(serializeNotebook(parsed), text, JSON.stringify(options));
  }
});

test("a string source stays a string and an empty edit leaves an empty list", () => {
  const nb = { cells: [{ cell_type: "code", metadata: {}, outputs: [], execution_count: null, source: "one" }, { cell_type: "code", metadata: {}, outputs: [], execution_count: null, source: ["a\n"] }], metadata: {}, nbformat: 4, nbformat_minor: 4 };
  const { store, notebooks } = files({ "a.ipynb": JSON.stringify(nb) });
  notebooks.edit("a.ipynb", { cell: 1, source: "two\nlines" });
  notebooks.edit("a.ipynb", { cell: 2, source: "" });
  const after = JSON.parse(store.get("a.ipynb"));
  assert.equal(after.cells[0].source, "two\nlines");
  assert.deepEqual(after.cells[1].source, []);
});

test("outputs are cleared only when asked, and only for the cell that was edited", () => {
  const { text } = fixture();
  const { store, notebooks } = files({ "a.ipynb": text });
  notebooks.edit("a.ipynb", { cell: 2, source: "z = 0", clearOutputs: true });
  const after = JSON.parse(store.get("a.ipynb"));
  assert.deepEqual(after.cells[1].outputs, []);
  assert.equal(after.cells[1].execution_count, null);
  assert.deepEqual(after.cells[1].metadata, { tags: ["keep"] });
  assert.equal("outputs" in after.cells[0], false, "a markdown cell never gains outputs");
});

test("insert and delete keep nbformat intact, give new cells an id when the others have one, and renumber nothing else", () => {
  const { text } = fixture({ ids: true });
  const { store, notebooks } = files({ "a.ipynb": text });
  assert.equal(notebooks.insert("a.ipynb", { index: 2, source: "import os", kind: "code" }).ok, true);
  let after = JSON.parse(store.get("a.ipynb"));
  assert.equal(after.cells.length, 3);
  assert.deepEqual(after.cells[1].source, ["import os"]);
  assert.equal(after.cells[1].cell_type, "code");
  assert.match(after.cells[1].id, /^[0-9a-f]{8}$/);
  assert.equal(after.cells[0].id, "aaaa1111");
  assert.equal(after.cells[2].id, "bbbb2222");
  assert.equal([after.nbformat, after.nbformat_minor].join("."), "4.5");
  assert.equal(notebooks.insert("a.ipynb", { index: 4, source: "last", kind: "markdown" }).ok, true, "one past the end appends");
  assert.equal(notebooks.delete("a.ipynb", { index: 2 }).ok, true);
  after = JSON.parse(store.get("a.ipynb"));
  assert.deepEqual(after.cells.map((cell) => cell.cell_type), ["markdown", "code", "markdown"]);
  assert.equal(notebooks.insert("a.ipynb", { index: 9, source: "x" }).code, "NO_SUCH_CELL");
  assert.equal(notebooks.insert("a.ipynb", { index: 1, source: "x", kind: "raw" }).code, "BAD_ARGS");
  assert.equal(notebooks.delete("a.ipynb", { index: 0 }).code, "NO_SUCH_CELL");
});

test("a refused edit writes nothing, and files that are not notebooks are named as such", () => {
  const { text } = fixture();
  const { store, notebooks } = files({ "a.ipynb": text, "plain.json": JSON.stringify({ hello: "world" }), "broken.ipynb": "{not json", "huge.ipynb": " ".repeat(MAX_NOTEBOOK_BYTES + 1) });
  assert.equal(notebooks.edit("a.ipynb", { cell: 7, source: "x" }).code, "NO_SUCH_CELL");
  assert.equal(store.get("a.ipynb"), text, "the file is untouched after a refusal");
  assert.equal(notebooks.read("plain.json").code, "NOT_A_NOTEBOOK");
  assert.equal(notebooks.edit("plain.json", { cell: 1, source: "x" }).code, "NOT_A_NOTEBOOK");
  assert.equal(notebooks.read("broken.ipynb").code, "NOT_A_NOTEBOOK");
  assert.equal(notebooks.read("huge.ipynb").code, "TOO_LARGE");
  assert.equal(notebooks.delete("huge.ipynb", { index: 1 }).code, "TOO_LARGE");
  assert.equal(notebooks.read("missing.ipynb").code, "NOT_FOUND");
  assert.equal(store.get("broken.ipynb"), "{not json");
});

test("the notebook tools work on a real file, stay inside the repository, and only touch .ipynb files", async () => {
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { createCodingTools } = await import("../lib/spectra/coding/tools.js");
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-nbtools-"));
  try {
    mkdirSync(path.join(dir, "docs"));
    const { text, nb } = fixture();
    writeFileSync(path.join(dir, "docs", "a.ipynb"), text);
    writeFileSync(path.join(dir, "notes.txt"), "not a notebook");
    const tools = createCodingTools({ root: dir, notebook: true });
    assert.match(tools.run("notebook_read", { path: "docs/a.ipynb" }).text, /# \[2\] code/);
    assert.equal(tools.run("notebook_edit", { path: "docs/a.ipynb", cell: 2, source: "z = 9" }).ok, true);
    const after = JSON.parse(readFileSync(path.join(dir, "docs", "a.ipynb"), "utf8"));
    assert.deepEqual(after.cells[1].source, ["z = 9"]);
    assert.equal(JSON.stringify(after.cells[1].outputs), JSON.stringify(nb.cells[1].outputs));
    assert.equal(tools.run("notebook_insert", { path: "docs/a.ipynb", index: 3, source: "# end", kind: "markdown" }).cells, 3);
    assert.equal(tools.run("notebook_delete", { path: "docs/a.ipynb", index: 3 }).cells, 2);
    assert.equal(tools.run("notebook_read", { path: "notes.txt" }).code, "NOT_A_NOTEBOOK");
    assert.equal(tools.run("notebook_read", { path: "../escape.ipynb" }).ok, false);
    assert.equal(tools.run("notebook_edit", { path: "docs/a.ipynb", cell: 1, source: 5 }).code, "BAD_ARGS");
    assert.equal(tools.run("notebook_edit", { path: "docs/a.ipynb", cell: 9, source: "x" }).code, "NO_SUCH_CELL");
    assert.equal(tools.run("notebook_edit", { path: ".git/x.ipynb", cell: 1, source: "x" }).ok, false, "the git folder is never writable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
