# Coding harness Phase 6 (code intelligence and notebooks) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Symbol-level navigation when a language server is present and allowed, and safe cell-level editing of notebooks — without turning a 1-core VM into an editor.

**Architecture:** A JSON-RPC client over stdio (`lsp/client.js`), a lifecycle owner that spawns at most one server (`lsp/servers.js`), and five read-only tools (`lsp/tools.js`) offered only when `SPECTRA_CODE_LSP=1` and a server binary exists. Notebooks are a separate pure module that edits cells and never touches outputs.

Spec: `docs/superpowers/specs/2026-12-06-spectra-coding-harness-phase-6-code-intelligence-design.md`. Requires Phase 1.

---

### Task 1: The JSON-RPC client

**Files:**
- Create: `lib/spectra/coding/lsp/client.js`
- Create: `tests/helpers/lspStub.js`
- Test: `tests/codeLspClient.test.js`

- [ ] **Step 1: Write the stub server**

`tests/helpers/lspStub.js` is a Node script that reads `Content-Length` frames from stdin and answers:

- `initialize` → `{ capabilities: { definitionProvider: true } }`
- `textDocument/definition` → `[{ uri: "file:///repo/a.js", range: { start: { line: 4, character: 0 } } }]`
- `textDocument/references` → two locations
- `textDocument/hover` → `{ contents: "function add(a, b): number" }`
- `shutdown` → null, then exits
- it sends `textDocument/publishDiagnostics` for `a.js` once after `initialized`
- an unknown method → JSON-RPC error `-32601`

- [ ] **Step 2: Write the failing test**

Start the stub with `createLspClient({ command: process.execPath, args: [stubPath], rootUri })` and assert: `initialize` resolves with capabilities; `definition("a.js", 5)` returns `{ path: "a.js", line: 5 }` (protocol line 4 + 1); `hover` returns the signature text; diagnostics for `a.js` arrive after `didOpen`; an unknown method returns `{ ok: false, code: "LSP_ERROR" }`; a request to a dead process returns `LSP_CLOSED` rather than hanging; and `close()` resolves and the child exits.

- [ ] **Step 3: Implement**

```js
export function createLspClient({ command, args = [], rootUri, spawnImpl, timeoutMs = 10_000, maxBytes = 8 * 1024 * 1024 }) {
  // Child process, frame parser, id counter, pending map, diagnostics map.
  // read(): accumulate Buffer, split on \r\n\r\n, parse Content-Length, guard maxBytes.
  // request(method, params): send with an id, resolve on a matching message or timeout.
  // notify(method, params): send without an id.
  // on("textDocument/publishDiagnostics", ...) stores by uri, capped at 100.
  return { initialize, didOpen, didChange, definition, references, hover, symbols, diagnostics, close };
}
```

`spawnImpl` is injectable so the lifecycle test in Task 2 needs no real process. Framing must tolerate a header split across chunks — that is the bug every hand-written LSP client ships once.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/codeLspClient.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/spectra/coding/lsp/client.js tests/helpers/lspStub.js tests/codeLspClient.test.js
git commit -m "feat(code): speak LSP over stdio with framing, timeouts and diagnostics"
```

---

### Task 2: Server lifecycle and detection

**Files:**
- Create: `lib/spectra/coding/lsp/servers.js`
- Test: `tests/codeLspServers.test.js`

- [ ] **Step 1: Write the failing test**

Assert, with injected `exists`/`spawnImpl`/`clock`:

- `detect({ files, which })` returns `typescript` only when a `tsconfig.json` or `package.json` with `typescript` and the binary both exist; `none` when the binary is missing even though the manifest is there.
- `createServerManager({ enabled: false })` returns `{ available: false }` and never spawns.
- With `enabled: true`, the first `ensure()` spawns once; a second `ensure()` reuses it; after `idleMs` with no use, `sweep()` closes it and the next `ensure()` spawns a new one.
- `close()` on a manager that never spawned is a no-op.

- [ ] **Step 2: Implement**

`detect` maps manifests to `{ language, command, args }`:
`typescript-language-server --stdio`, `pyright-langserver --stdio`, `gopls`, `rust-analyzer`.
`createServerManager` keeps `{ client, lastUsed }`, exposes `available`, `ensure()`, `sweep()`, `status()`, `close()`.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeLspServers.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/lsp/servers.js tests/codeLspServers.test.js
git commit -m "feat(code): one language server, on demand, with an idle timeout"
```

---

### Task 3: The symbol tools

**Files:**
- Create: `lib/spectra/coding/lsp/tools.js`
- Test: `tests/codeLspTools.test.js`

- [ ] **Step 1: Write the failing test**

With a fake manager and fake client, assert: `lsp_definition({ path, line })` converts the 1-based line to 0-based and back, returning `{ path, line }` list; `lsp_references` caps at 50; `lsp_hover` caps at 1 000 characters; `lsp_diagnostics` returns `line: severity: message`, top ten; every tool respects `resolveInside` (a `../` path is refused); and when `manager.available` is false the tool returns `LSP_OFF`.

- [ ] **Step 2: Implement**

`createLspTools({ root, manager, resolveInside })` returns `{ definitions, run }` with the five tools and their JSON schemas, each document path checked by `resolveInside` and each call going through `manager.ensure()`.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeLspTools.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/lsp/tools.js tests/codeLspTools.test.js
git commit -m "feat(code): add definition, references, hover, symbols and diagnostics tools"
```

---

### Task 4: Notebooks

**Files:**
- Create: `lib/spectra/coding/notebook.js`
- Test: `tests/codeNotebook.test.js`

- [ ] **Step 1: Write the failing test**

Build a two-cell notebook fixture with one output. Assert:

- `readNotebook` lists both cells with `# [1] code` headings and summarises the output without base64.
- `editCell` changes only cell 2's source; the output object and `metadata` are byte-identical afterwards.
- `insertCell` and `deleteCell` keep `nbformat`/`nbformat_minor` and renumber nothing.
- `clearOutputs` empties outputs only when asked.
- A file over 5 MB returns `TOO_LARGE`; valid JSON that is not a notebook returns `NOT_A_NOTEBOOK`; a cell index out of range returns `NO_SUCH_CELL`.

- [ ] **Step 2: Implement**

Pure functions over parsed JSON plus `readFile`/`writeFile` injected: `readNotebook`, `editCell`, `insertCell`, `deleteCell`. Outputs are summarised as `stream[0..80] n chars` or `image/png 12 KB` — never the data.

- [ ] **Step 3: Run the tests**

Run: `node --test tests/codeNotebook.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/spectra/coding/notebook.js tests/codeNotebook.test.js
git commit -m "feat(code): read and edit notebook cells without touching outputs"
```

---

### Task 5: Wiring, config and commands

**Files:**
- Modify: `lib/spectra/coding/tools.js` (offer the LSP and notebook tools when available)
- Modify: `lib/spectra/coding/runner.js` (own the manager per run, close on end)
- Modify: `lib/spectra/commands.js` (`/code lsp`, `/code lsp restart`)
- Test: `tests/codeLspWiring.test.js`

- [ ] **Step 1: Implement**

`createCodingTools` accepts `lsp = null` and `notebook = false`; when `lsp` is present its five tools are added to `definitions` and `run`, and `TOOL_GROUPS.coding` grows the five names. The runner builds the manager only when `env.SPECTRA_CODE_LSP === "1"`, calls `sweep()` on every turn boundary, and `close()`s in `finally`.

- [ ] **Step 2: Test and run**

Assert: with `SPECTRA_CODE_LSP` unset the tools are absent and `run("lsp_definition")` returns `UNKNOWN_TOOL`; with it set and a fake manager they appear; the manager is closed when the session ends; `/code lsp` reports `off` without the env var and the server name with it.

Run: `node --test tests/codeLspWiring.test.js tests/codeTools.test.js`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add lib/spectra/coding/tools.js lib/spectra/coding/runner.js lib/spectra/toolGroups.js lib/spectra/commands.js tests/codeLspWiring.test.js
git commit -m "feat(code): offer code intelligence only when it was switched on"
```

---

### Task 6: Docs and the final check

**Files:**
- Modify: `docs/CODE_HARNESS.md`
- Modify: `.env.example` (`SPECTRA_CODE_LSP`)

- [ ] **Step 1: Document it**

Add "Code intelligence" (off by default, `SPECTRA_CODE_LSP=1`, which binaries, one server, idle timeout, and the honest note that it costs 150–300 MB and shares one core with the bot) and "Notebooks" (cells by index, outputs preserved, `clearOutputs` explicit, 5 MB cap).

- [ ] **Step 2: Run everything**

Run: `node --test`
Expected: PASS.

Run: `npx eslint lib/spectra/coding`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add docs/CODE_HARNESS.md .env.example
git commit -m "docs: describe code intelligence and notebook editing"
```

## Done when

- With `SPECTRA_CODE_LSP` unset, no language server process exists and the symbol tools are not offered.
- With it set and `typescript-language-server` installed, `lsp_definition` answers from a real repo, and the process is gone ten minutes after the last call.
- Editing a notebook cell leaves every output and the metadata untouched, byte for byte.
