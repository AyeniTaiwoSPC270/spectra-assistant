import dc from "node:diagnostics_channel";

/**
 * Counts outgoing requests by host and flags a host that passes a ceiling. It listens to
 * diagnostics channels instead of replacing globalThis.fetch, because the tool modules
 * capture fetch when they are built and web.js compares it with the platform fetch.
 *
 *   undici:request:create    global fetch (host from request.origin)
 *   http.client.request.start  node:http and node:https, which covers web.js's pinned fetch
 *
 * Not counted: git, IMAP/SMTP and other raw sockets. A global fetch request cannot be
 * stopped from its create event, so the caller checks exceeded() between rows.
 */
export function installBudget({ maxPerHost = 40 } = {}) {
  const counts = {};
  let over = null;

  const note = (host, request) => {
    counts[host] = (counts[host] || 0) + 1;
    if (counts[host] > maxPerHost) {
      over ??= host;
      try {
        if (typeof request?.destroy === "function") request.destroy(new Error(`livecheck ceiling: more than ${maxPerHost} calls to ${host}`));
      } catch {
        // The request is already past the point where it can be stopped.
      }
    }
  };

  const onFetch = ({ request }) => {
    let host = "unknown";
    try {
      host = new URL(request.origin).host;
    } catch {
      // Keep "unknown".
    }
    note(host, null);
  };
  const onHttp = ({ request }) => {
    let host = "unknown";
    try {
      host = request.getHeader?.("host") || request.host || "unknown";
    } catch {
      // Keep "unknown".
    }
    note(String(host), request);
  };

  dc.subscribe("undici:request:create", onFetch);
  dc.subscribe("http.client.request.start", onHttp);
  let active = true;
  return {
    counts,
    exceeded: () => over,
    restore() {
      if (!active) return;
      active = false;
      dc.unsubscribe("undici:request:create", onFetch);
      dc.unsubscribe("http.client.request.start", onHttp);
    },
  };
}
