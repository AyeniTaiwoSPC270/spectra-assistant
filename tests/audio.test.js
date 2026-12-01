import assert from "node:assert/strict";
import { test } from "node:test";
import { createAudioSender, newestEnclosure } from "../lib/spectra/audio.js";

const MP3 = Buffer.from("49443304000000000000", "hex");

function audioResponse(body = MP3, { type = "audio/mpeg", status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: "https://cdn.example.com/track.mp3",
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? type : null) },
    arrayBuffer: async () => body,
  };
}

function feedResponse(xml) {
  return {
    ok: true,
    status: 200,
    url: "https://feeds.example.com/show.xml",
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? "application/rss+xml" : null) },
    arrayBuffer: async () => Buffer.from(xml, "utf8"),
  };
}

const FEED = `<?xml version="1.0"?><rss><channel>
  <item><title><![CDATA[Episode 12]]></title><enclosure url="https://cdn.example.com/ep12.mp3" type="audio/mpeg"/></item>
  <item><title>Episode 11</title><enclosure url="https://cdn.example.com/ep11.mp3" type="audio/mpeg"/></item>
</channel></rss>`;

// Test hosts do not resolve offline; the link checker is handed a public address.
const publicLookup = async () => [{ address: "93.184.216.34" }];

test("a direct audio link is downloaded as a real file, once", async () => {
  const sender = createAudioSender({ lookup: publicLookup, fetchImpl: async () => audioResponse() });
  const result = await sender.execute("send_audio", { url: "https://cdn.example.com/track.mp3", title: "Track" });
  assert.equal(result.ok, true);
  assert.equal(result.bytes, MP3.length);
  assert.equal(result.source, "direct");

  const file = sender.take(result.id);
  assert.deepEqual(file.buffer, MP3);
  assert.equal(file.fileName, "Track.mp3");
  assert.equal(sender.take(result.id), null, "the bytes are handed over exactly once");
});

test("a web page is refused instead of being saved as a song", async () => {
  const sender = createAudioSender({ lookup: publicLookup,
    fetchImpl: async () => audioResponse(Buffer.from("<html>listen here</html>"), { type: "text/html" }),
  });
  const result = await sender.execute("send_audio", { url: "https://example.com/songs/123" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AUDIO_NOT_A_FILE");
});

test("a podcast feed gives up its newest episode, not its page", async () => {
  const sender = createAudioSender({ lookup: publicLookup,
    fetchImpl: async (url) => (String(url).includes("ep12") ? audioResponse() : feedResponse(FEED)),
  });
  const result = await sender.execute("send_audio", { url: "https://feeds.example.com/show.xml" });
  assert.equal(result.ok, true);
  assert.equal(result.source, "feed");
  assert.equal(result.title, "Episode 12");
});

test("an archive.org details page is resolved through its metadata", async () => {
  const sender = createAudioSender({ lookup: publicLookup,
    fetchImpl: async (url) => {
      if (String(url).includes("/metadata/")) {
        return {
          ok: true,
          status: 200,
          url: String(url),
          headers: { get: () => "application/json" },
          json: async () => ({
            metadata: { title: "Old Recording", creator: "Nobody" },
            files: [
              { name: "cover.jpg", format: "JPEG" },
              { name: "take one.mp3", format: "VBR MP3" },
            ],
          }),
        };
      }
      return audioResponse();
    },
  });
  const result = await sender.execute("send_audio", { url: "https://archive.org/details/oldtapes" });
  assert.equal(result.ok, true);
  assert.equal(result.source, "archive");
  assert.equal(result.title, "Old Recording");
  assert.equal(result.performer, "Nobody");
});

test("a YouTube link without the downloader says so instead of pretending", async () => {
  const sender = createAudioSender({ lookup: publicLookup,
    fetchImpl: async () => audioResponse(),
    execFileImpl: async () => {
      const error = new Error("spawn yt-dlp ENOENT");
      error.code = "ENOENT";
      throw error;
    },
  });
  const result = await sender.execute("send_audio", { url: "https://www.youtube.com/watch?v=abc123" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AUDIO_EXTRACTOR_MISSING");
});

test("a second request while one is downloading is refused, one at a time", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const sender = createAudioSender({ lookup: publicLookup,
    fetchImpl: async () => {
      await gate;
      return audioResponse();
    },
  });
  const first = sender.execute("send_audio", { url: "https://cdn.example.com/one.mp3" });
  const second = await sender.execute("send_audio", { url: "https://cdn.example.com/two.mp3" });
  assert.equal(second.ok, false);
  assert.equal(second.code, "AUDIO_BUSY");
  release();
  assert.equal((await first).ok, true);
});

test("a file over the size cap is refused before it is stored", async () => {
  const big = Buffer.alloc(50 * 1024 * 1024 + 1);
  const sender = createAudioSender({ lookup: publicLookup, fetchImpl: async () => audioResponse(big) });
  const result = await sender.execute("send_audio", { url: "https://cdn.example.com/huge.mp3" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AUDIO_TOO_LARGE");
});

test("newestEnclosure reads the first item's audio and refuses a feed without one", () => {
  assert.deepEqual(newestEnclosure(FEED), { url: "https://cdn.example.com/ep12.mp3", title: "Episode 12" });
  assert.throws(() => newestEnclosure("<rss><channel></channel></rss>"), /no episodes/);
  assert.throws(() => newestEnclosure("<rss><item><title>no audio</title></item></rss>"), /no audio file/);
});
