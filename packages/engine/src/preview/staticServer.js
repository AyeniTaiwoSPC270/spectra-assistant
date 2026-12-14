import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { GENERAL_SECRET_PATH, resolveInside } from "../paths.js";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2",
};
const GIT_PATH = /(^|\/)\.git(\/|$)/;

/** Serve one folder on 127.0.0.1 so a plain HTML project can be previewed without any dev server. */
export function startStaticServer({ root, port = 0 }) {
  const server = http.createServer(async (req, res) => {
    const reply = (status, body, type = "text/plain; charset=utf-8") => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (req.method !== "GET" && req.method !== "HEAD") return reply(405, "method not allowed");
    let relative;
    try {
      relative = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "");
    } catch {
      return reply(400, "bad path");
    }
    if (relative === "" || relative.endsWith("/")) relative += "index.html";
    if (GIT_PATH.test(relative)) return reply(404, "not found");
    try {
      let at = resolveInside(root, relative, { secretPattern: GENERAL_SECRET_PATH });
      if (!at.ok) return reply(404, "not found");
      let info = await stat(at.path);
      if (info.isDirectory()) {
        at = resolveInside(root, `${relative}/index.html`, { secretPattern: GENERAL_SECRET_PATH });
        if (!at.ok) return reply(404, "not found");
        info = await stat(at.path);
      }
      if (!info.isFile()) return reply(404, "not found");
      return reply(200, await readFile(at.path), TYPES[path.extname(at.path).toLowerCase()] ?? "application/octet-stream");
    } catch {
      return reply(404, "not found");
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = server.address().port;
      resolve({
        port: actual,
        url: `http://127.0.0.1:${actual}`,
        close() {
          server.close();
          server.closeAllConnections?.();
        },
      });
    });
  });
}
