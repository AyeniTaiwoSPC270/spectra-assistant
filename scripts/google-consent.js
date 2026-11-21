#!/usr/bin/env node
/**
 * One-off Google consent for the read-only calendar.
 *
 * Run this on the machine with a browser, not on the server: it opens a loopback listener,
 * you approve in Chrome, and the code comes back automatically. The refresh token is
 * appended to config.env (which is gitignored) and printed once.
 *
 *   corepack yarn node scripts/google-consent.js [--no-write]
 *
 * Scope is calendar.readonly and nothing else. Pass --no-write to only print.
 */
import { createServer } from "node:http";
import { readFileSync, appendFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import path from "node:path";

const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const write = !process.argv.includes("--no-write");
const envPath = path.resolve(process.cwd(), "config.env");

/** Read one key from config.env without pulling in dotenv or echoing other values. */
const fromEnvFile = (key) => {
  try {
    const line = readFileSync(envPath, "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim() : "";
  } catch {
    return "";
  }
};

const clientId = process.env.GOOGLE_CLIENT_ID || fromEnvFile("GOOGLE_CLIENT_ID");
const clientSecret = process.env.GOOGLE_CLIENT_SECRET || fromEnvFile("GOOGLE_CLIENT_SECRET");
if (!clientId || !clientSecret) {
  console.error(`Both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are needed (looked in the environment and ${envPath}).`);
  process.exit(1);
}

const server = createServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const redirect = `http://127.0.0.1:${port}/`;

const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
auth.searchParams.set("client_id", clientId);
auth.searchParams.set("redirect_uri", redirect);
auth.searchParams.set("response_type", "code");
auth.searchParams.set("scope", SCOPE);
auth.searchParams.set("access_type", "offline");
auth.searchParams.set("prompt", "consent");

console.log("\nOpen this in the browser, sign in, and approve calendar read:\n");
console.log(auth.toString());
console.log("\nWaiting for the redirect...\n");

// Two failures look like nothing happening from here: the consent screen is still in
// Testing and this account is not on its test-user list (Google shows "Access blocked"
// and never redirects), or the client secret does not belong to this client id (the
// exchange fails after a successful approval). Both are named so the wait is not silent.
const checkSecret = async () => {
  const probe = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: "bogus",
      client_id: clientId,
      client_secret: clientSecret,
    }).toString(),
  }).catch(() => null);
  const text = probe ? await probe.text() : "";
  if (text.includes("invalid_client")) {
    console.error(
      "Google says this client secret does not belong to that client id. Copy the secret" +
        " again from Cloud Console (Credentials → your OAuth client); it reads GOCSPX- plus 28" +
        " characters, and it is the Desktop app client, not the web one.\n",
    );
    process.exit(1);
  }
};
await checkSecret();

const code = await new Promise((resolve, reject) => {
  const timer = setTimeout(
    () =>
      reject(
        new Error(
          "No approval after ten minutes. If the browser said \"Access blocked\", add this" +
            " Google account as a test user on the OAuth consent screen, then run this again.",
        ),
      ),
    10 * 60_000,
  );
  server.on("request", (req, res) => {
    const url = new URL(req.url, redirect);
    const got = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    res.writeHead(200, { "content-type": "text/html" });
    res.end(
      got
        ? "<h2>Approved. You can close this tab and go back to the terminal.</h2>"
        : `<h2>Google said: ${error || "no code"}. Close this tab and read the terminal.</h2>`,
    );
    clearTimeout(timer);
    got ? resolve(got) : reject(new Error(`Google returned ${error || "no code"}.`));
  });
})
  .catch(async (error) => {
    // The listener can be unreachable (another machine, a firewall). Falling back to a
    // pasted code beats making him start over, but only when someone can actually type.
    if (!stdin.isTTY) {
      throw new Error(`${error.message} Run this again and approve the tab while it is waiting.`);
    }
    console.error(`${error.message} Paste the code from the address bar instead.`);
    const rl = createInterface({ input: stdin, output: stdout });
    try {
      return (await rl.question("Code: ")).trim();
    } finally {
      rl.close();
    }
  })
  .finally(() => server.close());

if (!code) {
  console.error("No code, no token.");
  process.exit(1);
}

const response = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirect,
    grant_type: "authorization_code",
  }).toString(),
});

const body = await response.json().catch(() => ({}));
if (!body.refresh_token) {
  console.error("Google did not return a refresh token:");
  console.error(JSON.stringify(body, null, 2));
  console.error("A previous grant may still be live. Remove the app at https://myaccount.google.com/permissions, then run this again.");
  process.exit(1);
}

if (write) {
  const existing = readFileSync(envPath, "utf8");
  if (/^GOOGLE_REFRESH_TOKEN=.+/m.test(existing)) {
    console.log(`\nGOOGLE_REFRESH_TOKEN already exists in ${envPath}; replace that line by hand with the value below.`);
  } else {
    appendFileSync(envPath, `\nGOOGLE_REFRESH_TOKEN=${body.refresh_token}\n`);
    console.log(`\nWrote GOOGLE_REFRESH_TOKEN to ${envPath}.`);
  }
}

console.log("\nRefresh token (a password: keep it off any chat or ticket):\n");
console.log(body.refresh_token);
console.log("\nNext: copy it to the server's config.env if you ran this on your laptop, then");
console.log("pm2 restart spectra --update-env.");
