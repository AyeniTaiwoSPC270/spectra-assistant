import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createBrowserTools, createBrowserClient } from "../lib/spectra/browser.js";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBrowserService, createRequestGuard } from "../lib/spectra/browserService.js";
import { assertPublicUrl } from "../lib/spectra/web.js";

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

test("every request the browser makes is checked, not only the first URL", async () => {
  const allowed = createRequestGuard({ check: async (url) => assertPublicUrl(url, { lookup: async () => [{ address: "93.184.216.34" }] }) });
  // A public page is fine; a redirect or a link to this machine or the metadata service is not.
  assert.equal(await allowed("https://93.184.216.34/page"), true);
  for (const inside of ["http://127.0.0.1:3998/open", "http://169.254.169.254/latest/meta-data/", "http://[::1]:3000/", "http://10.0.0.2/admin"])
    assert.equal(await allowed(inside), false, inside);
  assert.equal(await allowed("file:///etc/passwd"), false);
  assert.equal(await allowed("chrome://settings"), false);
  assert.equal(await allowed("data:text/html,hi"), true);

  // And the guard is really installed on the browser context at launch.
  const routes = [];
  const fakePage = { isClosed: () => false, setDefaultTimeout() {}, setDefaultNavigationTimeout() {} };
  const fakeContext = { route: async (pattern, handler) => routes.push({ pattern, handler }), pages: () => [fakePage], on() {}, close: async () => {} };
  const service = createBrowserService({
    token: "t",
    profileDir: mkdtempSync(path.join(os.tmpdir(), "spectra-browser-profile-")),
    loadPlaywright: async () => ({ chromium: { launchPersistentContext: async () => fakeContext } }),
  });
  try {
    await service.ensurePage();
  } finally {
    await service.close();
  }
  assert.equal(routes.length, 1);
  assert.equal(routes[0].pattern, "**/*");
  let aborted = null;
  await routes[0].handler({ request: () => ({ url: () => "http://127.0.0.1:3999/" }), abort: async (why) => (aborted = why), continue: async () => {} });
  assert.equal(aborted, "blockedbyclient");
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
