#!/usr/bin/env node
/**
 * Link the WhatsApp number to this host, once, from a terminal that can show a QR.
 *
 * PM2 writes the QR into a log file where it is unreadable noise, so pairing is a
 * separate deliberate step: this script starts its own socket, prints the code,
 * writes `session/`, and exits. The bot itself never shows a QR.
 *
 * `--qr` is the same flow with the payload printed as `QR payload: <data>` so a
 * parent process can draw it as an image and send it to a chat; without it the
 * payload is only drawn here, for a human at the terminal.
 *
 * It never touches the Spectra database, never sends a message, and never prints
 * credentials — only the linked number's JID, which is not secret.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { useMultiFileAuthState, makeWASocket, Browsers } from "@whiskeysockets/baileys";
import pino from "pino";
import qrcodeTerminal from "qrcode-terminal";
import { resolveWaWebVersion, versionOption } from "../lib/spectra/waWebVersion.js";
import { existingSessionAction, pairAfterClose } from "../lib/spectra/whatsappPairing.js";

const SESSION_DIR = process.env.WHATSAPP_SESSION_DIR || "session";
const TIMEOUT_MS = Math.max(30_000, Number.parseInt(process.env.WHATSAPP_PAIR_TIMEOUT_MS || "180000", 10) || 180_000);

// `--code <number>` pairs with an eight-character code instead of a QR, which is
// the only workable route when the screen showing the terminal is not the one
// holding the phone. The number must be the international form, digits only.
const argv = process.argv.slice(2);
const codeFlag = argv.indexOf("--code");
const phoneDigits = codeFlag >= 0 ? String(argv[codeFlag + 1] || "").replace(/[^0-9]/g, "") : "";
const usePairingCode = codeFlag >= 0;
// The payload is otherwise only drawn in the terminal; a chat window needs it as data.
const emitPayload = argv.includes("--qr");

function say(line = "") {
  process.stdout.write(`${line}\n`);
}

async function main() {
  const credsPath = path.join(SESSION_DIR, "creds.json");
  if (existsSync(credsPath)) {
    let existing = null;
    try {
      existing = JSON.parse(readFileSync(credsPath, "utf8"));
    } catch {
      // An unreadable half-written session is no more linked than an empty folder.
    }
    if (existingSessionAction(existing) === "stop") {
      say(`A session already exists at ${SESSION_DIR}/.`);
      say("Linking again would replace it, so this script stops here.");
      say("To re-link deliberately: unlink the device in WhatsApp, delete the session folder, then run this again.");
      process.exit(0);
    }
    rmSync(SESSION_DIR, { recursive: true, force: true });
    say(`An unfinished attempt was left in ${SESSION_DIR}/; it was cleared, since WhatsApp refuses to resume one.`);
  }

  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  const logger = pino({ level: "fatal" });
  // Announcing a stale web version is what makes WhatsApp accept the code and then
  // refuse the link, so the current one is fetched instead of trusting the default.
  const { version, source } = await resolveWaWebVersion();
  if (source === "bundled") say("Could not reach WhatsApp for its current web version; using the bundled one.");
  if (usePairingCode) {
    if (phoneDigits.length < 8 || phoneDigits.length > 15) {
      say("Give the number in international form, digits only, e.g. --code 2348012345678");
      process.exit(1);
    }
    say(`Pairing the number ending ${phoneDigits.slice(-4)} with a code instead of a QR.`);
  }

  let sock;
  let reconnects = 0;
  let codeRequested = false;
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
    say(`Nothing was scanned within ${Math.round(TIMEOUT_MS / 1000)} seconds.`);
    say("Nothing was linked. Run this again when the phone is in reach.");
    finish(1);
  }, TIMEOUT_MS);

  function connect() {
    sock = makeWASocket({
      auth: state,
      creds: state.creds,
      logger,
      ...versionOption(version),
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      printQRInTerminal: false,
      browser: Browsers.android("Mellow"),
      markOnlineOnConnect: false,
    });
    sock.ev.on("creds.update", saveCreds);
    sock.ev.on("connection.update", onUpdate);
  }

  async function onUpdate({ connection, qr, lastDisconnect }) {
    if (qr && usePairingCode && !codeRequested) {
      // The socket is ready at the first QR; that is when a code can be asked for.
      codeRequested = true;
      try {
        const code = await sock.requestPairingCode(phoneDigits);
        say("");
        say(`Pairing code: ${code}`);
        say("On the second number: WhatsApp → Settings → Linked devices → Link with phone number.");
        say("Enter the code there. It expires in a few minutes; run this again if it lapses.");
        say("");
      } catch (error) {
        say("");
        say(`WhatsApp refused the pairing code: ${error?.message || "unknown error"}.`);
        say("Check the number is in international form, digits only.");
        finish(1);
      }
    }
    if (qr && !usePairingCode) {
      // One machine-readable line per refresh; WhatsApp rotates the code every ~20s.
      if (emitPayload) say(`QR payload: ${qr}`);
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
      const status = lastDisconnect?.error?.output?.statusCode;
      if (pairAfterClose(status, { reconnects }) === "reconnect") {
        reconnects += 1;
        say("");
        say(
          `WhatsApp linked the device and asked for a reconnect to finish (515); reconnecting, attempt ${reconnects}.`,
        );
        // A fresh code is only needed while the pairing has not completed yet.
        if (!state.creds.registered) codeRequested = false;
        setTimeout(connect, 1000 * reconnects);
        return;
      }
      say("");
      say(`The socket closed before pairing finished${status ? ` (status ${status})` : ""}.`);
      say("Nothing was linked. Run this again when the phone is in reach.");
      finish(1);
    }
  }

  connect();
}

main().catch((error) => {
  say(`Pairing could not start: ${error?.message || "unknown error"}`);
  process.exit(1);
});
