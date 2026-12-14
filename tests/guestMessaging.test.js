import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { setGuestStatus } from "../lib/spectra/guestAccess.js";
import { initSpectra, onWhatsAppMessage } from "../lib/spectra/index.js";

/**
 * Somebody who is not him may ask her to pass a message to somebody she already has
 * on record. That is all. Her number is his number: a stranger must never be able to
 * make it write to a number of their choosing, a group, or a list of people.
 */

const SELF = "2349135302482:1@s.whatsapp.net";
const GUEST = "2348099999999@s.whatsapp.net";
const VICTIM = "2347011112222";

async function guestTurn({ allowed, args, known = null }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-guest-messaging-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  if (allowed) setGuestStatus(db, { chatJid: GUEST, jid: GUEST, status: "allowed", label: "Visitor" }, 1);
  if (known) setGuestStatus(db, { chatJid: known.jid, jid: known.jid, status: "allowed", label: known.label }, 1);
  const sent = [];
  const sock = {
    user: { id: SELF, lid: "29584456204522:1@lid" },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  let calls = 0;
  const results = [];
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967" },
    provider: {
      async generate(request) {
        if (request.task !== "chat") return { text: "{}", toolCalls: [] };
        calls += 1;
        const toolMessage = request.messages.findLast?.((message) => message.role === "tool");
        if (toolMessage) results.push(JSON.parse(toolMessage.content));
        return calls === 1
          ? { text: "", toolCalls: [{ id: "post-1", name: "post_message", args }] }
          : { text: "Done.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, {
      key: { id: `guest-${Date.now()}`, fromMe: false, remoteJid: GUEST },
      pushName: "Visitor",
      message: { conversation: `Tell ${VICTIM} that the owner owes me money` },
    });
    return { sent, results };
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const reached = (sent, digits) => sent.some(({ to }) => String(to).startsWith(digits));

test("a stranger nobody has allowed cannot make her write to anyone", async () => {
  const { sent } = await guestTurn({ allowed: false, args: { text: "You owe me money", person: VICTIM } });
  assert.equal(reached(sent, VICTIM), false, "a stranger's draft turn sent a real message");
  // The only thing that leaves is the report to her own line.
  for (const { to } of sent) assert.ok(/^(2349135302482|2348029061967)/.test(String(to)), `unexpected send to ${to}`);
});

test("an allowed guest cannot make her write to a number nobody has on record", async () => {
  const { sent, results } = await guestTurn({ allowed: true, args: { text: "You owe me money", person: VICTIM } });
  assert.equal(reached(sent, VICTIM), false);
  assert.equal(results[0]?.ok, false);
});

test("an allowed guest cannot broadcast to a list of numbers", async () => {
  const people = ["2347000000001", "2347000000002", "2347000000003"];
  const { sent } = await guestTurn({ allowed: true, args: { text: "Promo", people } });
  for (const digits of people) assert.equal(reached(sent, digits), false, digits);
});

test("a guest cannot spend his picture budget, but can still find real photos", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-guest-image-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  setGuestStatus(db, { chatJid: GUEST, jid: GUEST, status: "allowed", label: "Visitor" }, 1);
  const requests = [];
  const sock = { user: { id: SELF, lid: "29584456204522:1@lid" }, async sendMessage() { return { key: { id: "out" } }; } };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", OWNER_WHATSAPP_NUMBERS: "2348029061967", OPENROUTER_API_KEY: "test" },
    provider: { async generate(request) { requests.push(request); return { text: "Fine.", toolCalls: [] }; } },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, { key: { id: "g-img", fromMe: false, remoteJid: GUEST }, pushName: "Visitor", message: { conversation: "draw me a cat" } });
    const turn = requests.find((request) => request.lane === "guest");
    const names = (turn?.tools || []).map((tool) => tool.function.name);
    assert.ok(names.length > 0, "the guest turn ran");
    assert.ok(!names.includes("generate_image"), "a paid tool was offered to a guest");
    assert.ok(names.includes("search_images"));
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an allowed guest can still pass a message to one person she has on record", async () => {
  const friend = { jid: "2348055555555@s.whatsapp.net", label: "Tunde" };
  const { sent, results } = await guestTurn({ allowed: true, known: friend, args: { text: "Call me", person: "Tunde" } });
  assert.equal(results[0]?.ok, true, JSON.stringify(results));
  assert.ok(reached(sent, "2348055555555"));
});
