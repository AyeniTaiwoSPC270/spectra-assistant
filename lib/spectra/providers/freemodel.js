import { ProviderRequestError } from "./openrouter.js";
import { parseToolArguments } from "./toolArgs.js";

/**
 * FreeModel (freemodel.in), spoken to in its OpenAI-compatible shape.
 *
 * Its one endpoint fronts several vendors, so a route names it explicitly as
 * "freemodel:<model-id>" the same way a Groq or Anthropic route does.
 */
export async function requestFreemodelCompletion({
  model,
  messages,
  tools = [],
  responseSchema = null,
  maxTokens,
  temperature,
  env = process.env,
  fetchImpl = fetch,
  timeoutMs = Number(env.PROVIDER_TIMEOUT_MS) || 45_000,
}) {
  const apiKey = env.FREEMODEL_API_KEY;
  if (!apiKey) throw new ProviderRequestError("FreeModel is not configured", { code: "NO_API_KEY" });

  const baseUrl = (env.FREEMODEL_BASE_URL || "https://freemodel.in/v1").replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  const body = { model, messages, stream: false };
  if (Array.isArray(tools) && tools.length > 0) body.tools = tools;
  if (responseSchema) body.response_format = { type: "json_object" };
  if (Number.isInteger(maxTokens) && maxTokens > 0) body.max_tokens = maxTokens;
  if (Number.isFinite(temperature)) body.temperature = temperature;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") {
        throw new ProviderRequestError("FreeModel request timed out", { code: "TIMEOUT", retryable: true, cause: error });
      }
      throw new ProviderRequestError("FreeModel request failed", { code: "NETWORK_ERROR", retryable: true, cause: error });
    }

    if (!response.ok) {
      const status = response.status;
      // The provider's own sentence is what separates a wrong key from a refused
      // request, and only a refusal is worth keeping in the audit log.
      let providerMessage = null;
      try {
        const raw = await response.text();
        try {
          const error = JSON.parse(raw)?.error || {};
          providerMessage = String(error?.message || "").trim().slice(0, 500) || null;
        } catch {
          providerMessage = raw.slice(0, 500) || null;
        }
      } catch {
        // An unreadable body leaves the status as the only evidence.
      }
      const askedSeconds = Number(response.headers?.get?.("retry-after"));
      // A delisted model or a refused parameter belongs to this model, not the next
      // one, so the chain moves on. A refused key (401/403) stops the chain.
      const modelRefused = status === 404 || status === 400 || status === 422;
      throw new ProviderRequestError(
        `FreeModel returned HTTP ${status}${providerMessage ? `: ${providerMessage}` : ""}`,
        {
          code: status === 429 ? "RATE_LIMITED" : `HTTP_${status}`,
          status,
          retryable: status === 429 || status >= 500 || modelRefused,
          retryAfterMs: Number.isFinite(askedSeconds) && askedSeconds > 0 ? askedSeconds * 1000 : null,
          providerMessage,
        },
      );
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") {
        throw new ProviderRequestError("FreeModel request timed out while reading the reply", {
          code: "TIMEOUT",
          retryable: true,
          cause: error,
        });
      }
      throw new ProviderRequestError("FreeModel returned an invalid response", {
        code: "INVALID_PROVIDER_RESPONSE",
        retryable: true,
        cause: error,
      });
    }

    const message = payload?.choices?.[0]?.message;
    if (message && Array.isArray(message.content)) {
      message.content = message.content
        .map((part) => (typeof part === "string" ? part : String(part?.text ?? "")))
        .join("")
        .trim();
    }
    if (!message) {
      throw new ProviderRequestError("FreeModel response did not contain a chat message", {
        code: "INVALID_PROVIDER_RESPONSE",
        retryable: true,
      });
    }
    // A message that only carries reasoning has no content; that is an empty answer,
    // and the chain should move on rather than treating the turn as answered.
    const text = typeof message.content === "string" ? message.content : "";

    let toolCalls = [];
    try {
      toolCalls = (message.tool_calls || []).map((call) => ({
        id: call.id,
        name: call.function.name,
        args: parseToolArguments(call.function.arguments),
      }));
    } catch (error) {
      throw new ProviderRequestError("FreeModel returned malformed tool arguments", {
        code: "INVALID_TOOL_ARGUMENTS",
        retryable: true,
        cause: error,
      });
    }

    return {
      text,
      toolCalls,
      model: payload.model || model,
      usage: payload.usage || null,
      costUsd: Number.isFinite(Number(payload.usage?.cost)) ? Number(payload.usage.cost) : null,
    };
  } finally {
    clearTimeout(timer);
  }
}
