import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../../lib/spectra/db.js";
import { createPairingCode } from "../../lib/spectra/devices.js";
import { createSpectraApi } from "../../lib/spectra/api/server.js";

/**
 * The API on a temporary database, web auth off (as on the live server), with one paired phone.
 * `get/post/patch/del` send the phone's bearer token and return the fetch Response.
 */
export async function withAppApi(run, { runtime = {}, env = {}, api: apiOptions = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-app-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const api = createSpectraApi({
    db,
    runtime: { events: new EventEmitter(), ...runtime },
    env: { SPECTRA_WEB_NO_AUTH: "true", SPECTRA_WEB_ORIGIN: "http://localhost:5173", ...env },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
    ...apiOptions,
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  const paired = await (
    await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: createPairingCode(db).code, name: "Pixel" }),
    })
  ).json();
  const call = (method) => (url, body, extraHeaders = {}) =>
    fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${paired.token}`,
        ...(body === undefined || Buffer.isBuffer(body) ? {} : { "content-type": "application/json" }),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
  try {
    await run({
      base,
      db,
      token: paired.token,
      deviceId: paired.deviceId,
      get: call("GET"),
      post: call("POST"),
      put: call("PUT"),
      patch: call("PATCH"),
      del: call("DELETE"),
    });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
