import { fetchLatestWaWebVersion } from "@whiskeysockets/baileys";

/**
 * The WhatsApp Web version this client announces to the server.
 *
 * Baileys ships a bundled default that lags behind WhatsApp's current release, and a
 * stale announced version makes WhatsApp accept a pairing code on the phone and then
 * refuse to finish the link — the phone shows "couldn't link device" and the socket
 * dies with 408 having never sent a reason. So the current version is fetched at
 * connect time. When the fetch fails the bundled default is used rather than refusing
 * to connect at all, and the caller is told which one it got so it can say so.
 */
export async function resolveWaWebVersion({ fetchVersion = fetchLatestWaWebVersion } = {}) {
  try {
    const version = (await fetchVersion())?.version;
    if (Array.isArray(version) && version.length === 3 && version.every((part) => Number.isInteger(part)))
      return { version, source: "whatsapp" };
  } catch {
    // Falls through to the bundled default: a version fetch is never worth a failed start.
  }
  return { version: null, source: "bundled" };
}

/** makeWASocket option, omitted entirely when there is no fetched version. */
export function versionOption(version) {
  return version ? { version } : {};
}
