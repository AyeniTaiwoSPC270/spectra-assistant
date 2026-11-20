import { configDotenv } from "dotenv";
configDotenv({
  quiet: true,
  path: "./config.env",
});
import { createBrowserService } from "../lib/spectra/browserService.js";

/**
 * The browser lane runs as its own pm2 app, never inside the bot.
 *
 * One core, five gigabytes, and a WhatsApp socket that reconnects on its own schedule:
 * a heavy page here may only cost the browser, never her connection.
 */

const token = String(process.env.SPECTRA_BROWSER_TOKEN || "").trim();
if (!token) {
  console.error("SPECTRA_BROWSER_TOKEN is not set; refusing to start the browser service.");
  process.exit(1);
}

const port = Number(process.env.SPECTRA_BROWSER_PORT) || 3999;
const headless = String(process.env.SPECTRA_BROWSER_HEADLESS || "true").toLowerCase() !== "false";
// Where the visible browser is drawn when he asks to see it.
const display = String(process.env.SPECTRA_DESKTOP_DISPLAY || ":99").trim();

const service = createBrowserService({
  token,
  port,
  host: "127.0.0.1",
  headless,
  display,
  log: (message) => console.log(`[${new Date().toISOString()}] ${message}`),
});

await service.listen(port, "127.0.0.1");

async function stop(signal) {
  console.log(`[${new Date().toISOString()}] ${signal} — closing the browser`);
  await service.close().catch(() => {});
  process.exit(0);
}

process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
