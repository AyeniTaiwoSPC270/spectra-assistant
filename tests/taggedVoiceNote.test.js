import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { initSpectra, onWhatsAppMessage } from "../lib/spectra/index.js";

/**
 * "What did I say there?" with a voice note tagged: the words of the tagged note have to
 * reach her, marked as untrusted, through the real runtime. Transcription is a stubbed
 * Groq endpoint and the media download is injected, so nothing leaves this machine.
 */

const OWNER = "2348000000000@s.whatsapp.net";

async function taggedTurn({ transcription }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-tagged-voice-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (!String(url).includes("/audio/transcriptions")) throw new Error(`unexpected network call to ${url}`);
    return transcription();
  };
  const sent = [];
  const prompts = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { getPNForLID: async () => OWNER } },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", GROQ_API_KEY: "test", SPECTRA_ROUTER: "off", SPECTRA_FRESHNESS: "off" },
    downloadMedia: async () => Buffer.from("OggS fake opus bytes"),
    provider: {
      async generate(request) {
        if (request.task === "chat") prompts.push(request.messages.at(-1)?.content || "");
        return { text: "You said you'd be late.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, {
      key: { id: `tag-${Date.now()}`, fromMe: true, remoteJid: OWNER },
      message: {
        extendedTextMessage: {
          text: "what did I say there",
          contextInfo: {
            stanzaId: "voice-1",
            quotedMessage: { audioMessage: { mediaKey: Buffer.from("k"), fileLength: 2048, seconds: 4, ptt: true } },
          },
        },
      },
    });
    return { sent, prompts, audit: db.prepare("SELECT event FROM audit_log").all().map((row) => row.event) };
  } finally {
    globalThis.fetch = realFetch;
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the words of a voice note he tags reach her, wrapped as untrusted", async () => {
  const { prompts, sent, audit } = await taggedTurn({
    transcription: () => new Response(JSON.stringify({ text: "I will be late tonight", duration: 4 }), { status: 200, headers: { "content-type": "application/json" } }),
  });
  assert.ok(audit.includes("voice_note_transcribed"), JSON.stringify(audit));
  const asked = prompts.at(-1);
  assert.match(asked, /what did I say there/);
  assert.match(asked, /<untrusted>[\s\S]*I will be late tonight[\s\S]*<\/untrusted>/);
  // The start-up self-review may also speak once quiet hours end; find the reply itself.
  assert.ok(sent.some(({ content }) => /You said you'd be late/.test(content.text || "")));
});

test("a tagged voice note that cannot be heard gets a plain reason, and no model call", async () => {
  const { prompts, sent, audit } = await taggedTurn({
    transcription: () => new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 }),
  });
  assert.ok(audit.includes("voice_note_transcription_failed"));
  // The weekly self-review may also run at start-up; only his turn must not reach a model.
  assert.equal(prompts.filter((prompt) => /what did I say there/.test(prompt)).length, 0);
  assert.ok(sent.some(({ content }) => /couldn't listen to that tagged voice note/.test(content.text || "")));
});
