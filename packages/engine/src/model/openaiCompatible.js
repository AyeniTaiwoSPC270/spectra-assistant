import { ModelError, errorForStatus, redactKey } from "./errors.js";

const RETRIES = 2;

/** Any server that speaks POST /chat/completions: OpenAI, OpenRouter, Ollama, LM Studio, and so on. */
export function createOpenAiCompatibleModel({ apiKey = "", baseUrl, model, fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const url = `${String(baseUrl).replace(/\/+$/, "")}/chat/completions`;

  async function once(body, signal) {
    const headers = { "content-type": "application/json" };
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    let response;
    try {
      response = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(body), signal });
    } catch (error) {
      if (signal?.aborted) throw new ModelError("The request was stopped.", { code: "NETWORK" });
      throw new ModelError(`Could not reach the provider: ${redactKey(error?.message, apiKey)}`, { code: "NETWORK", retryable: true });
    }
    if (!response.ok) {
      let message = "";
      try {
        const parsed = await response.json();
        message = parsed?.error?.message ?? parsed?.message ?? "";
      } catch {
        // The body was not JSON; the status is enough.
      }
      const retryAfter = Number(response.headers?.get?.("retry-after"));
      const error = errorForStatus(response.status, message, apiKey);
      if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfterMs = retryAfter * 1000;
      throw error;
    }
    return response;
  }

  return {
    async generate({ system, messages, tools = [], maxTokens = 4096, onText = null, signal = null }) {
      const body = { model, messages: [{ role: "system", content: system ?? "" }, ...messages], max_tokens: maxTokens };
      if (tools.length) body.tools = tools;
      if (onText) {
        body.stream = true;
        body.stream_options = { include_usage: true };
      }
      let response;
      for (let attempt = 0; ; attempt += 1) {
        try {
          response = await once(body, signal);
          break;
        } catch (error) {
          if (!(error instanceof ModelError) || !error.retryable || attempt >= RETRIES) throw error;
          await sleep(error.retryAfterMs ?? 1000 * 2 ** attempt);
        }
      }
      if (onText) return readStream(response, onText);
      let json;
      try {
        json = await response.json();
      } catch {
        throw new ModelError("The provider sent something that was not JSON.", { code: "BAD_RESPONSE" });
      }
      const message = json?.choices?.[0]?.message;
      if (!message) throw new ModelError("The provider sent no answer.", { code: "BAD_RESPONSE" });
      return {
        text: typeof message.content === "string" ? message.content : "",
        // Left in the OpenAI shape, argument string and all: the loop reports a malformed one back to the model.
        toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
        usage: json.usage ? { prompt_tokens: json.usage.prompt_tokens ?? 0, completion_tokens: json.usage.completion_tokens ?? 0 } : null,
        // A bring-your-own-key call cannot be priced here, so the cost cap never fires; the step and time caps do.
        costUsd: 0,
      };
    },
  };
}

/** Read an SSE chat completion: text goes to `onText` as it arrives, tool-call fragments are stitched together. */
async function readStream(response, onText) {
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let usage = null;
  const calls = new Map();
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let json;
      try {
        json = JSON.parse(data);
      } catch {
        continue;
      }
      if (json.usage) usage = { prompt_tokens: json.usage.prompt_tokens ?? 0, completion_tokens: json.usage.completion_tokens ?? 0 };
      const delta = json.choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.content === "string" && delta.content) {
        text += delta.content;
        onText(delta.content);
      }
      for (const part of delta.tool_calls ?? []) {
        const index = part.index ?? 0;
        const slot = calls.get(index) ?? { id: "", name: "", arguments: "" };
        if (part.id) slot.id = part.id;
        if (part.function?.name) slot.name += part.function.name;
        if (part.function?.arguments) slot.arguments += part.function.arguments;
        calls.set(index, slot);
      }
    }
  }
  const toolCalls = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => ({ id: call.id || undefined, type: "function", function: { name: call.name, arguments: call.arguments || "{}" } }));
  return { text, toolCalls, usage, costUsd: 0 };
}
