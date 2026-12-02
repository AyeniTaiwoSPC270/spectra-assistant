import Anthropic from "@anthropic-ai/sdk";
import { ProviderRequestError } from "./openrouter.js";
import { parseToolArguments } from "./toolArgs.js";

const DEFAULT_MAX_TOKENS = 4096;
const REFUSES_TEMPERATURE = /claude-(haiku|sonnet|opus|fable)-5/i;
const JSON_ONLY = "Reply with one JSON object only, no prose and no code fences.";

/** Pull the mime type and bytes out of a data: URL; anything else is a plain URL. */
function imageSource(url) {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(String(url || ""));
  if (match) return { type: "base64", media_type: match[1], data: match[2] };
  return { type: "url", url: String(url) };
}

function userBlocks(content) {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return [];
  const blocks = [];
  for (const part of content) {
    if (typeof part === "string") blocks.push({ type: "text", text: part });
    else if (part?.type === "text") blocks.push({ type: "text", text: String(part.text ?? "") });
    else if (part?.type === "image_url") blocks.push({ type: "image", source: imageSource(part.image_url?.url ?? part.image_url) });
  }
  return blocks.filter((block) => block.type !== "text" || block.text);
}

/**
 * Spectra speaks the OpenAI chat shape everywhere else, so this turns it into
 * Anthropic's: system text lifted out, tool calls as tool_use blocks, and the
 * results that follow them folded into one user turn (the API wants them together).
 */
export function toAnthropicMessages(messages) {
  const system = [];
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const message of messages || []) {
    if (message?.role === "system") {
      const text = typeof message.content === "string" ? message.content : userBlocks(message.content).map((b) => b.text || "").join("");
      if (text) system.push(text);
    } else if (message?.role === "assistant") {
      const blocks = userBlocks(message.content).filter((block) => block.type === "text");
      for (const call of message.tool_calls || []) {
        let input = {};
        try {
          input = parseToolArguments(call.function?.arguments);
        } catch {
          // Arguments she wrote badly earlier in the thread are replayed as empty.
        }
        blocks.push({ type: "tool_use", id: call.id, name: call.function?.name, input });
      }
      push("assistant", blocks);
    } else if (message?.role === "tool") {
      const text = typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
      push("user", [{ type: "tool_result", tool_use_id: message.tool_call_id, content: text || "(empty)" }]);
    } else if (message?.role === "user") {
      push("user", userBlocks(message.content));
    }
  }
  // The conversation must open with the user's turn.
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: [{ type: "text", text: "(continued)" }] });
  // Newer Claude models refuse a conversation that ends on her own words (no prefill),
  // which is what a thread looks like when she is asked to speak again unprompted.
  if (out.length && out[out.length - 1].role === "assistant")
    out.push({ role: "user", content: [{ type: "text", text: "(continue)" }] });
  return { system: system.join("\n\n"), messages: out };
}

export function toAnthropicTools(tools) {
  return (tools || [])
    .filter((tool) => tool?.function?.name)
    .map((tool) => ({
      name: tool.function.name,
      description: tool.function.description || "",
      input_schema: tool.function.parameters || { type: "object", properties: {} },
    }));
}

function retryAfterMs(error) {
  const seconds = Number(error?.headers?.get?.("retry-after") ?? error?.headers?.["retry-after"]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

function toProviderError(error, signal) {
  if (error instanceof ProviderRequestError) return error;
  if (signal?.aborted || error instanceof Anthropic.APIConnectionTimeoutError || error?.name === "AbortError")
    return new ProviderRequestError("Anthropic request timed out", { code: "TIMEOUT", retryable: true, cause: error });
  if (error instanceof Anthropic.APIConnectionError)
    return new ProviderRequestError("Anthropic request failed", { code: "NETWORK_ERROR", retryable: true, cause: error });
  if (error instanceof Anthropic.APIError && typeof error.status === "number") {
    const status = error.status;
    const providerMessage = String(error.error?.error?.message || error.message || "").slice(0, 500) || null;
    // Same policy as OpenRouter: a bad key stops the chain, a refused request moves on.
    const modelRefused = status === 404 || status === 400 || status === 422;
    return new ProviderRequestError(`Anthropic returned HTTP ${status}${providerMessage ? `: ${providerMessage}` : ""}`, {
      code: status === 429 ? "RATE_LIMITED" : `HTTP_${status}`,
      status,
      retryable: status === 429 || status >= 500 || modelRefused,
      retryAfterMs: retryAfterMs(error),
      providerMessage,
      cause: error,
    });
  }
  return new ProviderRequestError("Anthropic returned an invalid response", {
    code: "INVALID_PROVIDER_RESPONSE",
    retryable: true,
    cause: error,
  });
}

/** Make one Anthropic Messages request and answer in the shape the other providers use. */
export async function requestAnthropicCompletion({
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
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new ProviderRequestError("Anthropic is not configured", { code: "NO_API_KEY" });

  // The provider chain owns retries and timeouts, so the SDK's own are switched off.
  const client = new Anthropic({
    apiKey,
    ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}),
    fetch: fetchImpl,
    maxRetries: 0,
  });

  const converted = toAnthropicMessages(messages);
  const system = [converted.system, responseSchema ? JSON_ONLY : ""].filter(Boolean).join("\n\n");
  const body = {
    model,
    max_tokens: Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : DEFAULT_MAX_TOKENS,
    messages: converted.messages,
  };
  if (system) body.system = system;
  const anthropicTools = toAnthropicTools(tools);
  if (anthropicTools.length) body.tools = anthropicTools;
  // The Claude 5 models refuse a temperature outright ("Extra inputs are not permitted"),
  // which made every request to them a 400 that fell through to the free models. They are
  // sent without one; an older model keeps it, and if any model turns out to refuse it, the
  // request is repeated once without.
  if (Number.isFinite(temperature) && !REFUSES_TEMPERATURE.test(String(model))) body.temperature = temperature;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    try {
      response = await client.messages.create(body, { signal: controller.signal });
    } catch (error) {
      const refused = "temperature" in body && error?.status === 400 && /temperature/i.test(String(error?.message || error?.error?.error?.message || ""));
      if (!refused) throw error;
      delete body.temperature;
      response = await client.messages.create(body, { signal: controller.signal });
    }
  } catch (error) {
    throw toProviderError(error, controller.signal);
  } finally {
    clearTimeout(timer);
  }

  const blocks = Array.isArray(response?.content) ? response.content : [];
  let text = blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
  // Without a JSON mode, a model may still wrap its object in a fence.
  if (responseSchema) text = text.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1").trim();
  const toolCalls = blocks
    .filter((block) => block.type === "tool_use")
    .map((block) => ({ id: block.id, name: block.name, args: block.input || {} }));

  const usage = response?.usage;
  const prompt =
    (usage?.input_tokens || 0) + (usage?.cache_creation_input_tokens || 0) + (usage?.cache_read_input_tokens || 0);
  return {
    text,
    toolCalls,
    model: response?.model || model,
    // Reported in the OpenAI names so usage.js can price it from SPECTRA_MODEL_PRICES.
    usage: usage ? { prompt_tokens: prompt, completion_tokens: usage.output_tokens || 0 } : null,
    costUsd: null,
  };
}
