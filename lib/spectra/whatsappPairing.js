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
