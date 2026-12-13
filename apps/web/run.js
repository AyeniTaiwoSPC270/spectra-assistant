import { spawn } from "node:child_process";
import path from "node:path";
import { createDriver, createFileAudit, openStore } from "../../packages/engine/src/index.js";
import { startWebServer } from "./server.js";

function openBrowser(url) {
  if (process.env.SPECTRA_CODE_NO_BROWSER) return;
  const command = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(command[0], command[1], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {
    // The URL is printed; opening a browser is a convenience.
  }
}

/** Start the local web UI for one folder and wait until Ctrl-C. */
export async function runWeb({ root, home, config, createModelImpl, output = process.stdout }) {
  const store = openStore(path.join(home, "sessions.db"));
  const audit = createFileAudit(path.join(home, "audit.log"));
  const model = createModelImpl(config);
  let driver;
  const server = await startWebServer({
    root,
    driverFactory: (front) => {
      driver = createDriver({ root, store, model, front, config, auditFn: audit });
      return driver;
    },
  });
  const url = `${server.url}/?token=${server.token}`;
  output.write(`spectra code web UI for ${path.basename(root)}\n${url}\n(local only; press Ctrl-C to stop)\n`);
  openBrowser(url);
  await new Promise((resolve) => process.once("SIGINT", resolve));
  driver?.close();
  await server.close();
  store.close();
  return 0;
}
