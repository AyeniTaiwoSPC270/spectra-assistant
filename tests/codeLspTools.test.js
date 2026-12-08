import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveInside } from "../lib/spectra/coding/paths.js";
import { createLspTools, formatDiagnostics, languageIdFor, lspToolDefinitions } from "../lib/spectra/coding/lsp/tools.js";

function setup({ available = true, running = true, client: overrides = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-lsptools-"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "a.js"), "export const a = 1;\n");
  const calls = [];
  const client = {
    closed: false,
    didOpen: (input) => calls.push(["didOpen", input.path, input.languageId]),
    didChange: (input) => calls.push(["didChange", input.path]),
    definition: async (file, line, column) => (calls.push(["definition", file, line, column]), { ok: true, locations: [{ path: file, line }] }),
    references: async () => ({ ok: true, locations: Array.from({ length: 80 }, (_, index) => ({ path: "x.js", line: index + 1 })) }),
    hover: async () => ({ ok: true, text: "t".repeat(3_000) }),
    symbols: async () => ({ ok: true, symbols: Array.from({ length: 300 }, (_, index) => ({ name: `s${index}`, kind: 12, path: "a.js", line: 1 })) }),
    diagnostics: async () => ({
      ok: true,
      diagnostics: [
        ...Array.from({ length: 12 }, (_, index) => ({ line: 20 - index, severity: "warning", message: `warn ${index}` })),
        { line: 99, severity: "error", message: "late error" },
      ],
    }),
    ...overrides,
  };
  const manager = {
    available,
    ensure: async () => (available ? { ok: true, client } : { ok: false, code: "LSP_OFF" }),
    status: () => ({ running }),
  };
  const tools = createLspTools({ root: dir, manager, resolveInside });
  return { dir, tools, calls, client };
}
const done = ({ dir }) => rmSync(dir, { recursive: true, force: true });

test("a definition lookup passes the one-based position through and returns path and line", async () => {
  const ctx = setup();
  try {
    const found = await ctx.tools.run("lsp_definition", { path: "src/a.js", line: 7, column: 3 });
    assert.deepEqual(found, { ok: true, locations: [{ path: "src/a.js", line: 7 }] });
    assert.deepEqual(ctx.calls, [["didOpen", "src/a.js", "javascript"], ["definition", "src/a.js", 7, 3]]);
    await ctx.tools.run("lsp_definition", { path: "src/a.js", line: 8 });
    assert.equal(ctx.calls.filter(([name]) => name === "didOpen").length, 1, "a file is sent to the server once");
    assert.deepEqual(ctx.calls.at(-1), ["definition", "src/a.js", 8, 1], "the column defaults to 1");
  } finally {
    done(ctx);
  }
});

test("references stop at 50, hover at 1000 characters, symbols at 100", async () => {
  const ctx = setup();
  try {
    const refs = await ctx.tools.run("lsp_references", { path: "src/a.js", line: 1 });
    assert.equal(refs.locations.length, 50);
    assert.equal(refs.truncated, true);
    assert.ok((await ctx.tools.run("lsp_hover", { path: "src/a.js", line: 1 })).text.length <= 1_000);
    assert.equal((await ctx.tools.run("lsp_symbols", { path: "src/a.js" })).symbols.length, 100);
    assert.equal((await ctx.tools.run("lsp_symbols", { query: "s" })).symbols.length, 100);
  } finally {
    done(ctx);
  }
});

test("diagnostics come back as the first ten lines, errors first", async () => {
  const ctx = setup();
  try {
    const found = await ctx.tools.run("lsp_diagnostics", { path: "src/a.js" });
    assert.equal(found.diagnostics.length, 10);
    assert.equal(found.total, 13);
    assert.equal(found.diagnostics[0], "99: error: late error");
    assert.match(found.diagnostics[1], /^9: warning: warn 11$/);
  } finally {
    done(ctx);
  }
  assert.deepEqual(formatDiagnostics([{ line: 3, severity: "hint", message: "h" }, { line: 1, severity: "error", message: "e" }]), ["1: error: e", "3: hint: h"]);
});

test("a path outside the repository is refused before the server hears about it", async () => {
  const ctx = setup();
  try {
    for (const bad of ["../secret.js", "/etc/passwd", "config.env"]) {
      const answered = await ctx.tools.run("lsp_definition", { path: bad, line: 1 });
      assert.equal(answered.ok, false, bad);
    }
    assert.deepEqual(ctx.calls, [], "the server saw nothing");
    assert.equal((await ctx.tools.run("lsp_diagnostics", { path: "../x.js" })).ok, false);
    assert.equal((await ctx.tools.run("lsp_symbols", { path: "../x.js" })).ok, false);
  } finally {
    done(ctx);
  }
});

test("bad arguments, a missing file and a server that fails are each said plainly", async () => {
  const ctx = setup({ client: { definition: async () => ({ ok: false, code: "LSP_TIMEOUT" }) } });
  try {
    assert.equal((await ctx.tools.run("lsp_definition", { path: "src/a.js", line: 0 })).code, "BAD_ARGS");
    assert.equal((await ctx.tools.run("lsp_definition", { path: "src/missing.js", line: 1 })).code, "NOT_FOUND");
    const slow = await ctx.tools.run("lsp_definition", { path: "src/a.js", line: 1 });
    assert.equal(slow.code, "LSP_TIMEOUT");
    assert.match(slow.message, /did not answer in time/);
    assert.equal(ctx.tools.run("lsp_rename", {}).code, "UNKNOWN_TOOL");
  } finally {
    done(ctx);
  }
});

test("with no server available every tool answers LSP_OFF and none is offered", async () => {
  const ctx = setup({ available: false });
  try {
    assert.deepEqual(ctx.tools.definitions, []);
    for (const name of ctx.tools.names) assert.equal((await ctx.tools.run(name, { path: "src/a.js", line: 1 })).code, "LSP_OFF", name);
  } finally {
    done(ctx);
  }
  const on = setup();
  try {
    assert.deepEqual(on.tools.definitions.map((tool) => tool.function.name), ["lsp_definition", "lsp_references", "lsp_hover", "lsp_symbols", "lsp_diagnostics"]);
    for (const tool of lspToolDefinitions) assert.equal(tool.function.parameters.additionalProperties, false);
  } finally {
    done(on);
  }
});

test("after an edit a running server hears the new text and its diagnostics are returned, and a stopped one is left alone", async () => {
  const ctx = setup();
  try {
    const first = await ctx.tools.afterEdit({ relative: "src/a.js", text: "x" });
    assert.equal(first[0], "99: error: late error");
    assert.deepEqual(ctx.calls[0], ["didOpen", "src/a.js", "javascript"]);
    await ctx.tools.afterEdit({ relative: "src/a.js", text: "y" });
    assert.deepEqual(ctx.calls.at(-1), ["didChange", "src/a.js"]);
  } finally {
    done(ctx);
  }
  const idle = setup({ running: false });
  try {
    assert.deepEqual(await idle.tools.afterEdit({ relative: "src/a.js", text: "x" }), [], "an edit never starts a server");
    assert.deepEqual(idle.calls, []);
  } finally {
    done(idle);
  }
  const failing = setup({ client: { diagnostics: async () => { throw new Error("boom"); } } });
  try {
    assert.deepEqual(await failing.tools.afterEdit({ relative: "src/a.js", text: "x" }), [], "a failing server never fails the edit");
  } finally {
    done(failing);
  }
});

test("language ids come from the extension", () => {
  assert.equal(languageIdFor("a.ts"), "typescript");
  assert.equal(languageIdFor("x/y.py"), "python");
  assert.equal(languageIdFor("README"), "plaintext");
});
