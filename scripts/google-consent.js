#!/usr/bin/env node
/**
 * One-off Google consent for the read-only calendar.
 *
 * Google will not hand out a refresh token twice for the same grant, and the token is
 * the whole integration, so this prints it and never writes it to disk. Paste it into
 * config.env yourself.
 *
 *   corepack yarn node scripts/google-consent.js
 *
 * Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the environment, or both pasted
 * when asked. Scope is calendar.readonly and nothing else.
 */
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const REDIRECT = "urn:ietf:wg:oauth:2.0:oob";

const ask = async (question, fallback = "") => {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const answer = (await rl.question(question)).trim();
    return answer || fallback;
  } finally {
    rl.close();
  }
};

const clientId = process.env.GOOGLE_CLIENT_ID || (await ask("Google client id: "));
const clientSecret = process.env.GOOGLE_CLIENT_SECRET || (await ask("Google client secret: "));
if (!clientId || !clientSecret) {
  console.error("Both the client id and the client secret are required.");
  process.exit(1);
}

const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
auth.searchParams.set("client_id", clientId);
auth.searchParams.set("redirect_uri", REDIRECT);
auth.searchParams.set("response_type", "code");
auth.searchParams.set("scope", SCOPE);
auth.searchParams.set("access_type", "offline");
auth.searchParams.set("prompt", "consent");

console.log("\nOpen this and approve the calendar read:\n");
console.log(auth.toString());
console.log(
  "\nThe consent screen shows a code. If it shows a browser error instead, copy the" +
    " `code=` value from the address bar.\n",
);

const code = await ask("Code: ");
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
    redirect_uri: REDIRECT,
    grant_type: "authorization_code",
  }).toString(),
});
const body = await response.json().catch(() => ({}));
if (!body.refresh_token) {
  console.error("Google did not return a refresh token:");
  console.error(JSON.stringify(body, null, 2));
  console.error("A previous grant may still be live. Remove the app at https://myaccount.google.com/permissions and try again.");
  process.exit(1);
}

console.log("\nAdd these to config.env, then restart spectra:\n");
console.log(`GOOGLE_CLIENT_ID=${clientId}`);
console.log(`GOOGLE_CLIENT_SECRET=${clientSecret}`);
console.log(`GOOGLE_REFRESH_TOKEN=${body.refresh_token}`);
console.log("\nTreat the refresh token like a password. It grants read access to the calendar.");
