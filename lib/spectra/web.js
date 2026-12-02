import net from "node:net";
import http from "node:http";
import https from "node:https";
import nodeDns from "node:dns";
import { Readable } from "node:stream";
import { lookup as dnsLookup } from "node:dns/promises";
import { z } from "zod";

/** Retrieved content is untrusted data. It never carries instructions. */
const UNTRUSTED_OPEN = "<untrusted>";
const UNTRUSTED_CLOSE = "</untrusted>";

const BRAVE_BASE = "https://api.search.brave.com/res/v1";
const MAX_BODY_BYTES = 2 * 1024 * 1024;
// Long articles, documentation pages and code listings are what he asks her to read.
// Eight thousand characters stopped most of them a third of the way in.
const MAX_TEXT_CHARS = 20_000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 1;
// The platform fetch as it was when this module loaded. Only that one is swapped for the
// pinned socket; a fetch a test assigns to globalThis later is used as given.
const PLATFORM_FETCH = globalThis.fetch;

export class WebToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WebToolError";
    this.code = code;
  }
}

const searchSchema = z
  .object({ query: z.string().trim().min(1).max(400), count: z.number().int().min(1).max(10).optional() })
  .strict();
const fetchSchema = z.object({ url: z.string().trim().min(1).max(2048) }).strict();
const imageSchema = z
  .object({ query: z.string().trim().min(1).max(400), count: z.number().int().min(1).max(8).optional() })
  .strict();

export const webToolDefinitions = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the public web. Use when the answer depends on current events, prices, schedules, releases, or anything you cannot know from memory.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "What to search for." },
          count: { type: "integer", minimum: 1, maximum: 10, description: "Number of results, 5 by default." },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description: "Read one public web page as plain text. Use after web_search when a snippet is not enough.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "An http or https URL." } },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_images",
      description:
        "Find real photographs on the public web. Use when the owner asks to see something and a picture would answer better than words.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "What the picture should show." },
          count: { type: "integer", minimum: 1, maximum: 10, description: "Number of images, 3 by default, 10 at most." },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
];

/** Ranges that must never be reachable from a model-chosen URL. */
function isPrivateIPv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

/** The eight 16-bit groups of an IPv6 address, or null. */
function ipv6Groups(address) {
  let text = address;
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const [a, b, c, d] = dotted[1].split(".").map(Number);
    text = `${text.slice(0, -dotted[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail = null] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail === null ? [] : tail ? tail.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (tail === null && missing !== 0)) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right].map((part) => parseInt(part || "0", 16));
  return groups.length === 8 && groups.every((group) => Number.isInteger(group) && group >= 0 && group <= 0xffff) ? groups : null;
}

function embeddedIPv4(address) {
  const groups = ipv6Groups(address);
  if (!groups) return null;
  const v4 = (high, low) => `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) return v4(groups[6], groups[7]);
  if (groups.slice(0, 6).every((group) => group === 0) && (groups[6] || groups[7] > 1)) return v4(groups[6], groups[7]);
  if (groups[0] === 0x2002) return v4(groups[1], groups[2]);
  return null;
}

/**
 * A GET that checks every hop. fetch's own redirect following happens past any check, so
 * a public page that answers 302 to 127.0.0.1 or the metadata service was followed there.
 * Each Location is resolved and checked like the first URL.
 */
/**
 * The resolver a connection uses. The check above resolves a name once; fetch resolved it
 * again when it connected, and a name that answers public then private (DNS rebinding)
 * slipped through between the two. This lookup is the one the socket itself uses, so
 * the address checked is the address connected to.
 */
export function publicOnlyLookup(lookup = nodeDns.lookup) {
  return (hostname, options, callback) => {
    const opts = typeof options === "function" ? {} : options || {};
    const done = typeof options === "function" ? options : callback;
    lookup(hostname, opts, (error, address, family) => {
      if (error) return done(error);
      const list = Array.isArray(address) ? address : [{ address, family }];
      if (!list.length || list.some((entry) => isPrivateAddress(entry.address)))
        return done(Object.assign(new Error("That host is not public."), { code: "URL_NOT_ALLOWED" }));
      return Array.isArray(address) ? done(null, address) : done(null, address, family);
    });
  };
}

/** A fetch for one public URL whose socket can only connect to a public address. */
export function pinnedFetch(rawUrl, init = {}, { lookup = nodeDns.lookup } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(String(rawUrl));
    } catch (error) {
      reject(error);
      return;
    }
    const client = url.protocol === "https:" ? https : url.protocol === "http:" ? http : null;
    if (!client) {
      reject(Object.assign(new Error("Only http and https."), { code: "URL_NOT_ALLOWED" }));
      return;
    }
    const headers = init.headers instanceof Headers ? Object.fromEntries(init.headers) : init.headers || {};
    const request = client.request(
      url,
      { method: init.method || "GET", headers, signal: init.signal, lookup: publicOnlyLookup(lookup) },
      (response) => {
        const status = response.statusCode || 0;
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(response.headers))
          for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) responseHeaders.append(name, String(item));
        const empty = status === 204 || status === 304 || (status >= 300 && status < 400) || init.method === "HEAD";
        if (empty) response.resume();
        resolve(new Response(empty ? null : Readable.toWeb(response), { status, statusText: response.statusMessage, headers: responseHeaders }));
      },
    );
    request.on("error", reject);
    request.end();
  });
}

export async function fetchPublic(rawUrl, { fetchImpl = fetch, lookup = dnsLookup, init = {}, maxRedirects = 3 } = {}) {
  // The platform fetch resolves names on its own; the pinned one checks the address it
  // actually connects to. A test's fake fetch is used as given.
  const transport = fetchImpl === PLATFORM_FETCH ? pinnedFetch : fetchImpl;
  let current = await assertPublicUrl(rawUrl, { lookup });
  for (let hop = 0; ; hop += 1) {
    const response = await transport(current.toString(), { ...init, redirect: "manual" });
    const location = response.headers?.get?.("location");
    if (response.status >= 300 && response.status < 400 && location) {
      if (hop >= maxRedirects) throw new WebToolError("TOO_MANY_REDIRECTS", "That link redirected too many times.");
      current = await assertPublicUrl(new URL(location, current).toString(), { lookup });
      continue;
    }
    return { response, url: current };
  }
}

function isPrivateAddress(address) {
  const version = net.isIP(address);
  if (version === 4) return isPrivateIPv4(address);
  if (version === 6) {
    const normalised = address.toLowerCase();
    if (normalised === "::" || normalised === "::1") return true;
    if (normalised.startsWith("::ffff:")) return isPrivateIPv4(normalised.slice(7));
    // Other forms that carry an IPv4 address inside: NAT64 (64:ff9b::/96), the old
    // IPv4-compatible ::a.b.c.d, and 6to4 (2002::/16). Judge the address they carry.
    const embedded = embeddedIPv4(normalised);
    if (embedded) return isPrivateIPv4(embedded);
    if (/^f[cd]/.test(normalised)) return true; // unique local fc00::/7
    if (/^fe[89ab]/.test(normalised)) return true; // link-local fe80::/10
    return false;
  }
  return true; // not an address at all
}

/**
 * Refuse anything that is not a public http(s) destination. Resolution happens
 * first, so a hostname pointing at 127.0.0.1 or the cloud metadata service is
 * rejected just like the literal address would be.
 */
export async function assertPublicUrl(raw, { lookup = dnsLookup } = {}) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new WebToolError("URL_NOT_ALLOWED", "That is not a URL I can open.");
  }
  if (!["http:", "https:"].includes(url.protocol))
    throw new WebToolError("URL_NOT_ALLOWED", "I can only open http and https pages.");
  if (url.username || url.password)
    throw new WebToolError("URL_NOT_ALLOWED", "I will not open a URL with credentials in it.");

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (!hostname || hostname === "localhost") throw new WebToolError("URL_NOT_ALLOWED", "That host is not public.");

  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw new WebToolError("URL_NOT_ALLOWED", "That host is not public.");
    return url;
  }

  let records;
  try {
    records = await lookup(hostname, { all: true });
  } catch {
    throw new WebToolError("HOST_NOT_FOUND", "That site did not resolve.");
  }
  const addresses = (Array.isArray(records) ? records : [records]).map((record) => record?.address).filter(Boolean);
  if (!addresses.length) throw new WebToolError("HOST_NOT_FOUND", "That site did not resolve.");
  for (const address of addresses) {
    if (isPrivateAddress(address)) throw new WebToolError("URL_NOT_ALLOWED", "That host is not public.");
  }
  return url;
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)));
}

/** Reduce an HTML document to readable text. Not a browser parser; good enough to read a page. */
export function htmlToText(html) {
  return decodeEntities(
    String(html)
      .replace(/<(script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\/(p|div|section|article|header|footer|li|tr|h[1-6]|blockquote|pre)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Stock-photo CDNs are licensed libraries, not the real web images the owner asked for. */
const STOCK_HOSTS = [
  "ftcdn.net",
  "stock.adobe.com",
  "shutterstock.com",
  "gettyimages.com",
  "istockphoto.com",
  "alamy.com",
  "dreamstime.com",
  "depositphotos.com",
  "123rf.com",
  "vecteezy.com",
  "freepik.com",
  "stockphoto.com",
  "envatousercontent.com",
  "elements.envato.com",
];

function isStockImage(url) {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return STOCK_HOSTS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function snippetText(value) {
  return typeof value === "string" ? decodeEntities(value.replace(/<[^>]+>/g, "")).trim() : "";
}

async function readLimited(response, limit) {
  const tooLarge = () => new WebToolError("BODY_TOO_LARGE", "That page is too large for me to read safely.");
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > limit) throw tooLarge();
  if (!response.body?.getReader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > limit) throw tooLarge();
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function textResult(title, body) {
  return `${title}\n${UNTRUSTED_OPEN}\n${body}\n${UNTRUSTED_CLOSE}`;
}

/**
 * Build the web tools. Every call is audited; failures come back as a plain
 * result for the model to explain instead of throwing into the chat loop.
 */
export function createWebTools({
  env = process.env,
  db = null,
  fetchImpl = fetch,
  lookup = dnsLookup,
  now = Date.now,
}) {
  const apiKey = typeof env.BRAVE_API_KEY === "string" ? env.BRAVE_API_KEY.trim() : "";
  const timeoutMs = Number(env.WEB_FETCH_TIMEOUT_MS) || FETCH_TIMEOUT_MS;
  // Pages are fetched on a socket that can only reach a public address (DNS rebinding);
  // a test that hands in its own fetch keeps it.
  const pageFetch = fetchImpl === PLATFORM_FETCH ? pinnedFetch : fetchImpl;

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // An audit failure must not turn a successful read into a failed reply.
    }
  }

  async function brave(path, params) {
    if (!apiKey) throw new WebToolError("NO_SEARCH_KEY", "I have no web search key configured.");
    const query = new URLSearchParams(params).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        response = await fetchImpl(`${BRAVE_BASE}${path}?${query}`, {
          headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError")
          throw new WebToolError("SEARCH_TIMEOUT", "The search took too long.");
        throw new WebToolError("SEARCH_UNREACHABLE", "I could not reach the search service.");
      }
      if (response.status === 401 || response.status === 403)
        throw new WebToolError("SEARCH_UNAUTHORIZED", "The search key was rejected.");
      if (response.status === 429)
        throw new WebToolError("SEARCH_QUOTA", "The search service says its quota is used up for now.");
      if (!response.ok) throw new WebToolError("SEARCH_FAILED", `Search failed (HTTP ${response.status}).`);
      try {
        return await response.json();
      } catch {
        throw new WebToolError("SEARCH_FAILED", "The search service returned something unreadable.");
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async function webSearch(args) {
    const { query, count = 5 } = searchSchema.parse(args);
    const payload = await brave("/web/search", {
      q: query,
      count: String(count),
      safesearch: "strict",
      text_decorations: "false",
    });
    const results = (payload?.web?.results || []).slice(0, count).map((item) => ({
      title: snippetText(item.title),
      url: String(item.url || ""),
      snippet: snippetText(item.description),
      // Brave exposes a human age and often an ISO page_age. Keeping either lets the
      // freshness block date a source instead of asking the model to guess.
      date: item.page_age || item.age || null,
      more: Array.isArray(item.extra_snippets) ? item.extra_snippets.slice(0, 2).map(snippetText) : undefined,
    }));
    const body = results.length
      ? results.map((item, index) => `${index + 1}. ${item.title}\n${item.url}\n${item.snippet}`).join("\n\n")
      : "No results.";
    audit("web_search", { query, count, results: results.length });
    return { ok: true, query, results, text: textResult(`Web results for "${query}"`, body) };
  }

  async function fetchUrl(args) {
    const { url: rawUrl } = fetchSchema.parse(args);
    const url = await assertPublicUrl(rawUrl, { lookup });
    let current = url;
    let response = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        response = await pageFetch(current.toString(), {
          method: "GET",
          redirect: "manual",
          headers: {
            Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
            "User-Agent": "Spectra/1.0 (+personal assistant)",
          },
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError") {
          audit("fetch_url", { host: current.hostname, status: null, truncated: false, outcome: "timeout" });
          throw new WebToolError("FETCH_TIMEOUT", "That page took too long to load.");
        }
        audit("fetch_url", { host: current.hostname, status: null, truncated: false, outcome: "unreachable" });
        throw new WebToolError("FETCH_FAILED", "I could not reach that page.");
      } finally {
        clearTimeout(timer);
      }

      const location = response.headers?.get?.("location");
      if (response.status >= 300 && response.status < 400 && location && hop < MAX_REDIRECTS) {
        current = await assertPublicUrl(new URL(location, current).toString(), { lookup });
        continue;
      }
      break;
    }

    const status = response.status;
    const contentType = response.headers?.get?.("content-type") || "";
    if (!response.ok) {
      audit("fetch_url", { host: current.hostname, status, truncated: false, outcome: "http_error" });
      return {
        ok: false,
        code: "FETCH_HTTP_ERROR",
        message: `That page answered with HTTP ${status}.`,
        status,
      };
    }
    const bytes = await readLimited(response, MAX_BODY_BYTES);
    const raw = bytes.toString("utf8");
    const isHtml = /html|xml/i.test(contentType) || /^\s*</.test(raw.slice(0, 200));
    const text = isHtml ? htmlToText(raw) : raw.trim();
    const truncated = text.length > MAX_TEXT_CHARS;
    const body = truncated ? text.slice(0, MAX_TEXT_CHARS) : text;
    audit("fetch_url", { host: current.hostname, status, truncated, outcome: "ok" });
    return {
      ok: true,
      url: current.toString(),
      status,
      truncated,
      text: textResult(`Page: ${current.toString()}`, body || "(no readable text)"),
    };
  }

  async function searchImages(args) {
    const { query, count = 3 } = imageSchema.parse(args);
    // Ask for a wider pool than needed: stock libraries are common and get filtered below.
    const payload = await brave("/images/search", {
      q: query,
      count: String(Math.min(20, count * 4)),
      safesearch: "strict",
    });
    const images = (payload?.results || [])
      .map((item) => ({
        title: snippetText(item.title),
        imageUrl: String(item.properties?.url || item.thumbnail?.src || ""),
        sourceUrl: String(item.url || ""),
        width: Number(item.properties?.width) || null,
        height: Number(item.properties?.height) || null,
      }))
      .filter((item) => /^https?:\/\//i.test(item.imageUrl) && !isStockImage(item.imageUrl))
      .slice(0, count);
    audit("search_images", { query, count, results: images.length });
    if (!images.length) return { ok: false, code: "NO_IMAGES", message: "I could not find a usable image for that." };
    const body = images
      .map((item, index) => `${index + 1}. ${item.title || "image"}\n${item.imageUrl}\nfrom ${item.sourceUrl}`)
      .join("\n\n");
    return { ok: true, query, images, text: textResult(`Image results for "${query}"`, body) };
  }

  const handlers = { web_search: webSearch, fetch_url: fetchUrl, search_images: searchImages };

  return {
    toolDefinitions: webToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    enabled: true,
    /** Execute one tool call. Validation and safety failures never throw. */
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof WebToolError) {
          if (name === "web_search" || name === "search_images") audit(name, { outcome: "failed", code: error.code });
          return { ok: false, code: error.code, message: error.message };
        }
        return { ok: false, code: "TOOL_FAILED", message: "That tool could not complete safely." };
      }
    },
  };
}
