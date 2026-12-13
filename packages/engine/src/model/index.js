import { createAnthropicModel } from "./anthropic.js";
import { createOpenAiCompatibleModel } from "./openaiCompatible.js";

export { ModelError } from "./errors.js";

/** The one place a config becomes a model. `generate` ignores the harness's `task` field. */
export function createModel(config, deps = {}) {
  let adapter;
  if (config.provider === "anthropic") adapter = createAnthropicModel({ model: config.model, apiKey: config.apiKey, baseUrl: config.baseUrl, ...deps });
  else if (config.provider === "openai-compatible" || config.provider === "ollama")
    adapter = createOpenAiCompatibleModel({ model: config.model, apiKey: config.apiKey, baseUrl: config.baseUrl, ...deps });
  else throw new Error(`Unknown provider "${config.provider}". Use anthropic, openai-compatible or ollama.`);
  return { label: `${config.provider}:${config.model}`, generate: (request) => adapter.generate(request) };
}
