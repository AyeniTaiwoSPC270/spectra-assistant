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
 * Only a registered session is worth keeping. An unregistered one is the debris of an
 * aborted attempt: WhatsApp answers it with 401 logged-out rather than resuming the
 * link, so it has to be cleared before a new attempt can work.
 */
export function existingSessionAction(creds) {
  return creds?.registered === true ? "stop" : "clear";
}
