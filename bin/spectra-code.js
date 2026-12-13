#!/usr/bin/env node
// With --server, --legacy or SPECTRA_CODE_SERVER the old Spectra-server-bound script runs; everything else
// is the standalone tool, which needs no server and keeps its own sessions in ~/.spectra-code.
const argv = process.argv.slice(2);
const wantsServerScript = argv.includes("--server") || argv.includes("--legacy") || Boolean(process.env.SPECTRA_CODE_SERVER);

if (wantsServerScript) {
  await import("./spectra-code-server.js");
} else {
  const { main } = await import("../apps/cli/main.js");
  process.exitCode = await main(argv);
}
