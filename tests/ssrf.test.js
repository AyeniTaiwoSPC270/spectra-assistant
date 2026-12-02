import test from "node:test";
import assert from "node:assert/strict";
import { assertPublicUrl } from "../lib/spectra/web.js";
import { createToolbelt } from "../lib/spectra/toolbelt.js";
import { fetchImageBytes } from "../lib/spectra/imageBytes.js";
import { createAudioSender } from "../lib/spectra/audio.js";

/**
 * Every way the audit tried to make her fetch something on this machine or its network.
 * No request leaves: the fetches are fakes that record what they were asked for.
 */

const PUBLIC = "http://93.184.216.34";

function recordingFetch(respond) {
  const asked = [];
  const fetchImpl = async (url, init = {}) => {
    asked.push({ url: String(url), redirect: init.redirect });
    return respond(String(url));
  };
  return { asked, fetchImpl };
}

const redirectTo = (location) => new Response(null, { status: 302, headers: { location } });

test("literal private, loopback, metadata and odd encodings of them are refused", async () => {
  for (const url of [
    "http://127.0.0.1/",
    "http://localhost/",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/",
    "http://192.168.1.1/",
    "http://172.16.0.1/",
    "http://0.0.0.0/",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://0177.0.0.1/",
    "http://127.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:7f00:1]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[64:ff9b::7f00:1]/",
    "http://[::127.0.0.1]/",
    "file:///etc/passwd",
    "gopher://127.0.0.1/",
    "http://user:pass@93.184.216.34/",
  ])
    await assert.rejects(assertPublicUrl(url), undefined, url);
  // A hostname that resolves inside is refused like the address itself.
  await assert.rejects(assertPublicUrl("http://inside.example/", { lookup: async () => [{ address: "10.1.2.3" }] }));
});

test("a feed that redirects to this machine is not followed", async () => {
  const { asked, fetchImpl } = recordingFetch((url) =>
    url.startsWith(PUBLIC) ? redirectTo("http://127.0.0.1:3998/screenshot") : new Response("<rss/>", { status: 200 }),
  );
  const belt = createToolbelt({ env: { TIMEZONE: "Africa/Lagos" }, fetchImpl });
  const result = await belt.execute("read_feed", { url: `${PUBLIC}/feed.xml` });
  assert.equal(result.ok, false);
  assert.equal(asked.some(({ url }) => url.includes("127.0.0.1")), false, JSON.stringify(asked));
  // The real fetch follows a redirect itself, past any check; only manual hops are checked.
  assert.ok(asked.every(({ redirect }) => redirect === "manual"), JSON.stringify(asked));
});

test("an audio link or a feed's episode cannot reach inside", async () => {
  const direct = recordingFetch(() => new Response(Buffer.from("ID3"), { status: 200, headers: { "content-type": "audio/mpeg" } }));
  const sender = createAudioSender({ fetchImpl: direct.fetchImpl });
  const refused = await sender.execute("send_audio", { url: "http://127.0.0.1:3999/desktop" });
  assert.equal(refused.ok, false);
  assert.equal(direct.asked.length, 0);

  // A public feed whose newest episode points at the metadata service.
  const feed = `<?xml version="1.0"?><rss><channel><item><title>x</title><enclosure url="http://169.254.169.254/latest/meta-data/" type="audio/mpeg"/></item></channel></rss>`;
  const viaFeed = recordingFetch((url) =>
    url.startsWith(PUBLIC) ? new Response(feed, { status: 200, headers: { "content-type": "application/rss+xml" } }) : new Response("SECRET", { status: 200 }),
  );
  const feedSender = createAudioSender({ fetchImpl: viaFeed.fetchImpl });
  const result = await feedSender.execute("send_audio", { url: `${PUBLIC}/podcast.xml` });
  assert.equal(result.ok, false);
  assert.equal(viaFeed.asked.some(({ url }) => url.includes("169.254")), false);
});

test("a picture link is checked before it is fetched, and so is every redirect", async () => {
  const direct = recordingFetch(() => new Response(Buffer.from([0xff, 0xd8, 0xff]), { status: 200 }));
  await assert.rejects(fetchImageBytes("http://169.254.169.254/latest/meta-data/", { fetchImpl: direct.fetchImpl }));
  assert.equal(direct.asked.length, 0, "the metadata service was never asked");

  const bounced = recordingFetch((url) =>
    url.startsWith(PUBLIC) ? redirectTo("http://10.0.0.7/internal.png") : new Response(Buffer.from([0xff, 0xd8]), { status: 200 }),
  );
  await assert.rejects(fetchImageBytes(`${PUBLIC}/a.png`, { fetchImpl: bounced.fetchImpl }));
  assert.equal(bounced.asked.some(({ url }) => url.includes("10.0.0.7")), false);
  assert.ok(bounced.asked.every(({ redirect }) => redirect === "manual"));
});

test("a name that resolves public when checked and private when connecting is still refused", async () => {
  const { createServer } = await import("node:http");
  const { pinnedFetch } = await import("../lib/spectra/web.js");
  let reached = 0;
  const server = createServer((request, response) => {
    reached += 1;
    response.end("inside");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    // The connection's own lookup answers 127.0.0.1, as a rebinding DNS would.
    const rebinding = (hostname, options, callback) =>
      options?.all ? callback(null, [{ address: "127.0.0.1", family: 4 }]) : callback(null, "127.0.0.1", 4);
    await assert.rejects(pinnedFetch(`http://rebind.example:${port}/`, {}, { lookup: rebinding }));
    assert.equal(reached, 0, "the inside server was reached");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
