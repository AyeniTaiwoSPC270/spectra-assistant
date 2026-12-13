import { PROVIDERS, saveConfig } from "../../packages/engine/src/index.js";

const DEFAULT_MODELS = { anthropic: "claude-sonnet-5-5", "openai-compatible": "", ollama: "qwen2.5-coder" };

/** Ask for a provider, a model and (when needed) a key and a URL; save them; return the config. */
export async function runSetup({ terminal, home, existing = {} }) {
  terminal.write("\nLet's set up your model. Your key is stored on this computer only, in ~/.spectra-code/config.json.");
  terminal.write(`Providers: ${PROVIDERS.map((name, i) => `${i + 1}) ${name}`).join("  ")}`);
  const pick = String((await terminal.prompt(`Provider [${existing.provider || "anthropic"}]: `)) ?? "").trim();
  const provider = PROVIDERS[Number(pick) - 1] ?? (PROVIDERS.includes(pick) ? pick : existing.provider || "anthropic");
  const modelAnswer = String((await terminal.prompt(`Model [${existing.model || DEFAULT_MODELS[provider] || "name"}]: `)) ?? "").trim();
  const model = modelAnswer || existing.model || DEFAULT_MODELS[provider];
  let baseUrl = existing.baseUrl || "";
  if (provider === "openai-compatible") baseUrl = String((await terminal.prompt(`Base URL (for example https://openrouter.ai/api/v1) [${baseUrl}]: `)) ?? "").trim() || baseUrl;
  let apiKey = existing.apiKey || "";
  if (provider !== "ollama") apiKey = String((await terminal.prompt("API key (input is visible; paste and press Enter): ")) ?? "").trim() || apiKey;
  const config = { provider, model, apiKey, baseUrl };
  saveConfig({ home, config });
  terminal.write("Saved. Change it any time with /setup.");
  return config;
}
