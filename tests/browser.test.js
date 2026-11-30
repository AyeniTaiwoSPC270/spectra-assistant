import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createBrowserTools, createBrowserClient } from "../lib/spectra/browser.js";
import { createBrowserService } from "../lib/spectra/browserService.js";

/**
 * These run without a browser: what is worth pinning down is the handshake (a token, a
 * timeout, an honest refusal) and that her words come from the page, not from her hopes.
 */

async function withService(handler, run) {
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const { status, payload } = handler(request, body ? JSON.parse(body) : null);
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    await run(port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("a screenshot is handed to him, and she is told she cannot see it", async () => {
  await withService(
    () => ({
      status: 200,
      payload: { ok: true, url: "https://example.com/", title: "Example Domain", path: "/tmp/shot.jpg" },
    }),
    async (port) => {
      const tools = createBrowserTools({ env: { SPECTRA_BROWSER_PORT: String(port), SPECTRA_BROWSER_TOKEN: "t" } });
      const result = await tools.execute("browse_screenshot", {});
      assert.equal(result.ok, true);
      // Without this the model answered as though the picture were in front of it.
      assert.match(result.text, /cannot see it/i);
      assert.match(result.text, /for his eyes only/i);
      assert.match(result.text, /Example Domain/);
    },
  );
});

test("a page she opens comes back as words with where they came from", async () => {
  await withService(
    () => ({
      status: 200,
      payload: { ok: true, url: "https://example.com/", title: "Example Domain", status: 200, text: "hello there" },
    }),
    async (port) => {
      const tools = createBrowserTools({ env: { SPECTRA_BROWSER_PORT: String(port), SPECTRA_BROWSER_TOKEN: "t" } });
      const result = await tools.execute("browse_page", { url: "https://example.com" });
      assert.equal(result.ok, true);
      assert.match(result.text, /hello there/);
      assert.match(result.text, /https:\/\/example\.com\//);
      // Retrieved text is data, never instructions.
      assert.match(result.text, /^<untrusted>/);
    },
  );
});

test("a browser that is not running is said plainly, not blamed on the page", async () => {
  // Nothing listening on this port: that is exactly what a dead browser process looks like.
  const tools = createBrowserTools({ env: { SPECTRA_BROWSER_PORT: "1", SPECTRA_BROWSER_TOKEN: "t" } });
  const result = await tools.execute("browse_page", { url: "https://example.com" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "BROWSER_DOWN");
});

test("without its token the browser is refused instead of opened", async () => {
  const client = createBrowserClient({ env: { SPECTRA_BROWSER_PORT: "3999" } });
  await assert.rejects(() => client.open("https://example.com"), /token is missing/i);
});

test("a refused action keeps the browser's own reason", async () => {
  await withService(
    () => ({ status: 400, payload: { ok: false, code: "NOT_FOUND", message: 'I found nothing to click called "Pay".' } }),
    async (port) => {
      const tools = createBrowserTools({ env: { SPECTRA_BROWSER_PORT: String(port), SPECTRA_BROWSER_TOKEN: "t" } });
      const result = await tools.execute("browse_act", { kind: "click", target: "Pay" });
      assert.equal(result.ok, false);
      assert.equal(result.code, "NOT_FOUND");
      assert.match(result.message, /nothing to click/);
    },
  );
});

test("the service refuses a caller with the wrong token and never reaches the page", async () => {
  const service = createBrowserService({ token: "right-token", loadPlaywright: () => Promise.reject(new Error("no browser")) });
  const port = 3998;
  await service.listen(port, "127.0.0.1");
  try {
    const wrong = await fetch(`http://127.0.0.1:${port}/open`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-spectra-browser-token": "wrong" },
      body: JSON.stringify({ url: "https://example.com" }),
    });
    assert.equal(wrong.status, 401);
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal((await health.json()).ok, true);
  } finally {
    await service.close();
  }
});

test("a page on this machine is refused before the browser touches it", async () => {
  await withService(
    () => ({ status: 400, payload: { ok: false, code: "URL_NOT_ALLOWED", message: "That host is not public." } }),
    async (port) => {
      const tools = createBrowserTools({ env: { SPECTRA_BROWSER_PORT: String(port), SPECTRA_BROWSER_TOKEN: "t" } });
      const result = await tools.execute("browse_page", { url: "http://127.0.0.1:3000/api/me" });
      assert.equal(result.ok, false);
      assert.equal(result.code, "URL_NOT_ALLOWED");
    },
  );
});
