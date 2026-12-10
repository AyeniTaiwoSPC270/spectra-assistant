# Spectra PC helper

A small program you run on your own Windows PC so Spectra can use it, only when you allow it.

## What it can do

Inside a session you start: open a program from a short list, type, press a few named keys (Enter, Tab, Esc, arrows, copy, paste, undo and so on), click, and scroll.

## What it will never do

- Anything until a session is started. A small always-on-top window says "Spectra is using this PC" and has a **Stop** button. A session also ends by itself after 15 minutes of no activity.
- Pay, enter passwords, or touch banking and password apps, even if asked and approved.
- Type or click while a shell (PowerShell, Command Prompt, Windows Terminal, WSL), a password manager or a bank is the window in front.
- Open anything that is not on the list (no shells, no paths).
- Send, delete, install, uninstall or change settings without your yes, asked again every time.

It never keeps what was typed. It keeps only which kind of step ran, and when.

## Set up

1. Install Node 20 or newer. Use this repository's folder on the PC (the helper reuses `lib/spectra/deviceSession.js`).
2. Pick a long random secret and set it, along with where to listen. Use your Tailscale address so only your own devices can reach it:

   ```powershell
   $env:SPECTRA_PC_TOKEN = "<a long random secret, at least 24 characters>"
   $env:SPECTRA_PC_HOST  = "<this PC's Tailscale address>"
   node pc-helper/main.js
   ```

3. On the server, set `SPECTRA_PC_URL=http://<the same address>:3997` and `SPECTRA_PC_TOKEN=<the same secret>`, then restart Spectra.

Do not listen on a public address. The token is a second lock, not a replacement for the private network.

`SPECTRA_PC_APPS` (comma separated, for example `notepad,calc,msedge`) replaces the default list of programs she may open.
