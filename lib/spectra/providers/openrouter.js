import { parseToolArguments } from "./toolArgs.js";

export class ProviderRequestError extends Error {
  constructor(
    message,
    { code = "PROVIDER_ERROR", status = null, retryable = false, retryAfterMs = null, providerMessage = null, cause } = {},
  ) {
    super(message, { cause });
    this.name = "ProviderRequestError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    // A rate limit says when it is worth trying again; guessing 120s wasted the window.
    this.retryAfterMs = Number.isFinite(retryAfterMs) ? retryAfterMs : null;
    // The provider's own sentence about a refused request. Without it a 400 is
    // indistinguishable from a bad key, a bad model and a bad message shape.
    this.providerMessage = providerMessage;
  }
}

/** Make one OpenRouter Chat Completions request. */
export async function requestOpenRouterCompletion({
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
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new ProviderRequestError("OpenRouter is not configured", { code: "NO_API_KEY" });
  }

  const baseUrl = (env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (env.OPENROUTER_REFERER) headers["HTTP-Referer"] = env.OPENROUTER_REFERER;
  if (env.OPENROUTER_TITLE) headers["X-OpenRouter-Title"] = env.OPENROUTER_TITLE;

  // Asking for usage accounting costs nothing and is the only way to know the real
  // charge for a call. Providers that do not support it simply ignore the field.
  const body = { model, messages, stream: false, usage: { include: true } };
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
        throw new ProviderRequestError("OpenRouter request timed out", {
          code: "TIMEOUT",
          retryable: true,
          cause: error,
        });
      }
      throw new ProviderRequestError("OpenRouter request failed", {
        code: "NETWORK_ERROR",
        retryable: true,
        cause: error,
      });
    }

    if (!response.ok) {
      const status = response.status;
      // The provider's own sentence is the difference between "wrong key" and "wrong
      // message shape"; without it a 400 cannot be fixed from the logs afterwards.
      let providerMessage = null;
      try {
        const raw = await response.text();
        try {
          const error = JSON.parse(raw)?.error || {};
          // OpenRouter wraps an upstream refusal as "Provider returned error" and puts
          // the real sentence in metadata.raw; both are kept, because the wrapper alone
          // says nothing about what was wrong with the request.
          const upstream = error?.metadata?.raw;
          const detail = typeof upstream === "string" ? upstream : upstream ? JSON.stringify(upstream) : "";
          providerMessage =
            [String(error?.message || "").trim(), detail.trim()].filter(Boolean).join(" — ").slice(0, 500) ||
            null;
        } catch {
          providerMessage = raw.slice(0, 500) || null;
        }
      } catch {
        // An unreadable body leaves the status as the only evidence.
      }
      // A slug that was delisted, or a model that refuses our parameters, is this
      // model's problem and not necessarily the next one's: falling through is cheaper
      // than going silent until the config is edited by hand. A refused key (401/403)
      // still stops the chain, because every model would answer the same way.
      const modelRefused = status === 404 || status === 400 || status === 422;
      const askedSeconds = Number(response.headers?.get?.("retry-after"));
      throw new ProviderRequestError(
        `OpenRouter returned HTTP ${status}${providerMessage ? `: ${providerMessage}` : ""}`,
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
      // An abort while the body is still streaming used to look like a malformed
      // answer. It is a timeout, and the difference decides whether a retry helps.
      if (controller.signal.aborted || error?.name === "AbortError") {
        throw new ProviderRequestError("OpenRouter request timed out while reading the reply", {
          code: "TIMEOUT",
          retryable: true,
          cause: error,
        });
      }
      throw new ProviderRequestError("OpenRouter returned an invalid response", {
        code: "INVALID_PROVIDER_RESPONSE",
        retryable: true,
        cause: error,
      });
    }

    const message = payload?.choices?.[0]?.message;
    // Some providers return content as an array of parts instead of a string.
    // Flatten it rather than rejecting a perfectly good answer.
    if (message && Array.isArray(message.content)) {
      message.content = message.content
        .map((part) => (typeof part === "string" ? part : String(part?.text ?? "")))
        .join("")
        .trim();
    }
    if (!message || (typeof message.content !== "string" && message.content !== null)) {
      throw new ProviderRequestError("OpenRouter response did not contain a chat message", {
        code: "INVALID_PROVIDER_RESPONSE",
        retryable: true,
      });
    }

    let toolCalls = [];
    try {
      toolCalls = (message.tool_calls || []).map((call) => ({
        id: call.id,
        name: call.function.name,
        args: parseToolArguments(call.function.arguments),
      }));
    } catch (error) {
      // A model that emits broken JSON for a tool call has not answered him, it has
      // fumbled: the next model in the chain usually writes it correctly, and that is
      // better than a turn that never happens.
      throw new ProviderRequestError("OpenRouter returned malformed tool arguments", {
        code: "INVALID_TOOL_ARGUMENTS",
        retryable: true,
        cause: error,
      });
    }

    return {
      text: message.content || "",
      toolCalls,
      model: payload.model || model,
      usage: payload.usage || null,
      // Real dollars when the provider reports them; the runner falls back to its
      // price table and then to "unknown", never to a silent zero.
      costUsd: Number.isFinite(Number(payload.usage?.cost)) ? Number(payload.usage.cost) : null,
    };
  } finally {
    clearTimeout(timer);
  }
}
