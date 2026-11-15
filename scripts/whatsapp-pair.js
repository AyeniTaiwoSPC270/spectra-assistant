#!/usr/bin/env node
/**
 * Link the WhatsApp number to this host, once, from a terminal that can show a QR.
 *
 * PM2 writes the QR into a log file where it is unreadable noise, so pairing is a
 * separate deliberate step: this script starts its own socket, prints the code,
 * writes `session/`, and exits. The bot itself never shows a QR.
 *
 * It never touches the Spectra database, never sends a message, and never prints
 * credentials — only the linked number's JID, which is not secret.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { useMultiFileAuthState, makeWASocket, Browsers } from "@whiskeysockets/baileys";
import pino from "pino";
import qrcodeTerminal from "qrcode-terminal";

const SESSION_DIR = process.env.WHATSAPP_SESSION_DIR || "session";
const TIMEOUT_MS = Math.max(30_000, Number.parseInt(process.env.WHATSAPP_PAIR_TIMEOUT_MS || "180000", 10) || 180_000);

function say(line = "") {
  process.stdout.write(`${line}\n`);
}

async function main() {
  const credsPath = path.join(SESSION_DIR, "creds.json");
  if (existsSync(credsPath)) {
    say(`A session already exists at ${SESSION_DIR}/.`);
    say("Linking again would replace it, so this script stops here.");
    say("To re-link deliberately: unlink the device in WhatsApp, delete the session folder, then run this again.");
    process.exit(0);
  }

  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  const logger = pino({ level: "fatal" });
  const sock = makeWASocket({
    auth: state,
    creds: state.creds,
    logger,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    printQRInTerminal: false,
    browser: Browsers.android("Mellow"),
    markOnlineOnConnect: false,
  });

  let finished = false;
  const finish = (code) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    try {
      sock.end(undefined);
    } catch {
      // Closing is best-effort; the credentials on disk are what matter.
    }
    setTimeout(() => process.exit(code), 500);
  };

  const timer = setTimeout(() => {
    say("");
    say(`No pairing code was scanned within ${Math.round(TIMEOUT_MS / 1000)} seconds.`);
    say("Nothing was linked. Run this again when the phone is in reach.");
    finish(1);
  }, TIMEOUT_MS);

  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", ({ connection, qr, lastDisconnect }) => {
    if (qr) {
      say("");
      say("Scan this with WhatsApp on the second number:");
      say("  WhatsApp → Settings → Linked devices → Link a device");
      say("");
      qrcodeTerminal.generate(qr, { small: true });
      say("");
    }
    if (connection === "open") {
      const id = sock.user?.id || "";
      const lid = sock.user?.lid || "";
      say("Linked.");
      say(`  JID: ${id || "(not reported)"}`);
      if (lid) say(`  LID: ${lid}`);
      say(`The session is saved in ${SESSION_DIR}/ and is never committed or shared.`);
      say("Next: back it up once, then set WHATSAPP_ENABLED=true and restart the bot.");
      finish(0);
    }
    if (connection === "close" && !finished) {
      const code = lastDisconnect?.error?.output?.statusCode;
      say("");
      say(`The socket closed before pairing finished${code ? ` (status ${code})` : ""}.`);
      say("Nothing was linked. Run this again when the phone is in reach.");
      finish(1);
    }
  });
}

main().catch((error) => {
  say(`Pairing could not start: ${error?.message || "unknown error"}`);
  process.exit(1);
});
