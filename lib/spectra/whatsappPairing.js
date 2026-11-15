/**
 * How the pairing script should react to the socket closing.
 *
 * 515 is "restart required", and WhatsApp sends it *after* a link succeeds: it wants a
 * fresh socket that logs in with the credentials it has just issued, not another pairing
 * attempt. Treating it as a failure throws away a link that already happened — the phone
 * shows a linked device while `creds.json` is still marked unregistered.
 */
export function pairAfterClose(statusCode, { reconnects = 0, maxReconnects = 5 } = {}) {
  if (statusCode === 515 && reconnects < maxReconnects) return "reconnect";
  return "give-up";
}

/**
 * What to do about a session folder that is already on disk.
 *
 * A linked session is worth keeping; the debris of an aborted attempt is not, because
 * WhatsApp answers it with 401 logged-out rather than resuming the link.
 *
 * `registered` alone cannot answer this: Baileys only sets it in the pairing-code flow,
 * so a session linked by scanning a QR stays `registered: false` while being perfectly
 * live. `me` is the field that is always filled in once a device is attached.
 */
export function existingSessionAction(creds) {
  if (creds?.registered === true) return "stop";
  if (creds?.me?.id) return "stop";
  return "clear";
}
