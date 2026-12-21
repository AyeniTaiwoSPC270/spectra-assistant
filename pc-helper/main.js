#!/usr/bin/env node
// Run on the Windows PC: node pc-helper/main.js
// SPECTRA_PC_TOKEN (required) is the shared secret; SPECTRA_PC_HOST is where to listen (your Tailscale address
// is best, 127.0.0.1 by default); SPECTRA_PC_PORT defaults to 3997; SPECTRA_PC_APPS is a comma list of the
// programs she may open (a default list is used when it is not set).
import { fileURLToPath } from "node:url";
import { createPcHelper } from "./helper.js";
import { createWindowsIndicator } from "./indicator.js";
import { createPcLinkClient } from "./link.js";
import { createOcr } from "./ocr.js";
import { DEFAULT_APPS, createWindowsExec } from "./windows.js";

/** Windows called directly (fast, nothing to hang) when koffi is installed; PowerShell steps otherwise. */
async function chooseExec(apps) {
  if (process.env.SPECTRA_PC_NATIVE === "0") return { exec: createWindowsExec({ apps }), backend: "PowerShell (SPECTRA_PC_NATIVE=0)" };
  try {
    const { createNativeExec } = await import("./native-windows.js");
    return { exec: createNativeExec({ apps }), backend: "native Windows calls" };
  } catch (error) {
    console.error(`Native Windows calls are not available (${String(error?.message).slice(0, 120)}). Run "npm install" inside the pc-helper folder to get them. Using PowerShell instead, which is slower.`);
    return { exec: createWindowsExec({ apps }), backend: "PowerShell (fallback)" };
  }
}

const token = process.env.SPECTRA_PC_TOKEN;
if (!token || token.length < 24) {
  console.error("Set SPECTRA_PC_TOKEN to a long random secret (at least 24 characters), then run this again.");
  process.exit(1);
}
const host = process.env.SPECTRA_PC_HOST || "127.0.0.1";
const port = Number(process.env.SPECTRA_PC_PORT) || 3997;
const apps = process.env.SPECTRA_PC_APPS ? process.env.SPECTRA_PC_APPS.split(",").map((app) => app.trim().toLowerCase()).filter(Boolean) : DEFAULT_APPS;

const { exec, backend } = await chooseExec(apps);
const helper = createPcHelper({
  token,
  exec,
  indicator: createWindowsIndicator({ port, token, host }),
  log: (line) => console.log(`[spectra-pc] ${line}`),
});
await helper.listen(port, host);
console.log(`Spectra PC helper listening on ${host}:${port}. Nothing happens until a session is started. Apps she may open: ${apps.join(", ")}. Input and screen: ${backend}.`);

// SPECTRA_PC_LINK_URL (for example ws://100.x.y.z:3996) makes the helper dial the server, so Spectra can look at
// the screen and act one step at a time. Without it only the older step-by-step HTTP control works.
const linkUrl = process.env.SPECTRA_PC_LINK_URL;
if (linkUrl && typeof WebSocket === "undefined") {
  console.error(`The screen link needs Node 22 or newer (this is Node ${process.versions.node}). Install Node 22, then run this again.`);
  await helper.close();
  process.exit(1);
}
const link = linkUrl ? createPcLinkClient({ url: linkUrl, token, helper, exec, ocr: createOcr({ cachePath: fileURLToPath(new URL("./.ocr-cache", import.meta.url)) }), log: (line) => console.log(`[spectra-pc] ${line}`) }) : null;
link?.start();
if (link) console.log(`Spectra PC helper is dialling ${linkUrl}.`);

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  link?.stop();
  void helper.close().then(() => process.exit(0));
});
