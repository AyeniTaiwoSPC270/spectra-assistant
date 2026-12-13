# Spectra Code: chat-to-build (sub-project 1 of 6)

Date: 2026-12-13. Status: design approved in conversation, spec awaiting owner review.

## Why

The Code tab in the app is a task runner for repositories that already exist. You pick a
folder, fill in a one-shot goal box and watch. It cannot start a project from an idea, the agent
cannot ask questions (there is no ask-the-user tool, only "allow this command?"), and nothing
shows you what was built. The goal is to open-source a tool like Claude Code or Lovable for the
owner: type an idea, answer a few questions, approve a plan, watch it get built.

This is sub-project 1 of 6. The order, agreed with the owner:

1. **Chat-to-build core** (this spec): standalone engine, upgraded CLI, local web UI, `ask_user`,
   plan-then-build, bring-your-own-key model route.
2. Web preview: dev server in an iframe, Vite + React starter, build and console errors fed back.
3. Scripts, APIs and bots: run what was built and show the output.
4. Android builds: Gradle on the laptop, `adb install -r` to the phone as the preview.
5. Phone remote: the app's Code tab becomes a chat that watches, answers questions and approves.
6. Ship it: zip export, GitHub push, open-source cleanup (README, key setup, licence).

## Decisions made

| Question | Decision |
| --- | --- |
| Where apps are built | The laptop and the server, built laptop-first |
| Where the idea is typed | Desktop first (CLI and local web UI), phone later as a remote |
| Model | Bring your own key, any provider; a coding route separate from the chat models |
| What it can build | Everything, delivered in the order above |
| Desktop shell | Local web UI served by `spectra-code`, no Electron or Tauri in v1 |
| Terminal | Yes: an interactive CLI like Claude Code, same engine as the web UI |
| Project location | The current folder, like Claude Code |
| Vague idea behaviour | Short interview, then a plan, then build; small edits skip the interview |
| Needs the Spectra server? | No. One engine package, used standalone first, imported by the server later |

## 1. Engine boundary

The coding code in `lib/spectra/coding/` (about 3,400 lines) reaches into the rest of Spectra in
three places only: `shell.js` (command classification and the shell tool), `actions.js` (the
`audit` log) and `api/appCode.js` (`buildDiff`). It takes a SQLite `db` from its caller, and
`client.js` picks the model through Spectra's route table. The work is a relocation plus
four seams, not a rewrite.

```
packages/engine/        no imports from lib/spectra/*
  loop, tools, permissions, checkpoints, context, compact, session,
  approvals, patch, repoMap, lsp, ...
  seams passed in by the caller:
    store  sessions / events / todos   (SQLite file now, server DB later)
    audit  function(event)             (file log now, audit_log later)
    model  { complete(messages, tools) }   (BYO-key provider now, server route later)
    shell  classify + run              (moved into the package, it is small)
  new: ask_user, submit_plan, starter hints, first-run setup

apps/cli/               upgraded spectra-code
apps/web/               local web UI, started by `spectra-code --ui`
```

- The engine has its own `package.json`. A test fails if anything in it imports from `lib/spectra/*`.
- The standalone store is one SQLite file in `~/.spectra-code/`, with the same `code_*` schema as
  today, so the server can reuse the store code later.
- The live server keeps its own copy of the coding code untouched until a later step switches it to
  import the engine. Nothing on the deployed server changes in this sub-project.
- Existing harness tests move with the code. Behaviour recorded in the harness notes stays:
  hooks, MCP and a repo's `.spectra/code.json` overrides are off until switched on per repo;
  checkpoints are taken before the first write of a turn; `remember_note` keeps its name.

## 2. Questions, plan, starting a project

**`ask_user` tool.** The agent passes 1 to 4 questions, each with 2 to 4 options and a free-text
"other". The loop pauses the turn and emits a `question` event; every front end handles it (CLI
choice list, web option cards, later the phone). The answer returns to the model as the tool
result. An unanswered question stays pending in the store, so `--resume` re-asks it.

**When the interview happens.** The first message is classified (rules first, one cheap model call
if the rules are unsure):
- Build from scratch (empty folder or no project, message describes something to make): interview.
- Edit in an existing repo (bug, feature, refactor): no interview, runs directly.
- `--yolo`, or a message like "just build it": skip the interview and use defaults.

**The interview** is system-prompt behaviour, not a state machine. In plan mode with read-only
tools the agent asks 2 to 5 questions (stack, look and feel, key features, where data lives), then
calls `submit_plan`.

**The plan gate.** `submit_plan` carries a summary, the stack, the file list, the commands it will
run, and what "done" means (for example "`npm run build` passes and the dev server starts"). It
becomes a `plan` event with Approve, Edit (type changes and it revises) and Cancel. Writes and
installs are blocked until approval; approval switches the session to `acceptEdits`. Shell commands
outside the safe list still ask, as today.

**Scaffolding.** No template files to copy. After approval the agent writes the project with its
normal tools, guided by a small built-in starter-hints file per stack (Vite + React first, which
feeds sub-project 2).

**Honest reporting.** The "Done, unverified" rule carries over. A build session is not done until a
build or test command has passed after the last change, and the summary says so in plain words.

## 3. Front ends, setup, testing

**CLI.** `spectra-code` in any folder starts an interactive session. `--resume`, `--print "task"`
and `--mode` stay. Streaming output, compact tool lines (`edit src/App.tsx +12 -3`), a status line
with model, mode and tokens. Slash commands: `/mode`, `/undo`, `/diff`, `/plan`, `/model`,
`/resume`, `/help`. Approvals appear inline as Allow, Deny, or Always for this session. Ctrl-C
stops the turn; a second Ctrl-C exits. `spectra-code --ui` starts the web UI and opens the browser.

**Web UI.** A small HTTP server bound to `127.0.0.1` only, with a random per-run token in the URL so
other local pages cannot drive it. Plain HTML and JS, no build step. Left: chat with question,
plan and approval cards. Right: Files (tree and viewer), Diff, and a Preview tab that is an empty
placeholder until sub-project 2. Top: folder, model, mode. It subscribes to the same event stream
as the CLI, so two windows on one session both work.

**Setup and keys.** First run asks for a provider (Anthropic, OpenAI-compatible with a base URL, or
Ollama) and a key, then makes a one-token test call. Config lives in `~/.spectra-code/config.json`;
env vars such as `SPECTRA_CODE_API_KEY` override it. The file is mode 600 on Unix; on Windows it
relies on user-profile permissions and the docs say so. Keys never go into session logs, audit
entries or a project folder.

**Safety, carried over.** Everything is confined to the chosen folder. Hooks, MCP and per-repo
overrides stay off until switched on per repo. The shell deny-list is unchanged. Nothing runs
hidden or unattended. Docs state plainly that this is an assistant that can make mistakes.

**Testing.**
- Moved harness tests, plus new ones: `ask_user` pause and resume, the plan gate blocking writes
  before approval, the import-boundary rule, and a fake key never appearing in the store or log.
- A scripted fake model drives end-to-end tests: idea, questions, plan, approve, files written,
  build command passes, "verified". No network.
- One manual live test with the owner's real key: "build me a habit tracker" from an empty folder,
  in both the CLI and the web UI. Results reported as they are, including partial failures.

## Out of scope for this sub-project

Live preview, Android, the phone remote, GitHub push or zip export, any change to the deployed
server, Electron or Tauri packaging.

## Open items to settle in the plan, not here

- Exact package manager and workspace layout (npm workspaces vs plain folders).
- Which OpenAI-compatible tool-calling quirks need handling (OpenRouter and Ollama differ).
- Whether the web UI streams over SSE or WebSocket (SSE is the default unless a reason appears).
