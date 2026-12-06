# Coding harness Phase 6: code intelligence and notebooks

Status: proposed 2026-12-06. Builds on Phases 1–5. Deliberately last, because it is the only phase that keeps a process alive between turns.

## Decisions

| Question | Decision |
| --- | --- |
| Is LSP on by default | No. `SPECTRA_CODE_LSP=1` turns it on. One core and 5.8 GB shared with the bot make an always-on language server a decision, not a default. |
| How many servers run | One, for the session's language, spawned on the first symbol request and killed after ten idle minutes or when the session closes. |
| Which languages | TypeScript/JavaScript (`typescript-language-server`), Python (`pyright-langserver` or `pylsp`), Go (`gopls`), Rust (`rust-analyzer`) — each only when its manifest and its binary are both present. |
| What the model gets | `lsp_definition`, `lsp_references`, `lsp_hover`, `lsp_symbols`, `lsp_diagnostics`. All read-only, so `plan` mode may use them. |
| What happens with no server | The tools are not offered at all. A tool that always fails is worse than an absent one, and `grep` still works. |
| How diagnostics reach the model | After an edit, push diagnostics for that file into the tool result, top ten, as text. Never as a blocked action: a type error is information. |
| Notebooks | `.ipynb` read and edited as cells, with outputs preserved byte-for-byte unless asked otherwise. Bounded at 5 MB; larger files are refused rather than truncated, because a truncated notebook is a corrupt one. |

## Why a language server at all

`grep` finds a string; it does not know that `add` in `math.js` is the `add` being called from `math.test.js` after a rename, and it cannot answer "where is this actually used" in a monorepo without noise. Symbol-level navigation is the one capability that changes how confident a model can be before editing.

The cost is real: a TypeScript language server is 150–300 MB resident and will compete with the bot on one core. Hence: opt-in, one at a time, idle timeout, and never on a machine that has not said yes.

## The client

`lib/spectra/coding/lsp/client.js` speaks JSON-RPC 2.0 over stdio with `Content-Length` framing:

- Request ids are monotonic; every request has a 10-second timeout and resolves to `{ ok: false, code: "LSP_TIMEOUT" }`.
- Messages above 8 MB are refused, not buffered.
- One `initialize` per process with `rootUri` and minimal capabilities, then `initialized`.
- `textDocument/didOpen` lazy on first touch of a file; `didChange` after an edit (full text, not incremental, because full sync cannot desync).
- `publishDiagnostics` notifications are stored per file, capped at 100 entries.
- Shutdown is `shutdown` then `exit`, with a `SIGKILL` after 2 seconds.

## Tools

| Tool | Returns |
| --- | --- |
| `lsp_definition` | Path and line of each definition for a position. |
| `lsp_references` | Path and line of each reference, capped at 50. |
| `lsp_hover` | Type signature and doc comment as plain text, capped at 1 000 characters. |
| `lsp_symbols` | Document or workspace symbols, capped at 100. |
| `lsp_diagnostics` | Errors and warnings for a file, top ten as `line: severity: message`. |

Positions are 1-based in the tool interface and converted to the protocol's 0-based positions, because a model counting from zero and a human counting from one disagree by exactly one line and never notice.

## Notebooks

`notebook_read({ path, cell? })` returns each cell as `# [n] code|markdown` plus its source; outputs are summarised (first line, length) and never inlined as base64.

`notebook_edit({ path, cell, source })` replaces one cell's source and leaves every output and the notebook metadata untouched. `notebook_insert({ path, index, source, kind })` and `notebook_delete({ path, index })` do the obvious thing. All of them validate the JSON, keep `nbformat`/`nbformat_minor` intact, and refuse a file whose structure is not a notebook with `NOT_A_NOTEBOOK`.

Clearing outputs is a separate, explicit flag (`clearOutputs: true`) — an agent that silently drops results is an agent that loses work.

## Commands and config

| Command | Does |
| --- | --- |
| `/code lsp` | Whether it is enabled, which server, how long it has been idle. |
| `/code lsp restart` | Kills and forgets the server; the next symbol request spawns a new one. |

`code.json` may name a server override per language, for a project that needs `--config` flags. The binary must already be on `PATH`; nothing is installed at runtime.

## Left out

Installing language servers. Code actions, rename, format-on-save through LSP (hooks do formatting). Multiple servers at once. Workspace-wide indexing ahead of time. Notebook execution — reading and editing cells, never running them.
