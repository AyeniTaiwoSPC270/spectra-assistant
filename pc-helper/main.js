#!/usr/bin/env node
// Run on the Windows PC: node pc-helper/main.js
// SPECTRA_PC_TOKEN (required) is the shared secret; SPECTRA_PC_HOST is where to listen (your Tailscale address
// is best, 127.0.0.1 by default); SPECTRA_PC_PORT defaults to 3997; SPECTRA_PC_APPS is a comma list of the
// programs she may open (a default list is used when it is not set).
import { createPcHelper } from "./helper.js";
import { createWindowsIndicator } from "./indicator.js";
import { DEFAULT_APPS, createWindowsExec } from "./windows.js";

const token = process.env.SPECTRA_PC_TOKEN;
if (!token || token.length < 24) {
  console.error("Set SPECTRA_PC_TOKEN to a long random secret (at least 24 characters), then run this again.");
  process.exit(1);
}
const host = process.env.SPECTRA_PC_HOST || "127.0.0.1";
const port = Number(process.env.SPECTRA_PC_PORT) || 3997;
const apps = process.env.SPECTRA_PC_APPS ? process.env.SPECTRA_PC_APPS.split(",").map((app) => app.trim().toLowerCase()).filter(Boolean) : DEFAULT_APPS;

const helper = createPcHelper({
  token,
  exec: createWindowsExec({ apps }),
  indicator: createWindowsIndicator({ port, token, host }),
  log: (line) => console.log(`[spectra-pc] ${line}`),
});
await helper.listen(port, host);
console.log(`Spectra PC helper listening on ${host}:${port}. Nothing happens until a session is started. Apps she may open: ${apps.join(", ")}.`);

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => void helper.close().then(() => process.exit(0)));
