import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { hasWhatsAppSession, whatsappCredsPath, whatsappSessionDir } from "../lib/spectra/whatsappSession.js";

test("the session lives in session/ unless the operator moves it", () => {
  assert.equal(whatsappSessionDir({}), "session");
  assert.equal(whatsappSessionDir({ WHATSAPP_SESSION_DIR: "  " }), "session");
  assert.equal(whatsappSessionDir({ WHATSAPP_SESSION_DIR: "/var/lib/spectra/wa" }), "/var/lib/spectra/wa");
  assert.equal(whatsappCredsPath({}), path.join("session", "creds.json"));
});

test("a session only counts when creds.json is actually there", () => {
  const checked = [];
  const exists = (file) => {
    checked.push(file);
    return file.endsWith("creds.json");
  };
  assert.equal(hasWhatsAppSession({ env: {}, exists }), true);
  assert.equal(checked.length, 1);
  assert.match(checked[0], /creds\.json$/);

  assert.equal(hasWhatsAppSession({ env: {}, exists: () => false }), false);
});
