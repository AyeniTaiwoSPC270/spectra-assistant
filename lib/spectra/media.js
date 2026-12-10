import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import sharp from "sharp";
import satori from "satori";
import { html as satoriHtml } from "satori-html";
import { Resvg } from "@resvg/resvg-js";
import PptxGenJS from "pptxgenjs";
import PDFDocument from "pdfkit";
import JSZip from "jszip";
import { extractPdfText } from "./toolbelt.js";
import { renderDocx } from "./docs.js";
import { ConvertError, convertMedia } from "./mediaConvert.js";
import { convertData } from "./dataConvert.js";
import { convertSpreadsheet } from "./spreadsheet.js";
import { convertArchive } from "./archiveConvert.js";
import { downloadLink, ocr, officeToPdf, pdfToImages, runProgram } from "./externalConvert.js";

const MEDIA_MIME = {
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg; codecs=opus", m4a: "audio/mp4",
  gif: "image/gif", mp4: "video/mp4", webm: "video/webm",
};
const mimeOfMedia = (format) => MEDIA_MIME[format] || "application/octet-stream";

/**
 * The file workshop: pictures she draws herself from markup or code, pictures
 * reshaped and made transparent, and documents that change format.
 *
 * Everything runs on this machine — no paid service, no browser. HTML is laid
 * out by satori (flexbox only, text as paths), turned into pixels by resvg, and
 * rewritten by sharp; PDF text comes from the reader the toolbelt already has.
 */

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "fonts");
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_CHARS = 400_000;
// What an Office file may unpack to before it is refused as a zip bomb.
const MAX_OFFICE_UNPACKED_BYTES = 50 * 1024 * 1024;
const MAX_OFFICE_ENTRIES = 2000;
const FETCH_TIMEOUT_MS = 30_000;
const FILE_TTL_MS = 10 * 60_000;
const MAX_HELD_FILES = 8;
const IMAGE_FORMATS = ["png", "jpeg", "webp", "avif"];

export class MediaError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MediaError";
    this.code = code;
  }
}

const pictureSchema = z
  .object({
    html: z.string().trim().max(120_000).optional(),
    svg: z.string().trim().max(120_000).optional(),
    width: z.number().int().min(60).max(2400).optional(),
    height: z.number().int().min(60).max(2400).optional(),
    format: z.enum(IMAGE_FORMATS).optional(),
    background: z.string().trim().max(40).optional(),
    quality: z.number().int().min(40).max(100).optional(),
  })
  .strict();

const convertDataSchema = z
  .object({
    source: z.string().trim().min(1).max(2000).optional(),
    format: z.enum(["csv", "json", "xlsx", "srt", "vtt", "zip", "tar.gz"]),
  })
  .strict();

const convertMediaSchema = z
  .object({
    source: z.string().trim().min(1).max(2000).optional(),
    format: z.enum(["mp3", "wav", "ogg", "opus", "m4a", "gif", "mp4", "webm"]),
  })
  .strict();

const convertSpecialSchema = z
  .object({
    kind: z.enum(["pdf_to_images", "read_text", "searchable_pdf", "office_to_pdf", "download_link", "download_audio"]),
    // A link for the two download kinds; otherwise the file, or leave it out for the one he just sent.
    source: z.string().trim().min(1).max(2000).optional(),
    language: z.string().trim().max(20).optional(),
  })
  .strict();

const convertImageSchema = z
  .object({
    // No source means the last picture he sent or tagged, the way she reads "this one".
    source: z.string().trim().min(1).max(2000).optional(),
    format: z.enum(IMAGE_FORMATS).optional(),
    width: z.number().int().min(16).max(4000).optional(),
    height: z.number().int().min(16).max(4000).optional(),
    quality: z.number().int().min(40).max(100).optional(),
    trim: z.boolean().optional(),
    remove_color: z.string().trim().max(40).optional(),
    tolerance: z.number().int().min(1).max(120).optional(),
  })
  .strict();

const convertDocumentSchema = z
  .object({
    // No source means the last file he sent her, which is what "convert that" points at.
    source: z.string().trim().min(1).max(2000).optional(),
    format: z.enum(["docx", "pdf", "md", "txt"]),
    title: z.string().trim().max(200).optional(),
  })
  .strict();

const pdfPageSchema = z
  .object({
    html: z.string().trim().max(120_000).optional(),
    svg: z.string().trim().max(120_000).optional(),
    background: z.string().trim().max(40).optional(),
    quality: z.number().int().min(40).max(100).optional(),
  })
  .strict();

const pdfSchema = z
  .object({
    title: z.string().trim().max(200).optional(),
    pages: z.array(pdfPageSchema).min(1).max(20),
  })
  .strict();

const slidesSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    subtitle: z.string().trim().max(200).optional(),
    theme: z
      .object({
        background: z.string().trim().max(40).optional(),
        accent: z.string().trim().max(40).optional(),
        text: z.string().trim().max(40).optional(),
      })
      .strict()
      .optional(),
    slides: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(200),
            bullets: z.array(z.string().trim().max(400)).max(12).optional(),
            notes: z.string().trim().max(2000).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(30),
  })
  .strict();

export const mediaToolDefinitions = [
  {
    type: "function",
    function: {
      name: "make_picture",
      description:
        "Draw a picture from HTML/CSS or raw SVG code and send it as an image. Use for cards, posters, badges, charts, diagrams, QR-like designs or anything buildable from shapes and text — real files, no model image generator. HTML must use inline styles and flexbox; a div with several children stacks them vertically. Leave the background out for a transparent PNG.",
      parameters: {
        type: "object",
        properties: {
          html: { type: "string", description: "HTML markup with inline styles, laid out as flexbox." },
          svg: { type: "string", description: "Raw SVG markup instead of HTML, starting with <svg." },
          width: { type: "integer", description: "Pixels wide, 1080 by default." },
          height: { type: "integer", description: "Pixels tall. HTML needs it; SVG uses its own size." },
          format: {
            type: "string",
            enum: IMAGE_FORMATS,
            description: "png by default; jpeg and webp are smaller, avif smallest.",
          },
          background: {
            type: "string",
            description: "Background colour like #ffffff or transparent to leave it see-through.",
          },
          quality: { type: "integer", description: "For jpeg/webp/avif, 90 by default." },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "convert_data",
      description:
        "Convert data files: csv to json or xlsx, json (a list of records) to csv, an Excel file (.xlsx) to csv (first sheet), a contacts file (.vcf) to csv, a calendar file (.ics) to csv, subtitles between .srt and .vtt, or an archive between .zip and .tar.gz. It reads a public link, or the file he just sent: leave `source` out for that. Every result says what was kept and lost.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string", description: "Public http(s) link to the file. Leave it out to use the file he just sent me." },
          format: { type: "string", enum: ["csv", "json", "xlsx", "srt", "vtt", "zip", "tar.gz"], description: "What to produce." },
        },
        required: ["format"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "convert_special",
      description:
        "Conversions that need a helper program on this machine: `pdf_to_images` (a PDF's pages as pictures in a zip), `read_text` (the words in a photo, a screenshot or a scanned PDF, as text), `searchable_pdf` (a photo or scan made into a PDF whose words can be searched), `office_to_pdf` (Word, PowerPoint or Excel to a PDF that keeps the layout), `download_link` or `download_audio` (fetch a public video or just its sound from a link). It reads the file he just sent: leave `source` out for that; the download kinds need a public link. If a helper is not installed it says which one, so tell him that plainly. Read text is never perfect: say to check names and numbers.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["pdf_to_images", "read_text", "searchable_pdf", "office_to_pdf", "download_link", "download_audio"] },
          source: { type: "string", description: "Public http(s) link. Leave it out to use the file he just sent me (not for the download kinds)." },
          language: { type: "string", description: "For reading text: a Tesseract language code such as eng or eng+fra. Default eng." },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "convert_media",
      description:
        "Convert audio or video: mp3, wav, ogg, opus or m4a from any of them, mp4 to mp3, a short video to a gif, or mp4 and webm into each other. It reads a public link, or the audio or video he just sent: leave `source` out for that. Every result comes with what was kept and lost. It does not download from YouTube, TikTok and the like.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string", description: "Public http(s) link to the file. Leave it out to use the file he just sent me." },
          format: { type: "string", enum: ["mp3", "wav", "ogg", "opus", "m4a", "gif", "mp4", "webm"], description: "What to produce." },
        },
        required: ["format"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "convert_image",
      description:
        "Reshape a picture from a public link: change its format, resize it, crop its empty edges, or make a flat background transparent. For cutting a person out of a busy photo there is no free local model, so say so plainly instead of promising it.",
      parameters: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description: "Public http(s) link to the picture. Leave it out to use the picture he just sent or tagged.",
          },
          format: {
            type: "string",
            enum: IMAGE_FORMATS,
            description: "png keeps transparency; jpeg has none.",
          },
          width: { type: "integer", description: "Maximum width in pixels, keeps the shape." },
          height: { type: "integer", description: "Maximum height in pixels, keeps the shape." },
          quality: { type: "integer", description: "For jpeg/webp/avif, 90 by default." },
          trim: { type: "boolean", description: "Crop a plain border of one colour." },
          remove_color: {
            type: "string",
            description: "A colour like #ffffff to erase to transparency, for logos and flat backgrounds.",
          },
          tolerance: { type: "integer", description: "How close a pixel must be to that colour, 28 by default." },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "convert_document",
      description:
        "Turn a document into PDF, DOCX, Markdown or plain text. It reads a public link, or the file he just sent — leave `source` out for that. PDF, DOCX, PPTX and EPUB books are read for their words; layout, pictures and columns are not carried over, so never claim a converted file looks identical to the original.",
      parameters: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description: "Public http(s) link to the PDF, DOCX, PPTX, Markdown or text file. Leave it out to use the file he just sent me.",
          },
          format: { type: "string", enum: ["docx", "pdf", "md", "txt"], description: "What to produce. Name it; do not assume." },
          title: { type: "string", description: "Name for the file and its heading." },
        },
        required: ["format"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "make_pdf",
      description:
        "Build a real .pdf from designed pages, and send it as a file. Each page is HTML/CSS or SVG drawn at full page size, so the result looks the way it looks on screen — use this for posters, one-pagers, reports, invoices, certificates and anything he wants as a PDF rather than a picture. Text inside it is drawn, not selectable.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Name for the file, and the PDF's own title." },
          pages: {
            type: "array",
            description: "One entry per page, in order. Up to 20.",
            items: {
              type: "object",
              properties: {
                html: { type: "string", description: "HTML with inline styles, flexbox only, filling the page." },
                svg: { type: "string", description: "Raw SVG instead of HTML." },
                background: { type: "string", description: "Page colour, #ffffff by default." },
                quality: { type: "integer", description: "40–100, 90 by default." },
              },
              additionalProperties: false,
            },
          },
        },
        required: ["pages"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "make_slides",
      description:
        "Build a real PowerPoint deck (.pptx) from a title and a list of slides, and send it as a file. Use when he asks for slides, a deck or a presentation.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Deck title, on the cover slide." },
          subtitle: { type: "string", description: "Optional line under the title." },
          slides: {
            type: "array",
            description: "One entry per slide after the cover.",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                bullets: { type: "array", items: { type: "string" }, description: "Up to twelve short points." },
                notes: { type: "string", description: "Speaker notes." },
              },
              required: ["title"],
              additionalProperties: false,
            },
          },
          theme: {
            type: "object",
            description: "Colours, so the deck looks designed rather than default white.",
            properties: {
              background: { type: "string", description: "Slide background, e.g. #101828." },
              accent: { type: "string", description: "Accent colour for the bar and cover." },
              text: { type: "string", description: "Colour for the words." },
            },
            additionalProperties: false,
          },
        },
        required: ["title", "slides"],
        additionalProperties: false,
      },
    },
  },
];

let fontsPromise = null;

/** satori needs font bytes to turn text into paths; resvg finds system fonts itself. */
function loadFonts() {
  if (!fontsPromise) {
    fontsPromise = (async () => {
      const [regular, bold] = await Promise.all([
        readFile(path.join(FONT_DIR, "inter-400.woff")),
        readFile(path.join(FONT_DIR, "inter-700.woff")),
      ]);
      return [
        { name: "Inter", data: regular, weight: 400, style: "normal" },
        { name: "Inter", data: bold, weight: 700, style: "normal" },
      ];
    })();
  }
  return fontsPromise;
}

function parseColor(value) {
  const text = String(value || "").trim();
  const hex = text.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16),
    ];
  }
  const rgb = text.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  const named = { white: [255, 255, 255], black: [0, 0, 0] }[text.toLowerCase()];
  if (named) return named;
  throw new MediaError("BAD_COLOUR", `I don't know the colour ${text}. Give me a hex value like #ffffff.`);
}

/** Inline styles only, no scripts, no remote stylesheets, so nothing runs. */
function sanitizeMarkup(markup) {
  const cleaned = String(markup || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "")
    .replace(/@import[^;]*;/gi, "");
  if (!cleaned.trim()) throw new MediaError("EMPTY_MARKUP", "There was no markup to draw.");
  return cleaned;
}

/** satori refuses a div with several children unless it is told how they sit. */
function withFlexDefaults(node) {
  if (!node || typeof node !== "object") return node;
  if (node.props) {
    const style = node.props.style || {};
    const children = Array.isArray(node.props.children) ? node.props.children.filter(Boolean) : [];
    if (!style.display) {
      style.display = "flex";
      if (!style.flexDirection) style.flexDirection = "column";
    }
    if (children.length === 1 && !style.flexDirection && style.display === "flex") style.flexDirection = "column";
    node.props.style = style;
    node.props.children = children.map(withFlexDefaults);
  }
  return node;
}

function pictureWidth(svg) {
  const width = svg.match(/<svg[^>]*\bwidth\s*=\s*["']?(\d+(?:\.\d+)?)/i)?.[1];
  const height = svg.match(/<svg[^>]*\bheight\s*=\s*["']?(\d+(?:\.\d+)?)/i)?.[1];
  const viewBox = svg.match(/viewBox\s*=\s*["'][\d.\-\s]+?([\d.]+)\s+([\d.]+)["']/i);
  return {
    width: width ? Math.round(Number(width)) : viewBox ? Math.round(Number(viewBox[1])) : 1080,
    height: height ? Math.round(Number(height)) : viewBox ? Math.round(Number(viewBox[2])) : null,
  };
}

function svgToBuffer(svg, { width, background }) {
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg)) throw new MediaError("BAD_SVG", "That is not SVG markup.");
  if (typeof Resvg !== "function" && typeof Resvg?.default !== "function")
    throw new MediaError("RENDER_UNAVAILABLE", "The picture renderer is not installed.");
  const Renderer = typeof Resvg === "function" ? Resvg : Resvg.default;
  const renderer = new Renderer(svg, {
    fitTo: width ? { mode: "width", value: width } : { mode: "original" },
    ...(background && background !== "transparent" ? { background } : {}),
    font: { loadSystemFonts: true },
  });
  return renderer.render().asPng();
}

async function encodeImage(png, { format = "png", quality, background }) {
  let image = sharp(png);
  if (format === "jpeg")
    return image.flatten({ background: background && background !== "transparent" ? background : "#ffffff" }).jpeg({ quality: quality ?? 90 }).toBuffer();
  if (format === "webp") return image.webp({ quality: quality ?? 90 }).toBuffer();
  if (format === "avif") return image.avif({ quality: quality ?? 60 }).toBuffer();
  return image.png().toBuffer();
}

/**
 * The layout engine is flexbox with inline styles and nothing else. A whole web page —
 * a <style> block, class names, grid or absolute positioning — draws as a stack of
 * unstyled words, which looks like a failure and reads like one. Saying so plainly is
 * what lets her rewrite it instead of handing him a blank picture.
 */
function unsupportedLayout(html) {
  const text = String(html || "");
  if (/<style[\s>]/i.test(text)) return "a <style> block";
  if (/\sclass\s*=/i.test(text)) return "CSS classes";
  if (/display\s*:\s*grid|grid-template/i.test(text)) return "CSS grid";
  if (/position\s*:\s*(absolute|fixed)/i.test(text)) return "absolute positioning";
  if (/float\s*:/i.test(text)) return "floats";
  if (/@media/i.test(text)) return "media queries";
  return null;
}

export async function renderPicture({ html, svg, width, height, format = "png", background, quality } = {}) {
  if (!html && !svg) throw new MediaError("NOTHING_TO_DRAW", "Give me either HTML or SVG to draw.");
  let markup;
  if (svg) {
    markup = sanitizeMarkup(svg);
  } else {
    const unsupported = unsupportedLayout(html);
    if (unsupported)
      throw new MediaError(
        "NEEDS_INLINE_STYLES",
        `That markup uses ${unsupported}, which this renderer cannot lay out. Rewrite the design with inline styles and flexbox only — no <style> block, no classes, no grid, no absolute positioning — or draw it as SVG instead.`,
      );
    const w = width || 1080;
    const h = height || 1080;
    const fonts = await loadFonts();
    try {
      const tree = withFlexDefaults(satoriHtml(sanitizeMarkup(html)));
      markup = await satori(tree, {
        width: w,
        height: h,
        fonts,
        embedFont: true,
        ...(background && background !== "transparent" ? { background } : {}),
      });
    } catch (error) {
      throw new MediaError(
        "LAYOUT_FAILED",
        `I couldn't lay that layout out: ${String(error?.message || "").slice(0, 200)}. If the markup was cut short, send less of it and I will draw a smaller design instead.`,
      );
    }
  }
  const size = pictureWidth(markup);
  const png = svgToBuffer(markup, { width: svg ? width || size.width : width || 1080, background });
  const buffer = await encodeImage(png, { format, quality, background });
  const meta = await sharp(buffer).metadata();
  return { buffer, format, width: meta.width, height: meta.height, mimetype: mimeOf(format), svg: markup };
}

function mimeOf(format) {
  if (format === "jpeg") return "image/jpeg";
  if (format === "webp") return "image/webp";
  if (format === "avif") return "image/avif";
  return "image/png";
}

/** Flat-background cutout: everything close to one colour becomes see-through. */
export async function removeFlatColour(buffer, colour, tolerance = 28) {
  const [r, g, b] = parseColor(colour);
  const limit = (tolerance ?? 28) * 3;
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const distance = Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b);
    if (distance <= limit) data[i + 3] = 0;
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

/**
 * A file she already has on this machine — one he just sent her — is as usable as a
 * link. Only paths inside the project are followed, so a stray argument cannot read
 * `/etc/passwd` or a home directory.
 */
async function readLocalSource(source) {
  const raw = String(source).replace(/^file:\/\//, "");
  const resolved = path.resolve(raw);
  const root = path.resolve(process.cwd());
  const relative = path.relative(root, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative))
    throw new MediaError("BAD_LINK", "That path is outside the folders I can read.");
  let buffer;
  try {
    buffer = await readFile(resolved);
  } catch {
    throw new MediaError("NOT_FOUND", "There is no file at that path.");
  }
  if (!buffer.length) throw new MediaError("EMPTY_DOCUMENT", "That file is empty.");
  if (buffer.length > MAX_SOURCE_BYTES) throw new MediaError("TOO_LARGE", "That file is too big for me to work with.");
  const name = path.basename(resolved);
  return { buffer, type: mimetypeOfName(name), name };
}

function mimetypeOfName(name) {
  const ext = String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "";
  if (ext === "pdf") return "application/pdf";
  if (ext === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (ext === "pptx") return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (["png", "jpg", "jpeg", "webp", "avif", "gif"].includes(ext)) return `image/${ext === "jpg" ? "jpeg" : ext}`;
  if (["txt", "md", "csv", "json", "html", "css", "js", "mjs", "ts", "tsx", "jsx", "py", "sql", "yml", "yaml"].includes(ext))
    return ext === "md" ? "text/markdown" : "text/plain";
  return "application/octet-stream";
}

async function fetchSource(source, { accept } = {}) {
  const value = String(source || "").trim();
  if (!/^https?:\/\//i.test(value)) return readLocalSource(value);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new MediaError("BAD_LINK", "That is not a link I can open.");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new MediaError("BAD_LINK", "Only http and https links work.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetch(url, {
        headers: { Accept: accept || "image/*,application/pdf,*/*;q=0.8", "User-Agent": "Spectra/1.0" },
        redirect: "follow",
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError")
        throw new MediaError("SLOW_SOURCE", "That link took too long to answer.");
      throw new MediaError("UNREACHABLE", "I couldn't reach that link.");
    }
    if (response.status === 404) throw new MediaError("NOT_FOUND", "That link does not exist.");
    if (!response.ok) throw new MediaError("HTTP_ERROR", `That link answered with HTTP ${response.status}.`);
    const declared = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(declared) && declared > MAX_SOURCE_BYTES)
      throw new MediaError("TOO_LARGE", "That file is too big for me to work with.");
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_SOURCE_BYTES) throw new MediaError("TOO_LARGE", "That file is too big for me to work with.");
    return {
      buffer,
      type: String(response.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase(),
      name: path.basename(url.pathname) || "",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function convertImage(args) {
  const input = convertImageSchema.parse(args);
  const format = input.format || "png";
  const { buffer: source } = await fetchSource(input.source, { accept: "image/*" });
  let image = sharp(source, { animated: false });
  const info = await image.metadata();
  if (!info.width) throw new MediaError("NOT_AN_IMAGE", "That link is not a picture I can read.");
  let working = source;
  if (input.remove_color) working = await removeFlatColour(await image.png().toBuffer(), input.remove_color, input.tolerance);
  image = sharp(working, { animated: false });
  const resize = {};
  if (input.width) resize.width = input.width;
  if (input.height) resize.height = input.height;
  if (Object.keys(resize).length) image = image.resize({ ...resize, fit: "inside", withoutEnlargement: true });
  if (input.trim) image = image.trim({ threshold: 10 });
  let output;
  if (format === "jpeg") output = await image.flatten({ background: "#ffffff" }).jpeg({ quality: input.quality ?? 90 }).toBuffer();
  else if (format === "webp") output = await image.webp({ quality: input.quality ?? 90 }).toBuffer();
  else if (format === "avif") output = await image.avif({ quality: input.quality ?? 60 }).toBuffer();
  else output = await image.png().toBuffer();
  const meta = await sharp(output).metadata();
  return { buffer: output, format, width: meta.width, height: meta.height, mimetype: mimeOf(format) };
}

function decodeEntities(text) {
  return String(text)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** The chapter files of an ebook in reading order: container.xml names the package, the package's spine orders the pages. */
async function epubSpine(zip) {
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  const opf = opfPath ? await zip.file(opfPath)?.async("string") : null;
  if (!opf) throw new MediaError("NOT_AN_EBOOK", "That file is not an EPUB I can read.");
  const dir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const hrefs = new Map();
  for (const item of opf.matchAll(/<item\b[^>]*>/g)) {
    const id = item[0].match(/\bid="([^"]*)"/)?.[1];
    const href = item[0].match(/\bhref="([^"]*)"/)?.[1];
    if (id && href) hrefs.set(id, decodeURI(href.split("#")[0]));
  }
  const names = [];
  for (const ref of opf.matchAll(/<itemref\b[^>]*\bidref="([^"]*)"/g)) {
    const href = hrefs.get(ref[1]);
    if (href && /\.(x?html?)$/i.test(href)) names.push(`${dir}${href}`);
  }
  return names;
}

async function officeText(buffer, kind) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new MediaError("NOT_AN_OFFICE_FILE", "That file is not a readable Office document.");
  }
  // A few kilobytes can unpack to gigabytes. The sizes the archive declares are read
  // before anything is inflated, and an archive that would be that large is refused.
  const entries = Object.values(zip.files);
  const declared = entries.reduce((total, entry) => total + (Number(entry?._data?.uncompressedSize) || 0), 0);
  if (entries.length > MAX_OFFICE_ENTRIES || declared > MAX_OFFICE_UNPACKED_BYTES)
    throw new MediaError("DOCUMENT_TOO_LARGE", "That document unpacks to far more than its size; I won't open it.");
  const names =
    kind === "epub"
      ? await epubSpine(zip)
      : kind === "docx"
      ? ["word/document.xml"]
      : Object.keys(zip.files)
          .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
          .sort((a, b) => Number(a.match(/slide(\d+)\.xml/)[1]) - Number(b.match(/slide(\d+)\.xml/)[1]));
  if (!names.length) throw new MediaError("EMPTY_DOCUMENT", "That document had no readable pages.");
  const parts = [];
  for (const name of names) {
    const file = zip.file(name);
    if (!file) continue;
    const xml = await file.async("string");
    const text = decodeEntities(
      xml
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
        .replace(/<\/w:p>|<\/a:p>|<\/p>|<\/div>|<\/h[1-6]>|<\/li>|<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, kind === "epub" ? "" : " "),
    )
      .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
      .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
      .replace(/&nbsp;/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

function kindOf(source, type, name) {
  if (type.includes("pdf") || /\.pdf$/i.test(name)) return "pdf";
  if (type.includes("epub") || /\.epub$/i.test(name)) return "epub";
  if (type.includes("wordprocessingml") || /\.docx$/i.test(name)) return "docx";
  if (type.includes("presentationml") || /\.pptx$/i.test(name)) return "pptx";
  if (type.startsWith("text/") || /\.(md|txt|csv|json|html?|xhtml|css|scss|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|php|sql|sh|yml|yaml|xml|svg|log|ini|toml)$/i.test(name))
    return "text";
  return null;
}

/**
 * The words inside a file he sent. PDFs give up their text layer, Office files their
 * document parts, and anything textual — including code — is read as it is.
 */
export async function readDocumentText(buffer, { mimetype = "", name = "" } = {}) {
  const kind = kindOf(name, mimetype, name);
  if (kind === "pdf") {
    const text = await extractPdfText(buffer);
    return { kind, text: text || "" };
  }
  if (kind === "docx" || kind === "pptx" || kind === "epub") return { kind, text: await officeText(buffer, kind) };
  if (kind === "text") return { kind, text: buffer.toString("utf8") };
  // An image is better described by the vision model than by a byte reader, and the
  // rest is not words at all — the caller gets the kind and decides what to say.
  return { kind: kind || "binary", text: "" };
}

function slug(value, fallback) {
  return (
    String(value || "")
      .normalize("NFKD")
      .replace(/[^\w\s-]+/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 60) || fallback
  );
}

/**
 * Converted words as a real A4 PDF: a heading, then the text wrapped down the page.
 * This is what turning a DOCX or a deck into a PDF means here — the words survive and
 * the original layout does not, which the tool says out loud.
 */
async function renderTextPdf(title, text) {
  const doc = new PDFDocument({ size: "A4", margins: { top: 64, bottom: 64, left: 64, right: 64 } });
  const chunks = [];
  const finished = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.info.Title = title;
  doc.info.Author = "Spectra";
  doc.fontSize(22).text(String(title || "Converted document"), { align: "left" });
  doc.moveDown(0.8);
  doc.fontSize(11).text(String(text || ""), { align: "left", lineGap: 3 });
  doc.end();
  return finished;
}

export async function convertDocument(args) {
  const input = convertDocumentSchema.parse(args);
  if (!input.source)
    throw new MediaError("NO_SOURCE", "I don't have a file to convert — send it to me or give me a link.");
  const fetched = await fetchSource(input.source);
  const kind = kindOf(fetched.name || input.source, fetched.type, fetched.name);
  if (!kind) throw new MediaError("UNSUPPORTED_DOCUMENT", "I can read PDF, DOCX, PPTX, EPUB, Markdown and plain text — that file is none of them.");
  let text;
  if (kind === "pdf") {
    text = await extractPdfText(fetched.buffer);
    if (!text || text.length < 20)
      throw new MediaError("NO_TEXT", "That PDF has no text layer — it looks scanned, so there is nothing to convert.");
  } else if (kind === "docx" || kind === "pptx" || kind === "epub") {
    text = await officeText(fetched.buffer, kind);
  } else {
    text = fetched.buffer.toString("utf8");
  }
  if (text.length > MAX_TEXT_CHARS) text = `${text.slice(0, MAX_TEXT_CHARS)}\n\n[cut off — the rest was too long]`;
  const title = input.title || path.basename(fetched.name || "document").replace(/\.[^.]+$/, "") || "Converted document";
  const markdown = `# ${title}\n\n${text}`;
  if (input.format === "txt") return { buffer: Buffer.from(text, "utf8"), format: "txt", fileName: `${slug(title, "document")}.txt`, mimetype: "text/plain; charset=utf-8" };
  if (input.format === "md") return { buffer: Buffer.from(markdown, "utf8"), format: "md", fileName: `${slug(title, "document")}.md`, mimetype: "text/markdown; charset=utf-8" };
  if (input.format === "pdf")
    return { buffer: await renderTextPdf(title, text), format: "pdf", fileName: `${slug(title, "document")}.pdf`, mimetype: "application/pdf" };
  return {
    buffer: await renderDocx(markdown),
    format: "docx",
    fileName: `${slug(title, "document")}.docx`,
    mimetype: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
}

/** PptxGen and pdfkit both want bare hex; the rest of the file speaks #rrggbb. */
function hexColour(value, fallback) {
  if (!value) return fallback;
  return parseColor(value)
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

// A4 in points: the page the words are laid out on, portrait or landscape.
const A4_PORTRAIT = [595.28, 841.89];
const A4_LANDSCAPE = [841.89, 595.28];

/**
 * Designed pages become a real PDF: each page is laid out and drawn exactly as HTML
 * or SVG says, then placed on an A4 sheet. Text is drawn rather than selectable, which
 * is the price of using no browser and no paid service.
 */
export async function buildPdf(args) {
  const input = pdfSchema.parse(args);
  const doc = new PDFDocument({ autoFirstPage: false, compress: true });
  const chunks = [];
  const finished = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const page of input.pages) {
    if (!page.html && !page.svg) throw new MediaError("EMPTY_MARKUP", "Every page needs its own html or svg.");
    // A4 at 150dpi: sharp enough to print, small enough to send over WhatsApp.
    const picture = await renderPicture({
      html: page.html,
      svg: page.svg,
      width: page.html ? 1240 : undefined,
      height: page.html ? 1754 : undefined,
      format: "jpeg",
      quality: page.quality ?? 90,
      background: page.background || "#ffffff",
    });
    const [pageWidth, pageHeight] = picture.width > picture.height ? A4_LANDSCAPE : A4_PORTRAIT;
    doc.addPage({ size: [pageWidth, pageHeight], margin: 0 });
    const scale = Math.min(pageWidth / picture.width, pageHeight / picture.height);
    const drawWidth = picture.width * scale;
    const drawHeight = picture.height * scale;
    doc.image(picture.buffer, (pageWidth - drawWidth) / 2, (pageHeight - drawHeight) / 2, {
      width: drawWidth,
      height: drawHeight,
    });
  }
  doc.info.Title = input.title || "Spectra";
  doc.info.Author = "Spectra";
  doc.end();
  const buffer = await finished;
  return {
    buffer,
    format: "pdf",
    fileName: `${slug(input.title, "document")}.pdf`,
    mimetype: "application/pdf",
  };
}

export async function buildSlides(args) {
  const input = slidesSchema.parse(args);
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_16x9";
  deck.title = input.title;
  deck.author = "Spectra";
  const background = hexColour(input.theme?.background, "FFFFFF");
  const accent = hexColour(input.theme?.accent, "0055FF");
  const text = hexColour(input.theme?.text, "111111");
  const muted = hexColour(input.theme?.text, "555555");
  const cover = deck.addSlide();
  cover.background = { color: background };
  // A band of colour down the side is what turns a white page into a designed slide.
  cover.addShape("rect", { x: 0, y: 0, w: 0.28, h: 5.63, fill: { color: accent } });
  cover.addText(input.title, { x: 0.6, y: 2.2, w: 8.8, h: 1.3, fontSize: 36, bold: true, color: text });
  if (input.subtitle) cover.addText(input.subtitle, { x: 0.6, y: 3.4, w: 8.8, h: 0.8, fontSize: 18, color: muted });
  for (const slide of input.slides) {
    const page = deck.addSlide();
    page.background = { color: background };
    page.addShape("rect", { x: 0, y: 0, w: 0.28, h: 5.63, fill: { color: accent } });
    page.addText(slide.title, { x: 0.6, y: 0.45, w: 8.8, h: 0.9, fontSize: 28, bold: true, color: text });
    page.addShape("rect", { x: 0.6, y: 1.32, w: 1.4, h: 0.06, fill: { color: accent } });
    if (slide.bullets?.length) {
      page.addText(
        slide.bullets.map((line) => ({ text: line, options: { bullet: { code: "2022" } } })),
        { x: 0.85, y: 1.6, w: 8.3, h: 3.9, fontSize: 18, lineSpacing: 30, color: text },
      );
    }
    if (slide.notes) page.addNotes(slide.notes);
  }
  const buffer = await deck.write({ outputType: "nodebuffer" });
  return {
    buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer),
    format: "pptx",
    fileName: `${slug(input.title, "slides")}.pptx`,
    mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  };
}

/**
 * A picture becomes a WhatsApp sticker: 512 pixels square, see-through where it is not
 * the picture, and small enough for WhatsApp's own limit.
 */
export async function buildSticker(buffer) {
  const sticker = await sharp(buffer, { animated: false })
    .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 80 })
    .toBuffer();
  if (sticker.length > 900_000) throw new MediaError("STICKER_TOO_LARGE", "That picture is too detailed to make a small sticker from.");
  return { buffer: sticker, mimetype: "image/webp" };
}

/** A sticker is a WebP picture; this is the picture inside it. */
export async function stickerToImage(buffer) {
  return sharp(buffer, { animated: false }).png().toBuffer();
}

export function createMediaTools({ db = null, now = Date.now, attachments = null, runExternal = runProgram } = {}) {
  const held = new Map();

  /**
   * A tool that names no source means the thing he just sent. Only a path that was
   * remembered from a message of his is used, so this cannot be pointed elsewhere.
   */
  function withRememberedSource(input, kinds, label) {
    if (input.source) return input;
    const remembered = attachments?.latest(kinds);
    if (!remembered)
      throw new MediaError("NO_SOURCE", `I don't have a ${label} from him yet — he can send it, or give me a link.`);
    return { ...input, source: remembered.path };
  }

  function keep(file, kind, caption) {
    const id = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const at = Number(now());
    for (const [key, value] of held) if (at - value.at > FILE_TTL_MS) held.delete(key);
    held.set(id, { ...file, kind, caption, at });
    while (held.size > MAX_HELD_FILES) held.delete(held.keys().next().value);
    return id;
  }

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // An audit failure must not lose a file.
    }
  }

  async function makePicture(args) {
    const input = pictureSchema.parse(args);
    const picture = await renderPicture(input);
    const id = keep(picture, "image", null);
    return {
      ok: true,
      id,
      kind: "image",
      format: picture.format,
      width: picture.width,
      height: picture.height,
      bytes: picture.buffer.length,
      text: `Picture drawn — ${picture.width}×${picture.height} ${picture.format.toUpperCase()}. It is attached.`,
    };
  }

  async function convertImageTool(args) {
    const input = withRememberedSource(convertImageSchema.parse(args), ["picture"], "picture");
    const picture = await convertImage(input);
    const id = keep(picture, "image", null);
    return {
      ok: true,
      id,
      kind: "image",
      format: picture.format,
      width: picture.width,
      height: picture.height,
      bytes: picture.buffer.length,
      text: `Picture converted — ${picture.width}×${picture.height} ${picture.format.toUpperCase()}. It is attached.`,
    };
  }

  async function convertDataTool(args) {
    const input = withRememberedSource(convertDataSchema.parse(args), ["document"], "data file");
    const fetched = await fetchSource(input.source, { accept: "text/*,application/json,*/*;q=0.5" });
    const name = fetched.name || path.basename(input.source);
    const lowered = String(name).toLowerCase();
    const from = /\.(tar\.gz|tgz)$/.test(lowered) ? "tar.gz" : lowered.match(/\.([a-z0-9]+)$/)?.[1] || "";
    const isArchive = from === "tar.gz" || input.format === "tar.gz" || (from === "zip" && input.format !== "xlsx");
    let file;
    try {
      // Archives and spreadsheets are binary; everything else is text.
      file = isArchive
        ? await convertArchive({ buffer: fetched.buffer, from, to: input.format })
        : from === "xlsx" || input.format === "xlsx"
          ? await convertSpreadsheet({ text: fetched.buffer.toString("utf8"), buffer: fetched.buffer, from, to: input.format })
          : convertData({ text: fetched.buffer.toString("utf8"), from, to: input.format });
    } catch (error) {
      if (error instanceof ConvertError) throw new MediaError(error.code, error.message);
      throw error;
    }
    const fileName = `${String(name).replace(/\.(tar\.gz|tgz|[a-z0-9]+)$/i, "") || "data"}.${input.format}`;
    const mimetypes = { zip: "application/zip", "tar.gz": "application/gzip", csv: "text/csv; charset=utf-8", json: "application/json", srt: "application/x-subrip", vtt: "text/vtt; charset=utf-8", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    const stored = { buffer: file.buffer ?? Buffer.from(file.text, "utf8"), format: file.format, fileName, mimetype: mimetypes[input.format] };
    const id = keep(stored, "document", `Converted to ${file.format.toUpperCase()}.`);
    return {
      ok: true,
      id,
      kind: "document",
      format: file.format,
      fileName,
      bytes: stored.buffer.length,
      text: `${file.format.toUpperCase()} ready (${fileName}). It is attached. ${file.report}`,
    };
  }

  async function convertSpecialTool(args) {
    const parsed = convertSpecialSchema.parse(args);
    const isDownload = parsed.kind === "download_link" || parsed.kind === "download_audio";
    let file;
    try {
      if (isDownload) {
        if (!parsed.source || !/^https?:\/\//i.test(parsed.source)) throw new MediaError("NO_SOURCE", "I need a public link to fetch.");
        file = await downloadLink({ url: parsed.source, audioOnly: parsed.kind === "download_audio", run: runExternal });
      } else {
        const input = withRememberedSource(parsed, ["document", "picture"], "file");
        const { buffer, name } = await fetchSource(input.source, { accept: "application/pdf,image/*,application/*,*/*;q=0.5" });
        const fileName = name || path.basename(input.source);
        if (parsed.kind === "pdf_to_images") file = await pdfToImages({ buffer, name: fileName, run: runExternal });
        else if (parsed.kind === "office_to_pdf") file = await officeToPdf({ buffer, name: fileName, run: runExternal });
        else file = await ocr({ buffer, name: fileName, to: parsed.kind === "searchable_pdf" ? "pdf" : "txt", language: parsed.language || "eng", run: runExternal });
      }
    } catch (error) {
      if (error instanceof ConvertError) throw new MediaError(error.code, error.message);
      throw error;
    }
    const mimetypes = { zip: "application/zip", pdf: "application/pdf", txt: "text/plain; charset=utf-8", mp3: "audio/mpeg", mp4: "video/mp4", webm: "video/webm", mkv: "video/x-matroska", m4a: "audio/mp4" };
    const stored = { buffer: file.buffer, format: file.format, fileName: file.fileName, mimetype: mimetypes[file.format] || "application/octet-stream" };
    const id = keep(stored, "document", `Converted: ${file.fileName}`);
    audit("convert_special", { kind: parsed.kind, bytes: stored.buffer.length });
    return {
      ok: true,
      id,
      kind: "document",
      format: file.format,
      fileName: file.fileName,
      bytes: stored.buffer.length,
      text: `${file.fileName} ready. It is attached. ${file.report}`,
    };
  }

  async function convertMediaTool(args) {
    const input = withRememberedSource(convertMediaSchema.parse(args), ["video", "audio", "document"], "audio or video file");
    const { buffer, name } = await fetchSource(input.source, { accept: "audio/*,video/*,*/*;q=0.5" });
    let file;
    try {
      file = await convertMedia({ buffer, name: name || path.basename(input.source), to: input.format });
    } catch (error) {
      if (error instanceof ConvertError) throw new MediaError(error.code, error.message);
      throw error;
    }
    const id = keep({ ...file, mimetype: mimeOfMedia(file.format) }, "document", `Converted to ${file.format.toUpperCase()}.`);
    return {
      ok: true,
      id,
      kind: "document",
      format: file.format,
      fileName: file.fileName,
      bytes: file.buffer.length,
      text: `${file.format.toUpperCase()} ready (${file.fileName}). It is attached. ${file.report}`,
    };
  }

  async function convertDocumentTool(args) {
    const input = withRememberedSource(convertDocumentSchema.parse(args), ["document", "picture"], "file");
    const file = await convertDocument(input);
    const id = keep(file, "document", `Converted to ${file.format.toUpperCase()}.`);
    return {
      ok: true,
      id,
      kind: "document",
      format: file.format,
      fileName: file.fileName,
      bytes: file.buffer.length,
      text: `${file.format.toUpperCase()} ready (${file.fileName}). It is attached. The words were carried over; the original layout was not.`,
    };
  }

  async function makePdf(args) {
    const input = pdfSchema.parse(args);
    const file = await buildPdf(input);
    const id = keep(file, "document", `PDF — ${input.title || "document"}`);
    return {
      ok: true,
      id,
      kind: "document",
      format: "pdf",
      fileName: file.fileName,
      bytes: file.buffer.length,
      pages: input.pages.length,
      text: `PDF ready — ${input.pages.length} page${input.pages.length === 1 ? "" : "s"}, ${file.fileName}. It is attached.`,
    };
  }

  async function makeSlides(args) {
    const input = slidesSchema.parse(args);
    const file = await buildSlides(input);
    const id = keep(file, "document", `Slides — ${input.title}`);
    return {
      ok: true,
      id,
      kind: "document",
      format: "pptx",
      fileName: file.fileName,
      bytes: file.buffer.length,
      slides: input.slides.length + 1,
      text: `Deck ready — ${input.slides.length + 1} slides, ${file.fileName}. It is attached.`,
    };
  }

  const handlers = {
    make_picture: makePicture,
    convert_image: convertImageTool,
    convert_media: convertMediaTool,
    convert_special: convertSpecialTool,
    convert_data: convertDataTool,
    convert_document: convertDocumentTool,
    make_pdf: makePdf,
    make_slides: makeSlides,
  };

  return {
    toolDefinitions: mediaToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    /** The bytes for an action the model just took; sent once, then forgotten. */
    take(id) {
      const file = held.get(String(id));
      if (!file) return null;
      held.delete(String(id));
      return file;
    },
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError) return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof MediaError) {
          audit(`${name}_failed`, { code: error.code });
          return { ok: false, code: error.code, message: error.message };
        }
        audit(`${name}_failed`, { code: "TOOL_FAILED" });
        return { ok: false, code: "TOOL_FAILED", message: "That file could not be made safely." };
      }
    },
  };
}
