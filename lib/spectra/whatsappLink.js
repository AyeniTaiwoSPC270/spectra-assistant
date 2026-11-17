/**
 * Re-link WhatsApp from a chat window instead of a terminal.
 *
 * WhatsApp only accepts a new device through a QR or an eight-character pairing
 * code, and PM2 has no screen to show either. This runs the existing pairing
 * script as a child process and lifts its output out of the process, so what the
 * owner has to act on can travel to him over Telegram — the transport that still
 * works when WhatsApp is the thing that broke.
 *
 * Two modes, because the two failures are different: `code` suits a phone that
 * cannot scan (the chat is on another device), `qr` suits the ordinary case where
 * the phone with the account is in his hand and the pairing code was refused.
 * In `qr` mode every refresh is handed to `onQr`, since WhatsApp rotates the code
 * roughly every twenty seconds and only the newest one works.
 */
import { spawn } from "node:child_process";
import { existsSync, renameSync } from "node:fs";
import path from "node:path";

// WhatsApp itself accepts 8–15 digits; anything shorter is a local number typed
// by mistake, and the pairing call would fail with a message no one can act on.
export function normalizePhoneDigits(value) {
  const digits = String(value ?? "").replace(/[^0-9]/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : "";
}

/**
 * A logged-out session can never be resumed, and the pairing script deliberately
 * refuses to overwrite one. Moving it aside keeps the attempt recoverable and
 * makes room for the new link.
 */
export function archiveDeadSession({ sessionDir, exists = existsSync, rename = renameSync, now = Date.now() } = {}) {
  if (!sessionDir || !exists(sessionDir)) return null;
  const target = `${sessionDir}.dead-${new Date(now).toISOString().replace(/[:.]/g, "-")}`;
  rename(sessionDir, target);
  return target;
}

export function startWhatsAppPairing({
  phoneDigits = "",
  mode = "code",
  sessionDir,
  cwd = process.cwd(),
  spawnImpl = spawn,
  env = process.env,
  codeTimeoutMs = 15_000,
  scriptPath,
  onQr = async () => {},
} = {}) {
  const script = scriptPath || path.join(cwd, "scripts", "whatsapp-pair.js");
  const args = mode === "qr" ? [script, "--qr"] : [script, "--code", phoneDigits];
  const child = spawnImpl(process.execPath, args, {
    cwd,
    env: { ...env, WHATSAPP_SESSION_DIR: sessionDir || env.WHATSAPP_SESSION_DIR || "session" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let resolveCode;
  let rejectCode;
  let resolveDone;
  const code = new Promise((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  // The caller may only await `done` when a code never arrives; without this the
  // rejection would surface as an unhandled crash instead of a chat message.
  code.catch(() => {});
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  let buffered = "";
  let lastLine = "";
  let codeSent = false;
  let finished = false;
  const codeTimer = setTimeout(() => {
    if (codeSent) return;
    codeSent = true;
    rejectCode(
      new Error(
        mode === "qr" ? "WhatsApp did not offer a QR code in time." : "WhatsApp did not offer a pairing code in time.",
      ),
    );
  }, codeTimeoutMs);

  const readLine = (raw) => {
    const line = raw.trim();
    if (!line) return;
    lastLine = line;
    const qr = line.match(/QR payload:\s*(\S+)/);
    if (qr) {
      const payload = qr[1];
      // Drawing and sending is the caller's job; a failure there must not kill the attempt.
      Promise.resolve()
        .then(() => onQr(payload))
        .catch(() => {});
      if (!codeSent) {
        codeSent = true;
        clearTimeout(codeTimer);
        resolveCode(payload);
      }
      return;
    }
    const match = line.match(/Pairing code:\s*([A-Za-z0-9-]+)/);
    if (match && !codeSent) {
      codeSent = true;
      clearTimeout(codeTimer);
      resolveCode(match[1].toUpperCase());
    }
  };

  child.stdout?.setEncoding?.("utf8");
  child.stderr?.setEncoding?.("utf8");
  child.stdout?.on("data", (chunk) => {
    buffered += chunk;
    const lines = buffered.split(/\r?\n/);
    buffered = lines.pop() || "";
    for (const line of lines) readLine(line);
  });
  child.stderr?.on("data", () => {
    // Errors from WhatsApp arrive on stdout as readable sentences; the script's
    // stderr is library noise and must not become the message the owner reads.
  });

  const settle = (result) => {
    if (finished) return;
    finished = true;
    clearTimeout(codeTimer);
    if (!codeSent) {
      codeSent = true;
      rejectCode(new Error(result.message));
    }
    resolveDone(result);
  };

  child.on?.("error", (error) => settle({ ok: false, message: error?.message || "pairing could not start" }));
  child.on?.("close", (exitCode) => {
    if (buffered) readLine(buffered);
    if (exitCode === 0) settle({ ok: true, message: "Linked." });
    else settle({ ok: false, message: lastLine || `pairing stopped (exit ${exitCode})` });
  });

  return {
    code,
    done,
    stop: () => {
      if (finished) return;
      try {
        child.kill();
      } catch {
        // The process is already gone; nothing is left to stop.
      }
    },
  };
}
