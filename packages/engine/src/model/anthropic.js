import Anthropic from "@anthropic-ai/sdk";
import { ModelError, errorForStatus, redactKey } from "./errors.js";

function textBlocks(content) {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.filter((part) => part?.type === "text" && part.text).map((part) => ({ type: "text", text: String(part.text) }));
}

/**
 * The loop keeps its conversation in the OpenAI shape. Anthropic wants tool calls as tool_use blocks and
 * the results that follow them together in one user turn, opening with the user.
 */
export function toAnthropicMessages(messages) {
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const message of messages ?? []) {
    if (message?.role === "assistant") {
      const blocks = textBlocks(message.content);
      for (const call of message.tool_calls ?? []) {
        let input = {};
        try {
          input = JSON.parse(call.function?.arguments || "{}");
        } catch {
          // Arguments the model wrote badly earlier in the thread are replayed as empty.
        }
        blocks.push({ type: "tool_use", id: call.id, name: call.function?.name, input });
      }
      push("assistant", blocks);
    } else if (message?.role === "tool") {
      const text = typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
      push("user", [{ type: "tool_result", tool_use_id: message.tool_call_id, content: text || "(empty)" }]);
    } else if (message?.role === "user") {
      push("user", textBlocks(message.content));
    }
  }
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: [{ type: "text", text: "(continued)" }] });
  // Newer models refuse a thread that ends on the assistant's own words.
  if (out.length && out[out.length - 1].role === "assistant") out.push({ role: "user", content: [{ type: "text", text: "(continue)" }] });
  return { messages: out };
}

export function toAnthropicTools(tools) {
  return (tools ?? [])
    .filter((tool) => tool?.function?.name)
    .map((tool) => ({
      name: tool.function.name,
      description: tool.function.description || "",
      input_schema: tool.function.parameters || { type: "object", properties: {} },
    }));
}

function toModelError(error, apiKey) {
  if (error instanceof ModelError) return error;
  const status = Number(error?.status);
  const message = String(error?.error?.error?.message || error?.message || "");
  if (Number.isFinite(status) && status > 0) return errorForStatus(status, message, apiKey);
  return new ModelError(`Could not reach Anthropic: ${redactKey(message, apiKey).slice(0, 200)}`, { code: "NETWORK", retryable: true });
}

/** `client` is injectable for tests; in use it is the SDK with its own retries (2) for 429 and 5xx. */
export function createAnthropicModel({ model, apiKey = "", baseUrl = "", client = null }) {
  const sdk = client ?? new Anthropic({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}) });
  return {
    async generate({ system, messages, tools = [], maxTokens = 4096, onText = null, signal = null }) {
      // No temperature: the newer Claude models reject one outright.
      const body = { model, max_tokens: maxTokens, messages: toAnthropicMessages(messages).messages };
      if (system) body.system = system;
      const converted = toAnthropicTools(tools);
      if (converted.length) body.tools = converted;
      let response;
      try {
        if (onText) {
          const stream = sdk.messages.stream(body, signal ? { signal } : undefined);
          stream.on("text", (delta) => onText(delta));
          response = await stream.finalMessage();
        } else {
          response = await sdk.messages.create(body, signal ? { signal } : undefined);
        }
      } catch (error) {
        throw toModelError(error, apiKey);
      }
      const blocks = Array.isArray(response?.content) ? response.content : [];
      const usage = response?.usage;
      return {
        text: blocks.filter((block) => block.type === "text").map((block) => block.text).join("").trim(),
        toolCalls: blocks.filter((block) => block.type === "tool_use").map((block) => ({ id: block.id, name: block.name, args: block.input || {} })),
        usage: usage ? { prompt_tokens: (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0), completion_tokens: usage.output_tokens || 0 } : null,
        costUsd: 0,
      };
    },
  };
}
