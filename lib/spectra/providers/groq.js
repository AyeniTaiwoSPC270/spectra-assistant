import { ProviderRequestError } from "./openrouter.js";
import { parseToolArguments } from "./toolArgs.js";
import { recordProviderLimits } from "../modelUsage.js";

/**
 * Groq, spoken to in its OpenAI-compatible shape.
 *
 * It is here because the free OpenRouter models are unreliably slow: this answers in
 * well under a second with correct tool calls. Its free plan is rate-limited by tokens
 * per minute, so it is a fallback and not the whole engine — see the chain order.
 */
export async function requestGroqCompletion({
  model,
  messages,
  tools = [],
  responseSchema = null,
  maxTokens,
  temperature,
  effort = null,
  db = null,
  env = process.env,
  fetchImpl = fetch,
  timeoutMs = Number(env.PROVIDER_TIMEOUT_MS) || 45_000,
}) {
  const apiKey = env.GROQ_API_KEY;
  if (!apiKey) throw new ProviderRequestError("Groq is not configured", { code: "NO_API_KEY" });

  const baseUrl = (env.GROQ_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  const body = { model, messages, stream: false };
  // The gpt-oss models think before they answer, and on a short budget they can spend the
  // whole thing thinking and return no words at all. Low effort keeps them brief.
  const reasoningEffort = (/^openai\/gpt-oss/.test(model) && ["low", "medium", "high"].includes(effort) ? effort : null) || env.GROQ_REASONING_EFFORT || (/^openai\/gpt-oss/.test(model) ? "low" : null);
  if (reasoningEffort) body.reasoning_effort = reasoningEffort;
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
        throw new ProviderRequestError("Groq request timed out", { code: "TIMEOUT", retryable: true, cause: error });
      }
      throw new ProviderRequestError("Groq request failed", { code: "NETWORK_ERROR", retryable: true, cause: error });
    }

    // Groq says how much of its quota is left on every answer, failed ones included.
    recordProviderLimits(db, "groq", response.headers);
    if (!response.ok) {
      const status = response.status;
      // Groq's 429 carries how long to wait; the chain moves on either way, but the
      // reason is worth keeping honest.
      const retryAfter = Number(response.headers?.get?.("retry-after")) || null;
      throw new ProviderRequestError(`Groq returned HTTP ${status}`, {
        code: status === 429 ? "RATE_LIMITED" : status === 413 ? "REQUEST_TOO_LARGE" : `HTTP_${status}`,
        status,
        // 413 is Groq's other answer for a request over its token ceiling; both mean
        // "not this model, not now", so the chain moves on instead of the turn dying.
        retryable: status === 413 || status === 429 || status >= 500,
        retryAfterMs: retryAfter ? retryAfter * 1000 : null,
        cause: retryAfter ? new Error(`retry after ${retryAfter}s`) : undefined,
      });
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") {
        throw new ProviderRequestError("Groq request timed out while reading the reply", {
          code: "TIMEOUT",
          retryable: true,
          cause: error,
        });
      }
      throw new ProviderRequestError("Groq returned an invalid response", {
        code: "INVALID_PROVIDER_RESPONSE",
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
      throw new ProviderRequestError("Groq response did not contain a chat message", {
        code: "INVALID_PROVIDER_RESPONSE",
      });
    }
    // A message that only carries reasoning has no content at all; that is an empty
    // answer, not a broken response, so the chain moves on instead of giving up.
    const text = typeof message.content === "string" ? message.content : "";

    let toolCalls = [];
    try {
      toolCalls = (message.tool_calls || []).map((call) => ({
        id: call.id,
        name: call.function.name,
        args: parseToolArguments(call.function.arguments),
      }));
    } catch (error) {
      throw new ProviderRequestError("Groq returned malformed tool arguments", {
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
      finishReason: payload?.choices?.[0]?.finish_reason || null,
    };
  } finally {
    clearTimeout(timer);
  }
}
