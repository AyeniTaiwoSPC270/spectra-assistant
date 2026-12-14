# Spectra Code

A chat-driven coding assistant that runs on your own computer with your own model key. You describe something, it asks a few questions, shows a plan, and builds it after you approve. It is an assistant that can make mistakes: read what it changes, and treat "verified" as meaning a check passed, not that the result is perfect.

It needs no Spectra server. It keeps its own sessions on your machine.

## Start it

In an empty folder (to build something new) or inside a project (to change it):

```
node bin/spectra-code.js                  # a terminal chat
node bin/spectra-code.js --ui             # the same, in a browser window on your computer
node bin/spectra-code.js --print "task"   # one task, then exit (the exit code is 1 if it failed)
node bin/spectra-code.js --resume 12      # continue session 12
node bin/spectra-code.js --mode acceptEdits
node bin/spectra-code.js --yolo           # build without the questions
```

You can pass a folder as the last argument. With `npm link` the command is just `spectra-code`.

The first run asks for a provider, a model and a key. `/setup` changes them later. The model question wants a model name (for example `claude-haiku-5-5`), not the key; a key typed there is refused.

The folder must already exist. Only `--legacy` or `--server` starts the old server-bound script; a leftover `SPECTRA_CODE_SERVER` setting does not.

**Windows:** commands run through Git Bash. Install Git for Windows; the tool finds `bash.exe` in its usual folders even when it is not on your PATH (or set `SPECTRA_SHELL_BIN` to a `bash.exe`). Without it no command can run, so nothing can be marked verified.

## Models: bring your own key

| Provider | What you give it |
| --- | --- |
| `anthropic` | an API key and a model name |
| `openai-compatible` | a key, a model name and a base URL: OpenAI, OpenRouter, LM Studio, or any server with `/chat/completions` |
| `ollama` | a model name; no key; uses `http://localhost:11434/v1` |

Settings live in `~/.spectra-code/config.json` (override the folder with `SPECTRA_CODE_HOME`). These environment variables win over the file: `SPECTRA_CODE_PROVIDER`, `SPECTRA_CODE_MODEL`, `SPECTRA_CODE_API_KEY`, `SPECTRA_CODE_BASE_URL`.

The key is stored in that file. On Mac and Linux the file is private to you. On Windows it relies on your user profile's permissions. The key is never written to session logs, the audit log, error messages or your project folder; a test checks that.

## How a build goes

1. In an **empty folder**, a message that sounds like building something starts the interview. The assistant asks 2 to 5 multiple-choice questions (stack, look and feel, key features, where data lives).
2. It shows a **plan**: the stack, the files, the commands, and what "done" means. You choose Approve, Edit (say what to change) or Cancel.
3. **Nothing is written or installed until you approve.** Until then every write is refused.
4. After approval it builds, then runs the project's build or test command and reports what it printed.

Small changes in an existing project skip the questions. `--yolo`, or a message such as "just build it", skips them too and uses sensible defaults.

**"Verified"** means a build or test command passed after the last change. **"Unverified"** means none did. A session is never described as working without a passing check.

## Modes and approvals

| Mode | Edits | Commands |
| --- | --- | --- |
| `manual` | asks | asks for anything that is not a plain read or test |
| `acceptEdits` | allowed | asks as above |
| `plan` | refused | plain reads only |
| `auto` | allowed | plain commands run; installs, `git push`, `rm -rf` and similar still ask |

An approval prompt takes `y`, `N` or `a` (always, for that action, for the rest of the session).

Always refused, in every mode: writes into `.git`, `node_modules` and `.spectra`; reading or writing `.env` files, SSH keys and `.git-credentials`; anything outside the project folder; the shell's own deny list.

## Terminal commands

`/help` `/mode [name]` `/plan` `/undo` `/diff` `/preview [stop]` `/model [name]` `/resume` `/setup` `/quit`. Ctrl-C stops the current turn; press it twice to leave.

`/undo` puts the files back as they were before the last turn. It needs a git repository with at least one commit.

## The browser window

`--ui` serves a page on `127.0.0.1` only, with a random token in its address so no other web page can drive it. It shows the chat (with the question, plan and approval cards), a file list and viewer, a diff, and a mode picker, and a Preview tab (see below).

## Preview

For a web project, the agent can start a preview so you can see what it built.

- **What it runs.** If `package.json` has a `dev` script, it runs `npm run dev` on a free port on this computer. If there is no such script but there is an `index.html`, it serves that folder with a small built-in server. The agent never chooses the command or the port.
- **It asks first.** In "Ask first" and "Edits allowed" modes you are asked before a preview starts ("Always this session" makes that one click). In Auto it just starts. Plan-only mode refuses it. Looking at the preview's status and stopping it never ask.
- **It never installs anything.** If the project's dependencies are missing, it says so and the agent runs the install command (which does ask) first.
- **Local only.** The preview listens on `127.0.0.1`. The Preview tab shows it in a sandboxed frame, with Reload, Open (in a new tab), Stop and Logs.
- **In the terminal** it prints `· preview ready: http://127.0.0.1:…`. `/preview` shows its state and last output; `/preview stop` stops it. It does not open a browser for you.
- **Stopping.** A preview stops when you press Stop, when the session ends, on Ctrl-C and when the program exits. The whole process tree is stopped, not only the first process.

What the preview does not tell you: "running" means the page answered, not that it is right. The agent sees dev-server output (compile errors) and the page's HTTP status, but not errors that happen only inside the browser, so a blank page caused by a script error in the page can look fine to it. "Verified" still means only that a build or test command passed after the last change.

## What it stores, and where

- `~/.spectra-code/config.json`: your settings and key.
- `~/.spectra-code/sessions.db`: sessions, events (file contents are never stored, only their sizes), checklists.
- `~/.spectra-code/audit.log`: one JSON line per tool call and session.
- Your project folder: only what it builds.

## Limits, stated plainly

- The preview covers projects with a `dev` script and plain HTML folders only, one preview per session. Backends, bots and Android apps are not previewed yet. It cannot see errors that only appear in the browser.
- The cost cap does not apply to your own key (the tool cannot price the calls). The step cap (120 by default) and the time cap (30 minutes) do.
- Language servers, hooks and MCP are off in this tool.
- It can be wrong. Read the diff before you rely on anything it wrote.
- It does not stop anyone from doing anything; it edits files in a folder you chose, on your instruction.

## Where this fits

The server-bound harness that Spectra runs for her own app is still available as `--legacy` (or `--server <url> --token <t>`); see `docs/CODE_HARNESS.md`. The standalone tool does not talk to it.
