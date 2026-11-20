import { configDotenv } from "dotenv";
configDotenv({
  quiet: true,
  path: "./config.env",
});
import { createDesktopService } from "../lib/spectra/desktopService.js";

/**
 * The virtual desktop runs as its own pm2 app for the same reason the browser does: a
 * screen nobody is looking at must never cost the bot its connection. It does nothing
 * until it is asked to start.
 */

const token = String(process.env.SPECTRA_DESKTOP_TOKEN || "").trim();
if (!token) {
  console.error("SPECTRA_DESKTOP_TOKEN is not set; refusing to start the desktop service.");
  process.exit(1);
}

const port = Number(process.env.SPECTRA_DESKTOP_PORT) || 3998;
const service = createDesktopService({
  token,
  log: (message) => console.log(`[${new Date().toISOString()}] ${message}`),
});

await service.listen(port, "127.0.0.1");

async function stop(signal) {
  console.log(`[${new Date().toISOString()}] ${signal} — closing the desktop`);
  await service.close().catch(() => {});
  process.exit(0);
}

process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
