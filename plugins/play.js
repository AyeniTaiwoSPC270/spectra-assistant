import yts from "yt-search";
import { ytAudio, ytErrorMessage, soundcloudAudio } from "../lib/yt.js";
import fs from "fs";
import { fetchBuffer } from "../lib/index.js";
import id3 from "node-id3";
import { print } from "../lib/log.js";

const MAX_DURATION = 10 * 60;

export default {
  name: "play",
  description: "Search and download a song from YouTube",
  category: "Downloaders",
  usage: ".play <song name>",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    const query = args.join(" ");
    if (!query) {
      return sock.sendMessage(chatID, {
        text: "Please provide a song name.",
      });
    }

    let filepath = null;
    let title = query;
    let authorName = "";
    let thumbnail = null;
    let description;
    let youtubeError = null;

    try {
      let video = null;
      try {
        const results = await yts(query);
        video = results.videos.find((v) => v.seconds <= MAX_DURATION) || null;
      } catch (error) {
        print("error", "Play search failed:" + error.message);
      }

      if (video) {
        title = video.title;
        authorName = video.author?.name || "";
        thumbnail = video.image;
        description = video.description;
        await sock.sendMessage(chatID, {
          text: `Downloading: ${title} | ${authorName}\nDuration: ${video.timestamp}\n*© SPECS*`,
          contextInfo: {
            externalAdReply: {
              title: title,
              thumbnailUrl: video.image,
              sourceUrl: video.url,
              mediaType: 1,
              renderLargerThumbnail: true,
            },
          },
        });
        try {
          filepath = await ytAudio(video.url);
        } catch (error) {
          youtubeError = error;
        }
      }

      // YouTube refuses most downloads from the server's address; SoundCloud
      // carries the same tracks and is not blocked, so it is asked next rather
      // than handing the owner a "sign in" message for a song that exists.
      if (!filepath) {
        let fallback = null;
        // The video title carries the artist and mix name that a short query
        // often leaves out, so it is worth a second look when the query misses.
        const searches = [...new Set([query, video?.title].filter(Boolean))];
        for (const search of searches) {
          try {
            fallback = await soundcloudAudio(search, { maxDuration: MAX_DURATION });
          } catch (error) {
            print("error", "Play SoundCloud fallback failed:" + error.message);
          }
          if (fallback) break;
        }
        if (!fallback) throw youtubeError || new Error("No results found.");
        filepath = fallback.filepath;
        title = fallback.title || query;
        authorName = "";
        thumbnail = null;
        description = undefined;
        await sock.sendMessage(chatID, {
          text: `YouTube wouldn't serve that one to my server, so here's the SoundCloud copy: ${title}`,
        });
      }

      const tags = { title, artist: authorName, description };
      // Cover art and tags are decoration; a failed fetch must not cost him the song.
      try {
        if (thumbnail) {
          tags.image = {
            mime: "image/jpeg",
            type: { id: 3, name: "front cover" },
            imageBuffer: await fetchBuffer(thumbnail),
          };
        }
        id3.write(tags, filepath);
      } catch (error) {
        print("error", "Play tagging failed:" + error.message);
      }

      const buffer = fs.readFileSync(filepath);
      if (!buffer || buffer.length === 0) {
        return sock.sendMessage(chatID, {
          text: "Downloaded file is empty",
        });
      }
      await sock.sendMessage(chatID, {
        audio: buffer,
        mimetype: "audio/mpeg",
        fileName: `${title}.mp3`,
      });
    } catch (e) {
      print("error", "Play Error:" + e.stack);
      await sock.sendMessage(chatID, { text: ytErrorMessage(e) });
    } finally {
      if (filepath) {
        try {
          fs.unlinkSync(filepath);
        } catch (error) {
          print("error", "Failed to delete temp video file:" + error.message);
        }
      }
    }
  },
};
