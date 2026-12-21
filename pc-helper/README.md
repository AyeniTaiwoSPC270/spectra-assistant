# Spectra PC helper

A small program you run on your own Windows PC so Spectra can use it, only when you allow it.

## What it can do

Inside a session you start: open a program from a short list, type, press keys, click, double-click, right-click, drag, scroll, and click words it finds on the screen.

- **Keys.** Any ordinary shortcut (`ctrl+shift+t`, `alt+tab`, `f11`) and the window and screenshot ones (`win+up` maximise, `win+down` minimise, `win+left`/`win+right` snap, `win+d` desktop, `printscreen`, `win+printscreen` saves a screenshot to Pictures/Screenshots, `win+shift+s` snipping). Never `win+r`, `win+l`, `ctrl+alt+anything`, the task manager shortcuts or any other `win+` combination not listed. Shortcuts that close or quit (`alt+f4`, `ctrl+w`, `ctrl+q`) always ask, even in auto mode.
- **Finding words (`click_text`).** The helper reads the screen with tesseract.js on this PC and tells the server only where the words are, never what else it read. The first use downloads the English language data into `pc-helper/.ocr-cache` (about 4 MB) and takes a few seconds; the reader is let go after two idle minutes. Run `npm install` inside `pc-helper` once for it.
- **Looking before clicking.** The server marks the spot it is about to click on the screenshot and asks the model whether the mark is on the thing it meant. A wrong spot is corrected once; if the thing is not visible, nothing is clicked.

## What it will never do

- Anything until a session is started. A small always-on-top window says "Spectra is using this PC" and has a **Stop** button. A session also ends by itself after 15 minutes of no activity.
- Pay, enter passwords, or touch banking and password apps, even if asked and approved.
- Type or click while a shell (PowerShell, Command Prompt, Windows Terminal, WSL), a password manager or a bank is the window in front.
- Open anything that is not on the list (no shells, no paths).
- Send, delete, install, uninstall or change settings without your yes, asked again every time.

It never keeps what was typed. It keeps only which kind of step ran, and when.

## Set up

1. Install Node 22 or newer (the screen link uses the WebSocket built into Node 22). Use this repository's folder on the PC (the helper reuses `lib/spectra/deviceSession.js`).
2. Pick a long random secret and set it, along with where to listen. Use your Tailscale address so only your own devices can reach it:

   ```powershell
   $env:SPECTRA_PC_TOKEN = "<a long random secret, at least 24 characters>"
   $env:SPECTRA_PC_HOST  = "<this PC's Tailscale address>"
   node pc-helper/main.js
   ```

3. On the server, set `SPECTRA_PC_URL=http://<the same address>:3997` and `SPECTRA_PC_TOKEN=<the same secret>`, then restart Spectra.

Do not listen on a public address. The token is a second lock, not a replacement for the private network.

`SPECTRA_PC_APPS` (comma separated, for example `notepad,calc,msedge`) replaces the default list of programs she may open.

## Letting Spectra look at the screen (optional)

The older steps above work with nothing more than the token. To let Spectra look at the screen and work out the steps herself, the helper can dial the server:

1. On the server set `SPECTRA_PC_TOKEN` (the same secret), `SPECTRA_PC_LINK_PORT=3996`, and `SPECTRA_PC_LINK_HOST` to the server's Tailscale address, and `SPECTRA_ROUTE_VISION` to a model that takes images. Restart Spectra.
2. On the PC, also set `SPECTRA_PC_LINK_URL=ws://<the server's Tailscale address>:3996`, then run `node pc-helper/main.js`.

Do not expose the link port publicly: the token travels in the first message, so keep it on your private network or put it behind TLS.

What changes: a session still shows the small "Spectra is using this PC" window with a Stop button. While it is on, Spectra can take a screenshot and act one step at a time. Looking is free; clicking, typing and keys need your yes unless you turned on auto mode for a set time; send, delete, install and change-settings always need it. Payments, passwords, banks, shells and security prompts are never touched. If you move the mouse or type, she pauses.

She can misread the screen. Nothing here promises a task will be done right.

## Check it on your PC

Needs `SPECTRA_ROUTE_VISION` set to a model that takes images; without it she will say she cannot read the screen.

1. On the server: set the env from the section above, restart (`pm2 restart spectra --update-env`).
2. On the PC: `node pc-helper/main.js` with `SPECTRA_PC_LINK_URL` set. Expect the line "linked to the server".
3. Ask her: "open Notepad and write hello". Expect: the "Spectra is using this PC" window, a `needs_approval` for the first step, then Notepad opening after your yes. Confirm the click lands where the screenshot showed (checks DPI scaling).
4. Say "stop" mid-task. Expect the window to close at once.
5. Move the mouse during a task. Expect her to say she paused.
6. Turn on `pc_auto` for 5 minutes and ask for a Notepad task: no prompts for ordinary steps. Ask her to press Send in a mail window: it must still ask.
7. Bring a PowerShell window to the front mid-task. Expect a refusal.
8. Unplug the network on the PC and ask for a task. Expect "not connected (last seen N minutes ago)".
9. Say "stop" from WhatsApp mid-task (not through the model, just the word). Expect the PC to stop and her reply to say she stopped what she was doing on the PC.
10. Make an app hang during a step (or start a step and press Stop on the PC). Expect no stray click or typing after the session ends.
11. Approve a step from a web console on the same PC. Expect the task to carry on, not pause on every step.
12. Check whether the "Spectra is using this PC" window takes keyboard focus when a session starts. If it does, tell the controller: typing would go into it instead of the app.
13. Record what actually happened. If the vision route is unset, the first task must say she has no model that can read the screen.

Each approval takes a new chat message: she cannot be told yes in the same turn she asks.

## Native Windows calls (fast and steady)

By default the helper calls Windows directly instead of starting PowerShell for every step. Reading the front window, the idle time, the mouse and keyboard input and the screenshot take milliseconds instead of 1 to 14 seconds, and there is no child process that can hang. This is what makes her steps quick and keeps her from mistaking a slow call for you touching the PC.

One-time setup on the PC (it installs only the helper's own dependency, `koffi`, into `pc-helper/node_modules`; the server never needs it):

```powershell
cd "<this repository>\pc-helper"
npm install
```

The start-up line says which one is in use: `Input and screen: native Windows calls`. If `koffi` is missing it says so and falls back to PowerShell. `SPECTRA_PC_NATIVE=0` forces PowerShell.

After she opens a program she brings its window to the front, because Windows otherwise opens it behind whatever you were using and she would look at the wrong window.

### Credit

The approach (calling `user32` through `koffi`, `SendInput` packets with absolute virtual-desktop mouse positions, Unicode key packets for typing, and `GetLastInputInfo` tick counts to notice you) is adapted from [Open Skydive](https://github.com/Valen-Team/open-skydive), `desktop/windows.mjs`, which is licensed under the Apache License 2.0. `native-windows.js` is a rewrite for this helper, not a copy. `koffi` is MIT licensed.
