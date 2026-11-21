/**
 * Turn a failed reply into something the owner can act on.
 * The provider error codes are set in providers/openrouter.js.
 */
export function describeReplyFailure(error) {
  const code = String(error?.code || "");
  const status = Number(error?.status) || null;

  if (code === "NO_MODEL_CONFIGURED")
    return "No model is configured for Spectra chat yet. Set SPECTRA_ROUTE_CHAT in the server environment.";

  if (code === "HTTP_429" || status === 429)
    return "I've hit the model's request limit for today. It resets at midnight UTC — try me again after that.";

  if (code === "TIMEOUT") return "The model took too long to answer. Nothing was lost — ask me again.";

  if (code === "HTTP_401" || code === "HTTP_403" || status === 401 || status === 403)
    return "My model API key was rejected. It needs checking in the server environment.";

  if (code === "NETWORK_ERROR")
    return "I couldn't reach the model right now. That's usually brief — try again in a minute.";

  if (status !== null && status >= 500)
    return "My model provider is having trouble on their side. Try again in a minute.";

  // The free models sometimes come back with nothing at all, or with a tool call whose
  // arguments are not valid JSON. Both have already been retried across the chain by
  // the time this is reached, and neither is anything he did wrong.
  if (code === "EMPTY_COMPLETION") return "The model answered with nothing that time. Nothing was sent — ask me again.";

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
