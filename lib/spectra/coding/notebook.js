import { randomBytes } from "node:crypto";

export const MAX_NOTEBOOK_BYTES = 5 * 1024 * 1024;
const MAX_SOURCE_PREVIEW = 20_000;

const fail = (code, message) => ({ ok: false, code, message });

/**
 * Parse a notebook and remember how it was written, so saving it changes only what was asked for:
 * the same indentation, the same trailing newline, and every untouched value exactly as it was.
 * A file over the size cap is refused, because a truncated notebook is a corrupt one.
 */
export function parseNotebook(text) {
  if (Buffer.byteLength(String(text), "utf8") > MAX_NOTEBOOK_BYTES) return fail("TOO_LARGE", "That notebook is larger than 5 MB, so I will not open it.");
  let nb;
  try {
    nb = JSON.parse(text);
  } catch {
    return fail("NOT_A_NOTEBOOK", "That file is not valid JSON, so it is not a notebook.");
  }
  if (!nb || typeof nb !== "object" || !Array.isArray(nb.cells) || typeof nb.nbformat !== "number" || nb.cells.some((cell) => !cell || typeof cell.cell_type !== "string"))
    return fail("NOT_A_NOTEBOOK", "That JSON is not shaped like a notebook.");
  const indent = String(text).match(/^\{\r?\n([ \t]+)"/)?.[1] ?? " ";
  return { ok: true, nb, indent, trailingNewline: String(text).endsWith("\n") };
}

export function serializeNotebook({ nb, indent, trailingNewline }) {
  return `${JSON.stringify(nb, null, indent)}${trailingNewline ? "\n" : ""}`;
}

const sourceText = (cell) => (Array.isArray(cell.source) ? cell.source.join("") : String(cell.source ?? ""));

/** The nbformat way to store source: lines that keep their newline, with no empty last element. */
function toLines(text) {
  const lines = String(text).split("\n");
  return lines.map((line, index) => (index < lines.length - 1 ? `${line}\n` : line)).filter((line, index, all) => !(index === all.length - 1 && line === ""));
}

/** A new source in the same shape the cell already used: a list of lines, or one string. */
function sourceLike(cell, text) {
  return !Array.isArray(cell.source) && typeof cell.source === "string" ? String(text) : toLines(text);
}

/** Outputs as one line each, never the data: no base64, no long streams. */
function describeOutput(output) {
  if (output.output_type === "stream") {
    const text = Array.isArray(output.text) ? output.text.join("") : String(output.text ?? "");
    const first = text.split("\n")[0].slice(0, 80);
    return `stream ${output.name ?? ""}: ${JSON.stringify(first)} (${text.length} chars)`.replace("  ", " ");
  }
  if (output.output_type === "error") return `error ${output.ename ?? ""}: ${String(output.evalue ?? "").slice(0, 80)}`;
  const parts = Object.entries(output.data ?? {}).map(([mime, value]) => {
    const size = Array.isArray(value) ? value.join("").length : typeof value === "string" ? value.length : JSON.stringify(value).length;
    return /^image\//.test(mime) ? `${mime} ${Math.max(1, Math.round((size * 3) / 4 / 1024))} KB` : `${mime} ${size} chars`;
  });
  return `${output.output_type ?? "output"}: ${parts.join(", ") || "empty"}`;
}

/** Cells as `# [n] code` headings with their source and a one-line summary of each output. */
export function readCells(nb, { cell = null } = {}) {
  if (cell !== null && (!Number.isInteger(cell) || cell < 1 || cell > nb.cells.length)) return fail("NO_SUCH_CELL", `There is no cell ${cell}; this notebook has ${nb.cells.length}.`);
  const indexes = cell === null ? nb.cells.map((_, index) => index) : [cell - 1];
  const blocks = indexes.map((index) => {
    const entry = nb.cells[index];
    const outputs = Array.isArray(entry.outputs) ? entry.outputs.map((output) => `  output: ${describeOutput(output)}`) : [];
    return [`# [${index + 1}] ${entry.cell_type}`, sourceText(entry).slice(0, MAX_SOURCE_PREVIEW), ...outputs].join("\n");
  });
  return { ok: true, cells: nb.cells.length, text: blocks.join("\n\n") };
}

function checkIndex(nb, cell, allowEnd = false) {
  const max = nb.cells.length + (allowEnd ? 1 : 0);
  return Number.isInteger(cell) && cell >= 1 && cell <= max ? null : fail("NO_SUCH_CELL", `There is no cell ${cell}; this notebook has ${nb.cells.length}.`);
}

/** Replace one cell's source and nothing else, unless outputs are explicitly asked to be cleared. */
export function editCell(nb, { cell, source, clearOutputs = false }) {
  const bad = checkIndex(nb, cell);
  if (bad) return bad;
  const target = nb.cells[cell - 1];
  target.source = sourceLike(target, String(source));
  if (clearOutputs && "outputs" in target) {
    target.outputs = [];
    if ("execution_count" in target) target.execution_count = null;
  }
  return { ok: true };
}

export function insertCell(nb, { index, source, kind = "code" }) {
  const bad = checkIndex(nb, index, true);
  if (bad) return bad;
  if (kind !== "code" && kind !== "markdown") return fail("BAD_ARGS", "kind is code or markdown.");
  const lines = toLines(source);
  const fresh = kind === "code" ? { cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: lines } : { cell_type: "markdown", metadata: {}, source: lines };
  // Notebooks from nbformat 4.5 give every cell an id; a new cell gets one too, so the file stays valid.
  if (nb.cells.some((cell) => typeof cell.id === "string")) fresh.id = randomBytes(4).toString("hex");
  nb.cells.splice(index - 1, 0, fresh);
  return { ok: true };
}

export function deleteCell(nb, { index }) {
  const bad = checkIndex(nb, index);
  if (bad) return bad;
  nb.cells.splice(index - 1, 1);
  return { ok: true };
}

/**
 * Notebook operations over a file. `readFile`/`writeFile` are injected, so every refusal is tested
 * without a disk; a notebook that cannot be parsed is never written back.
 */
export function createNotebooks({ readFile, writeFile }) {
  function load(file) {
    let text;
    try {
      text = readFile(file);
    } catch {
      return fail("NOT_FOUND", "That notebook does not exist.");
    }
    return parseNotebook(text);
  }
  const change = (file, apply) => {
    const loaded = load(file);
    if (!loaded.ok) return loaded;
    const done = apply(loaded.nb);
    if (!done.ok) return done;
    writeFile(file, serializeNotebook(loaded));
    return { ok: true, cells: loaded.nb.cells.length };
  };
  return {
    read(file, options = {}) {
      const loaded = load(file);
      return loaded.ok ? readCells(loaded.nb, options) : loaded;
    },
    edit: (file, options) => change(file, (nb) => editCell(nb, options)),
    insert: (file, options) => change(file, (nb) => insertCell(nb, options)),
    delete: (file, options) => change(file, (nb) => deleteCell(nb, options)),
  };
}
