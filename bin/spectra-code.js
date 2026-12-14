#!/usr/bin/env node
// With --server or --legacy the old Spectra-server-bound script runs; everything else is the standalone
// tool, which needs no server and keeps its own sessions in ~/.spectra-code. A SPECTRA_CODE_SERVER setting
// alone does not switch scripts (it only supplies the URL once --legacy is given).
import { wantsLegacy } from "../apps/cli/dispatch.js";

const argv = process.argv.slice(2);

if (wantsLegacy(argv)) {
  await import("./spectra-code-server.js");
} else {
  const { main } = await import("../apps/cli/main.js");
  process.exitCode = await main(argv);
}
