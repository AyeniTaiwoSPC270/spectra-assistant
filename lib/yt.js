import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";

const BIN_DIR = path.resolve("./bin");
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
function getPlatformBinaryName() {
  const platform = process.platform;
  switch (platform) {
    case "win32":
      return "yt-dlp.exe";
    case "darwin":
      return "yt-dlp_macos";
    case "android":
      return "yt-dlp_linux_aarch64";
    case "linux":
      return process.arch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
    default:
      throw new Error(`Unsupported platform: ${platform}`);
  }
}

const bundledYtDlpPath = path.join(BIN_DIR, getPlatformBinaryName());
// Use a locally supplied bundled binary or an administrator-installed yt-dlp on PATH.
// The application never downloads or installs executable code at runtime.
const YT_DLP_PATH = process.env.YT_DLP_PATH || (fs.existsSync(bundledYtDlpPath) ? bundledYtDlpPath : "yt-dlp");

// YouTube answers a datacentre address like this one with "Sign in to confirm you're not
// a bot" on the default web client. The TV client serves the same streams to the same
// address without a session, so it is asked first and the default order is left alone as
// a fallback when YouTube changes its mind.
const YOUTUBE_CLIENT_ARGS = ["--extractor-args", "youtube:player_client=tv_embedded,web"];
const COOKIES_PATH = path.join(__dirname, "../", "cookies.txt");

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** YouTube cookies and client flags mean nothing to the other extractors. */
function isYouTube(url) {
  return /(?:^|\.)(?:youtube\.com|youtu\.be|music\.youtube\.com)$/i.test(hostOf(url));
}

/**
 * Run yt-dlp and hand back its stdout.
 *
 * Used for the searches whose output is a list rather than a file, so the
 * caller gets the text and decides what to keep.
 */
function runYtDlp(args, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(YT_DLP_PATH, args, { shell: false });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("yt-dlp timed out after 1 minute"));
    }, timeoutMs);
    proc.stdout.on("data", (data) => {
      stdout += data.toString();
    });
    proc.stderr.on("data", (data) => {
      stderr += data.toString();
    });
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(stdout);
      reject(new Error(`yt-dlp exited with code ${code}\n${stderr}`));
    });
  });
}

/**
 * The search list as `title\tduration\turl` lines.
 *
 * Kept separate from the process call so the format is checked without a
 * network round trip.
 */
function parseSoundcloudSearch(output) {
  return String(output || "")
    .split(/\r?\n/)
    .map((line) => {
      const [title, duration, url] = line.split("\t");
      const seconds = Number(duration);
      return { title: String(title || "").trim(), seconds, url: String(url || "").trim() };
    })
    .filter((entry) => entry.url && /^https?:\/\//.test(entry.url) && Number.isFinite(entry.seconds));
}

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "feat",
  "ft",
  "official",
  "video",
  "audio",
  "lyrics",
  "lyric",
  "music",
  "song",
  "remix",
]);

function words(value) {
  return new Set(
    String(value || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .split(" ")
      .filter((word) => word.length > 1 && !STOPWORDS.has(word)),
  );
}

/** How much of what he asked for appears in a candidate's title. */
function scoreTrackMatch(query, title) {
  const wanted = words(query);
  if (!wanted.size) return 0;
  const found = words(title);
  let hits = 0;
  for (const word of wanted) if (found.has(word)) hits += 1;
  return hits / wanted.size;
}

/**
 * The candidate that is actually the song he named.
 *
 * SoundCloud search happily returns something merely similar, and its first
 * hit is often a thirty-second preview. A match has to share most of the query
 * words, and a full-length copy is preferred over a snippet when there is one.
 */
function pickSoundcloudTrack(query, tracks, { maxDuration = 600 } = {}) {
  const scored = (tracks || [])
    .filter((track) => track && track.seconds > 0 && track.seconds <= maxDuration)
    .map((track) => ({ ...track, score: scoreTrackMatch(query, track.title) }))
    .filter((track) => track.score >= 0.6);
  if (!scored.length) return null;
  const fullLength = scored.filter((track) => track.seconds >= 60);
  const pool = fullLength.length ? fullLength : scored;
  pool.sort((left, right) => right.score - left.score || right.seconds - left.seconds);
  return pool[0];
}

/**
 * Find the song on SoundCloud and download it as mp3.
 *
 * YouTube refuses most requests from the server's address now, so this is the
 * source `.play` falls back to. Returns null when SoundCloud has nothing within
 * the length limit, and the caller keeps the original YouTube error.
 */
async function soundcloudAudio(query, { maxDuration = 600 } = {}) {
  const text = String(query || "").trim();
  if (!text) return null;
  const output = await runYtDlp([
    "--no-warnings",
    "--flat-playlist",
    "--quiet",
    "--print",
    "%(title)s\t%(duration)s\t%(webpage_url)s",
    `scsearch5:${text}`,
  ]);
  const track = pickSoundcloudTrack(text, parseSoundcloudSearch(output), { maxDuration });
  if (!track) return null;
  const filepath = await ytDlp(track.url, { type: "audio" });
  return { filepath, title: track.title, url: track.url };
}

async function ytDlp(url, options = {}) {
  const { args = [], type = "video" } = options;
  // Cookies are optional: most uploads download fine without a signed-in session, so a
  // missing file must not be the reason playback is refused. The file is also left in
  // place after a download — deleting it made every play after the first one fail.
  // The jar holds YouTube cookies only, so it is not passed to the other extractors.
  const cookieArgs = isYouTube(url) && fs.existsSync(COOKIES_PATH) ? ["--cookies", COOKIES_PATH] : [];
  const youtubeArgs = isYouTube(url) ? YOUTUBE_CLIENT_ARGS : [];
  if (type === "audio") {
    const filename = `${Date.now()}`;
    const filepath = path.join(os.tmpdir(), filename);
    const finalArgs = [
      "-f",
      "bestaudio/best",
      ...youtubeArgs,
      ...cookieArgs,
      "--no-playlist",
      "--no-warnings",
      "--js-runtimes",
      "node",
      "--quiet",
      "-o",
      `${filepath}.%(ext)s`,
      "--playlist-items",
      "1",
      "-x",
      "--audio-format",
      "mp3",
      url,
      ...args,
    ];

    return new Promise((resolve, reject) => {
      const proc = spawn(YT_DLP_PATH, finalArgs, {
        shell: false,
      });
      const timeout = setTimeout(
        () => {
          proc.kill();
          try {
            if (fs.existsSync(filepath)) {
              fs.unlinkSync(filepath);
            }
          } catch (err) {
            console.error("Failed to delete temp video file:", err);
          }
          reject(new Error("yt-dlp timed out after 5 minutes"));
        },
        5 * 60 * 1000,
      );
      let stderr = "";
      proc.stderr.on("data", (data) => {
        stderr += data.toString();
      });

      proc.on("close", (code) => {
        clearTimeout(timeout);
        if (stderr.includes("Sign in to confirm you’re not a bot")) {
          return reject(
            new Error(
              "Sign in to confirm you’re not a bot\nPut a cookies.txt next to config.env (exported from a signed-in browser) and try again.",
            ),
          );
        }
        if (code === 0) {
          const files = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(filename));
          const newPath = path.join(os.tmpdir(), files[0]);
          resolve(newPath);
        } else {
          try {
            if (fs.existsSync(filepath)) {
              fs.unlinkSync(filepath);
            }
          } catch (err) {
            console.error("Failed to delete temp video file:", err);
          }
          reject(new Error(`yt-dlp exited with code ${code}\n${stderr}`));
        }
      });
      proc.on("error", (err) => {
        clearTimeout(timeout);
        try {
          console.error("Error occurred while downloading audio:");
          if (fs.existsSync(filepath)) {
            fs.unlinkSync(filepath);
          }
        } catch (err) {
          console.error("Failed to delete temp video file:", err);
        }
        reject(err);
      });
    });
  } else if (type === "video") {
    const filename = `${Date.now()}`;
    const filepath = path.join(os.tmpdir(), filename);
    const finalArgs = [
      "-f",
      "sd/18/bestvideo[height<=720][vcodec*=h264]+bestaudio[acodec*=aac]/bestvideo[height<=720][vcodec*=h264]+bestaudio[acodec*=mp4a]/bestvideo[height<=720][vcodec*=h264]+bestaudio/bestvideo[height<=720]+bestaudio/bestvideo[vcodec*=h264]+bestaudio[acodec*=aac]/bestvideo[vcodec*=h264]+bestaudio[acodec*=mp4a]/bestvideo[vcodec*=h264]+bestaudio/bestvideo+bestaudio/best",
      ...youtubeArgs,
      ...cookieArgs,
      "--no-playlist",
      "--no-warnings",
      "--add-metadata",
      "--embed-chapters",
      "--js-runtimes",
      "node",
      "--quiet",
      "--merge-output-format",
      "mp4",
      "-o",
      `${filepath}.%(ext)s`,
      "--playlist-items",
      "1",
      url,
      ...args,
    ];
    return new Promise((resolve, reject) => {
      const proc = spawn(YT_DLP_PATH, finalArgs, {
        shell: false,
      });
      const timeout = setTimeout(
        () => {
          proc.kill();
          try {
            if (fs.existsSync(filepath)) {
              fs.unlinkSync(filepath);
            }
          } catch (err) {
            console.error("Failed to delete temp video file:", err);
          }
          reject(new Error("yt-dlp timed out after 5 minutes"));
        },
        5 * 60 * 1000,
      );
      let stderr = "";
      proc.stderr.on("data", (data) => {
        stderr += data.toString();
      });
      proc.on("close", (code) => {
        clearTimeout(timeout);
        if (stderr.includes("Sign in to confirm you’re not a bot")) {
          return reject(
            new Error(
              "Sign in to confirm you’re not a bot\nPut a cookies.txt next to config.env (exported from a signed-in browser) and try again.",
            ),
          );
        }
        if (code === 0) {
          const files = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(filename));
          const newPath = path.join(os.tmpdir(), files[0]);
          resolve(newPath);
        } else {
          try {
            if (fs.existsSync(filepath)) {
              fs.unlinkSync(filepath);
            }
          } catch (err) {
            console.error("Failed to delete temp video file:", err);
          }
          reject(new Error(`yt-dlp exited with code ${code}\n${stderr}`));
        }
      });
      proc.on("error", (err) => {
        clearTimeout(timeout);
        try {
          console.error("Error occurred while downloading video:");
          if (fs.existsSync(filepath)) {
            fs.unlinkSync(filepath);
          }
        } catch (err) {
          console.error("Failed to delete temp video file:", err);
        }
        reject(err);
      });
    });
  } else if (type === "twitter") {
    const filename = `${Date.now()}`;
    const filepath = path.join(os.tmpdir(), filename);
    const finalArgs = [
      // "--merge-output-format",
      // "mp4",
      "--no-playlist",
      "--no-warnings",
      "--add-metadata",
      "--embed-chapters",
      "--quiet",
      "--playlist-items",
      "1",
      "-o",
      `${filepath}.%(ext)s`,
      url,
      ...args,
    ];
    return new Promise((resolve, reject) => {
      const proc = spawn(YT_DLP_PATH, finalArgs, {
        shell: false,
      });
      const timeout = setTimeout(
        () => {
          proc.kill();
          reject(new Error("yt-dlp timed out after 5 minutes"));
        },
        5 * 60 * 1000,
      );
      let stderr = "";
      proc.stderr.on("data", (data) => {
        stderr += data.toString();
      });
      proc.on("close", (code) => {
        clearTimeout(timeout);
        if (code === 0) {
          const files = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(filename));
          const newPath = path.join(os.tmpdir(), files[0]);
          resolve(newPath);
        } else {
          try {
            if (fs.existsSync(filepath)) {
              fs.unlinkSync(filepath);
            }
          } catch (err) {
            console.error("Failed to delete temp video file:", err);
          }
          reject(new Error(`yt-dlp exited with code ${code}\n${stderr}`));
        }
      });
      proc.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
  }
}

/**
 * Download audio from a YouTube URL and return it as a Buffer.
 * @param {String} url video url
 * @returns {Promise<String>} filepath
 * @throws {Error} if yt-dlp fails or returns a non-zero exit code
 */

function ytAudio(url) {
  return ytDlp(url, {
    type: "audio",
  });
}

/**
 * Download video from a YouTube URL and return the file path.
 * @param {String} url video url
 * @returns {Promise<String>} file path
 * @throws {Error} if yt-dlp fails or returns a non-zero exit code
 */

function ytVideo(url) {
  return ytDlp(url, {
    type: "video",
  });
}

/**
 * Download video from a Twitter URL and return the file path.
 * @param {String} url video url
 * @returns {Promise<String>} file path
 * @throws {Error} if yt-dlp fails or returns a non-zero exit code
 */

function twitterVideo(url) {
  return ytDlp(url, {
    type: "twitter",
  });
}

/**
 * The sentence a person can act on when a download fails.
 *
 * The bot-check is the common one, and the raw yt-dlp text (a stack of extractor
 * warnings) told nobody what to do about it.
 */
function ytErrorMessage(error) {
  const raw = String(error?.message || error || "");
  if (/not a bot|sign in to confirm|cookies\.txt/i.test(raw))
    return (
      "YouTube won't serve this download to the server until it has a signed-in session. " +
      "Reply to a cookies.txt exported from a signed-in browser with .ytcookie, then try again."
    );
  const first = raw.split("\n").map((line) => line.trim()).find(Boolean) || "The download failed.";
  return first.slice(0, 220);
}

/**
 * The same downloader settings `.play` uses, for the other places that shell out to it.
 * The audio tool kept calling a bare `yt-dlp` with none of these, so every YouTube link
 * it was given answered with the bot check.
 */
function downloadSettingsFor(url) {
  const youtube = isYouTube(url);
  return [
    ...(youtube ? YOUTUBE_CLIENT_ARGS : []),
    ...(youtube && fs.existsSync(COOKIES_PATH) ? ["--cookies", COOKIES_PATH] : []),
  ];
}

export {
  YT_DLP_PATH as ytDlpBinary,
  downloadSettingsFor,
  ytAudio,
  ytVideo,
  twitterVideo,
  ytErrorMessage,
  soundcloudAudio,
  parseSoundcloudSearch,
  pickSoundcloudTrack,
};
