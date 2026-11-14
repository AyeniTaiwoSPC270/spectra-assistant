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

  return "Spectra could not safely prepare a reply. Please try again later.";
}
