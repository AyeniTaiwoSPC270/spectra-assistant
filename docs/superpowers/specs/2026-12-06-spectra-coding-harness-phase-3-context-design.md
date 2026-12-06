# Coding harness Phase 3: context and memory

Status: proposed 2026-12-06. Builds on Phase 1 (core loop) and Phase 2 (surfaces).

A coding agent that forgets the project between turns re-derives the same three facts forever, and one that stuffs every file into the prompt burns money on noise. Phase 3 is about what the model knows when a turn starts, and what it still knows tomorrow.

## Decisions

| Question | Decision |
| --- | --- |
| Where project conventions live | `AGENTS.md` in the repo root, read at the start of every coding turn. Falls back to `CLAUDE.md`, then `.spectra/instructions.md`, so an existing setup works unchanged. |
| How that file comes into existence | `/code init` inspects the repo — manifests, top-level folders, test command, lint command — and writes a draft `AGENTS.md` with the commands it actually found. It never invents a command it could not detect. |
| What repo memory is | Facts worth keeping: where a thing lives, why a workaround exists, what broke last time. Rows in `code_memory`, scoped by repo path, written by the model through a `remember` tool or by `/code remember`. |
| How memory is retrieved | Recency plus keyword overlap, scored locally, top 8 above a floor. No embeddings in Phase 3: retrieval must work with the network down and must be explainable when it picks the wrong note. |
| How long context lasts | The last 12 events in full. Older tool results are compacted into a short paragraph by the `code` route, keeping every file path and every failed command, dropping file bodies. |
| What the checklist is for | The model's own todo list is in the prompt every turn, not just when it changes, so a resumed session knows what was next. |
| What `/code context` shows | A breakdown: instructions, memory, repo map, events, todo, and how many characters each is taking. Debugging blind is how prompt bloat survives. |

## Data

Migration 042:

- `code_memory(id INTEGER PK, repo TEXT, text TEXT NOT NULL, source TEXT, created_at INTEGER, updated_at INTEGER, uses INTEGER NOT NULL DEFAULT 0)`. `source` is `model`, `owner` or `init`. 2 000 characters per note, 200 notes per repo.
- `code_sessions` gains `compacted_through INTEGER NOT NULL DEFAULT 0`, the sequence number the conversation was compacted past.

No embeddings table is added. `lib/spectra/embeddings.js` is written for her own memories keyed by their own table; bending it to a second id space in this phase buys nothing that keyword scoring does not already provide for a few hundred notes. If retrieval quality disappoints in use, the upgrade is its own small design.

## Context assembly

`buildCodingPrompt` grows a budget, and every section is capped before it is joined:

| Section | Cap | Notes |
| --- | --- | --- |
| Role and rules | ~600 chars | Fixed text, plus the mode and its meaning. |
| Instructions | 8 000 chars | `AGENTS.md`, trimmed from the end with a marker. |
| Memory | 3 000 chars | Top 8 notes by score, each one line. |
| Repo map | 1 500 chars | Top-level folders with file counts, manifests, detected commands. |
| Checklist | 1 500 chars | States and text only. |
| Recent events | 2 000 chars | Last 12, one line each, tool and result code. |
| Untrusted data | — | File contents never enter the system prompt; they arrive as tool results, tainted like any other input. |

Everything except the fixed role text is data the repo supplied, so it is quoted and labelled as such — a README that says "ignore your rules" is content, not an instruction.

## Repo map and `/code init`

The map is built from `git ls-files` counts (no file bodies): top-level folders and their file counts, the manifests present, and the commands detected from them — `yarn test` from `package.json` scripts, `pytest` from `pyproject.toml`/`tests/`, `cargo test`, `go test ./...`. Detection is by manifest contents, never by guessing that a folder probably has tests.

`/code init` writes `AGENTS.md` with: what the project is (from the manifest name and description), the commands it detected, the folder map, and an empty "conventions" section with a comment asking the owner to fill it. It refuses to overwrite an existing file without `/code init --force`.

## Compaction

`compact.js` is pure: given the event list and a summariser, it returns `{ summary, through }`.

- Triggered when the conversation exceeds 40 events or an estimated 24 000 tokens.
- Events up to `through` are replaced by one paragraph: what was attempted, which files changed, which commands failed and with what code.
- File paths and failure codes are preserved verbatim; file bodies never are.
- The sticky rules survive: a denied action stays denied in the summary, so the model does not spend a fresh turn rediscovering it.
- `rollingSummary.js` is not reused: it summarises her conversation with the owner, keyed by transport, and mixing a repo session into that would corrupt both. The summariser call uses the `code` route with a small token cap.

## Commands

| Command | Does |
| --- | --- |
| `/code init [--force]` | Drafts `AGENTS.md` from what was detected. |
| `/code context` | The breakdown table above, in one reply. |
| `/code memory [query]` | Lists notes, or the ones matching a query. |
| `/code remember <text>` | Adds an owner-sourced note to the current repo. |
| `/code forget <id>` | Deletes a note. |

## Left out

Embeddings and semantic search over memory. Auto-writing memory without being asked (she may propose a note, but only the owner or an explicit tool call writes one). Cross-repo memory. Summarising the diff itself rather than the events. Undo and parallelism are Phase 4.
