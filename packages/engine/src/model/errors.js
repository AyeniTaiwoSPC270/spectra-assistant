export class ModelError extends Error {
  constructor(message, { code = "BAD_RESPONSE", status = null, retryable = false, retryAfterMs = null } = {}) {
    super(message);
    this.name = "ModelError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Replace a key wherever a provider echoed it back. Keys shorter than 8 characters are not worth matching. */
export function redactKey(text, key) {
  const value = String(text ?? "");
  if (!key || String(key).length < 8) return value;
  return value.split(String(key)).join("[key]");
}

/** One mapping from an HTTP status to what the owner should be told. */
export function errorForStatus(status, providerMessage, key) {
  const detail = redactKey(String(providerMessage ?? ""), key).slice(0, 300);
  const suffix = detail ? ` (${detail})` : "";
  if (status === 401 || status === 403)
    return new ModelError(`The provider rejected the API key${suffix}. Check it with /setup or in ~/.spectra-code/config.json.`, { code: "BAD_KEY", status });
  if (status === 404) return new ModelError(`The provider does not know that model${suffix}. Check the model name with /model.`, { code: "NO_SUCH_MODEL", status });
  if (status === 429) return new ModelError(`The provider is rate-limiting this key${suffix}.`, { code: "RATE_LIMITED", status, retryable: true });
  if (status >= 500) return new ModelError(`The provider had an error (HTTP ${status})${suffix}.`, { code: "PROVIDER_DOWN", status, retryable: true });
  return new ModelError(`The provider refused the request (HTTP ${status})${suffix}.`, { code: "BAD_REQUEST", status });
}
