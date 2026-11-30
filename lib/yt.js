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

async function ytDlp(url, options = {}) {
  const { args = [], type = "video" } = options;
  const cookiesPath = path.join(__dirname, "../", "cookies.txt");
  // Cookies are optional: most uploads download fine without a signed-in session, so a
  // missing file must not be the reason playback is refused. The file is also left in
  // place after a download — deleting it made every play after the first one fail.
  const cookieArgs = fs.existsSync(cookiesPath) ? ["--cookies", cookiesPath] : [];
  if (type === "audio") {
    const filename = `${Date.now()}`;
    const filepath = path.join(os.tmpdir(), filename);
    const finalArgs = [
      "-f",
      "bestaudio/best",
      ...YOUTUBE_CLIENT_ARGS,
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
      ...YOUTUBE_CLIENT_ARGS,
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

export { ytAudio, ytVideo, twitterVideo, ytErrorMessage };
