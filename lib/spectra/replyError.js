/**
 * Turn a failed reply into something the owner can act on.
 * The provider error codes are set in providers/openrouter.js.
 */
export function describeReplyFailure(error) {
  const code = String(error?.code || "");
  const status = Number(error?.status) || null;

  if (code === "NO_MODEL_CONFIGURED")
    return "No model is configured for Spectra chat yet. Set SPECTRA_ROUTE_CHAT in the server environment.";

  // A 429 is a per-minute route limit, not a daily wall: saying "daily" was how a
  // five-hour gap looked like a quota he had to wait out. Name it honestly.
  if (code === "HTTP_429" || code === "RATE_LIMITED" || status === 429)
    return "The model routes are rate-limited right now. That is a short per-minute limit, not your daily quota — ask me again in a minute and I'll retry on another route.";

  // 402 means a route's credit or free allowance is spent. Retrying cannot help, so
  // say what to do instead of the generic "try again later".
  if (code === "HTTP_402" || status === 402)
    return "A model route is out of credit or free allowance, so I can't answer until it's topped up or another route takes over. /usage shows what each model has used.";

  if (code === "TIMEOUT") return "The models didn't answer in time, so there's no reply yet. Nothing was sent to anyone — ask me again and I'll retry.";

  if (code === "HTTP_401" || code === "HTTP_403" || status === 401 || status === 403)
    return "My model API key was rejected. It needs checking in the server environment.";

  // Every route in the chain refused the request on size, not on health: nothing was
  // sent, and asking again with less history in the turn is the honest advice.
  if (code === "REQUEST_TOO_LARGE")
    return "That request was too big for the model routes I have. Nothing was sent — ask me again in a fresh message and I'll keep it shorter.";

  if (code === "NETWORK_ERROR")
    return "I couldn't reach the model right now. That's usually brief — try again in a minute.";

  if (status !== null && status >= 500)
    return "My model provider is having trouble on their side. Try again in a minute.";

  // The free models sometimes come back with nothing at all, or with a tool call whose
  // arguments are not valid JSON. Both have already been retried across the chain by
  // the time this is reached, and neither is anything he did wrong.
  if (code === "EMPTY_COMPLETION")
    return "A model came back empty on that one. Nothing was sent — ask me again and I'll put it on another route.";

  if (code === "INVALID_TOOL_ARGUMENTS" || code === "INVALID_PROVIDER_RESPONSE")
    return "I fumbled the details of that one before doing anything. Ask me again and I'll keep it simpler.";

  return "Spectra could not safely prepare a reply. Please try again later.";
}

/**
 * A voice note she could not produce must never pass as sent.
 * These codes come from lib/spectra/tts/groq.js.
 */
export function describeVoiceFailure(code) {
  const reason = String(code || "");

  if (reason === "TTS_QUOTA")
    return "I couldn't make the voice note — the voice service is rate-limited right now. The text above is my reply.";

  if (reason === "TTS_TIMEOUT" || reason === "TTS_NETWORK_ERROR")
    return "I couldn't make the voice note — the voice service didn't answer in time. The text above is my reply.";

  if (reason === "TTS_UNAUTHORIZED" || reason === "TTS_NOT_CONFIGURED")
    return "I couldn't make the voice note — the voice service isn't set up correctly. The text above is my reply.";

  return "I couldn't make the voice note this time. The text above is my reply.";
}
