# Spectra Code: web preview (sub-project 2 of 6)

Date: 2026-12-14. Status: built on branch `feat/spectra-code-preview` (plan: `plans/2026-12-14-spectra-code-web-preview.md`); the live test with a real model is still the owner's to do.

Builds on `2026-12-13-spectra-code-chat-to-build-design.md` (sub-project 1, merged and deployed as `6093d1e`). The order of the six sub-projects is unchanged: 1 chat-to-build core (done), **2 web preview (this spec)**, 3 scripts/APIs/bots, 4 Android builds, 5 phone remote, 6 ship it.

## Why

The standalone tool can build a web project, but nobody can see it. The web window's Preview tab is a placeholder, and the agent cannot start a dev server: `run_command` is synchronous, waits for the command to exit, and kills it after at most 600 seconds, while a dev server never exits. Sub-project 2 gives the agent a way to start, watch and stop one preview server, and gives the owner a tab that shows it.

## Decisions made

| Question | Decision |
| --- | --- |
| How the preview reaches the browser | Direct: the iframe points at the dev server's own `127.0.0.1` address. No proxy now; the manager is built so one can be added for sub-project 5 |
| What the agent may start | A dedicated `start_preview` tool, not a background flag on `run_command`. The agent never supplies a command |
| What the agent sees | Server-side only: dev-server output and the page's HTTP status. Browser-only runtime errors are not seen, and the docs say so |
| What can be previewed | Projects with a `dev` script, plus plain HTML folders served by a built-in static server. Backends and bots are sub-project 3 |

## 1. The preview manager and the agent's tools

New engine module `packages/engine/src/preview/manager.js` with a helper `preview/staticServer.js`. Both import only `node:*` and engine files, so the existing boundary test still holds.

**What it runs.** The agent never names a command. The manager decides:

- `package.json` has a `dev` script: run `npm run dev` and pass the host and port the framework expects. A script containing `vite` gets `-- --host 127.0.0.1 --port <P> --strictPort`; one containing `next` gets `-- -H 127.0.0.1 -p <P>`; any other script gets `HOST=127.0.0.1` and `PORT=<P>` in the environment.
- No `package.json` (or no `dev` script) but an `index.html` exists: serve the project folder with the built-in static server (`node:http`, bound to `127.0.0.1`, paths confined to the project folder and refused for secret files, `cache-control: no-store`).
- Neither: refuse with a plain reason.

**Port and readiness.** Ask the OS for a free port, start the process, then poll `http://127.0.0.1:<P>/` for up to 30 seconds. Any HTTP response counts as answering. `ready: true` only when something answers; otherwise `ready: false` with the log tail. A start that never answers is left up for 10 more seconds and then stopped, so a failed start leaves nothing running.

**Output.** A ring buffer of the last 200 lines (capped in bytes), shared by the tools and the UI.

**Lifecycle.** At most one preview per session; `start_preview` again restarts it. It stops when the session closes, on Ctrl-C and on process exit, and when the owner presses Stop. The whole process tree is killed (`taskkill /T /F` on Windows, a negative-pid signal on Linux and Mac). Two sessions on one machine get different ports.

**Tools offered to the agent:**

| Tool | Returns |
| --- | --- |
| `start_preview` | `{ ok, url, kind: "dev-script" \| "static", ready, log }` where `log` is the first seconds of output |
| `preview_status` | `{ running, ready, url, httpStatus, log }` with the last 40 lines. This is how the agent sees compile errors |
| `stop_preview` | `{ ok }` |

**Permissions.** `start_preview` falls under the existing rule for tools that are "as consequential as a command": it asks in `manual` and `acceptEdits`, runs in `auto`, and is refused in `plan`. "Always this session" makes it one click. `preview_status` and `stop_preview` need no approval (they only look or stop). It never installs anything: `npm install` stays a normal `run_command`, so installs keep asking and keep the 10-minute cap. If dependencies are missing, the result says so and says to install first.

**Where the tools exist.** Only the standalone driver creates a manager and passes it to the loop. The server-bound harness does not, so the live server cannot start background processes.

## 2. What the owner sees

**Events.** The manager appends a `preview` event to the session log when its state changes (`starting`, `ready`, `failed`, `stopped`), carrying the URL and a one-line reason. The web `/api/state` gains a `preview` field so a refreshed page finds a running preview.

**Web Preview tab** replaces the placeholder:

- A bar with a status dot, the URL, Reload, Open in a new tab, Stop, and a Logs toggle.
- The page in an iframe at `http://127.0.0.1:<port>`, with a `sandbox` attribute (scripts, same-origin of its own origin, forms, popups; no top navigation).
- When a preview becomes ready the window switches to the tab and the chat shows "preview running at ...".
- On failure the iframe is replaced by the reason and the last log lines.
- Logs show the last 200 lines, inserted as text, never HTML.

**Isolation, stated honestly.** The previewed app is model-written code running in the owner's browser on a different port, so it is a different origin from the control window: it cannot read that page, and its calls to the control API are refused (wrong Origin, no token). It can still reach other local services, as any dev server can.

**Terminal.** Prints `· preview ready: http://127.0.0.1:5173`; a `/preview` command shows the URL and recent logs, and `/preview stop` stops it. It does not open a browser.

**Interview guide.** One new instruction: for a web app, after the build check passes, start the preview and report what `preview_status` says. "Verified" keeps its meaning (a build or test command passed after the last change). A running preview is a weaker, separate fact (the server answers) and is worded that way.

## 3. Failure cases and testing

| Failure | What happens |
| --- | --- |
| Port taken, or the dev server crashes | `ready: false` with the log tail; no retry loop |
| Dependencies not installed | The log shows it; the result says to run the install first |
| Starts but nothing answers in 30 s | Reported not ready with the log; stopped after 10 more seconds |
| The process dies later | The next `preview_status` says so; the window's dot turns to failed |

**Tests (no network, no real browser):**

- Manager with a fake process and fake HTTP: command detection for Vite, Next, an unknown script and plain HTML; readiness polling; the log ring buffer; restart; stop.
- Static server over real HTTP: serves a file, refuses `../`, refuses `.env`.
- A real process: a tiny `server.js` listening on the given `PORT` is started as a project's `dev` script; the test checks `ready`, reads the status, stops it, and checks the port is closed and the process tree gone. Runs on Windows and on the Linux server.
- Driver: tools offered to the standalone driver and not to the server harness; `plan` mode refuses `start_preview`; closing the session stops the preview.
- Web server: the `preview` field in `/api/state` and its events over SSE.
- Manual, by the owner: the live test with a real model (build a landing page, see it in the tab, ask for a change, watch it update).

## Out of scope

A proxy, anything that reads browser-side errors, backends and bots (sub-project 3), Android (4), the phone remote (5), opening a browser automatically, and more than one preview per session.

## Open items, as settled in the plan

- Other frameworks' port flags: only Vite and Next get explicit flags; everything else gets `HOST` and `PORT` in the environment. No third case was added.
- The iframe sandbox attribute (`allow-scripts allow-same-origin allow-forms allow-popups`) is still to be tuned once a real Vite app has been seen running in it (the owner's live test).
- Refinement: a project that declares dependencies but has no `node_modules` is refused before starting (`DEPS_MISSING`) instead of starting and showing the log.
- Observed on the owner's Windows machine: `npm` alone takes about 11 seconds to start, so the 30-second readiness limit leaves less room than expected for a slow first start. Watch this in the live test.
