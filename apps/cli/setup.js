import { PROVIDERS, saveConfig } from "../../packages/engine/src/index.js";

const DEFAULT_MODELS = { anthropic: "claude-sonnet-5-5", "openai-compatible": "", ollama: "qwen2.5-coder" };

/** True for text that is a key, or too long or spaced out to be a model name. Used so a key pasted at the wrong question is never saved as the model. */
export function looksLikeSecret(value) {
  const text = String(value ?? "").trim();
  return /^(sk[-_]|gsk_|AIza|xai-|ghp_|pk_)/i.test(text) || /\s/.test(text) || text.length > 80;
}

/** Ask for a provider, a model and (when needed) a key and a URL; save them; return the config. */
export async function runSetup({ terminal, home, existing = {} }) {
  terminal.write("\nLet's set up your model. Your key is stored on this computer only, in ~/.spectra-code/config.json.");
  terminal.write(`Providers: ${PROVIDERS.map((name, i) => `${i + 1}) ${name}`).join("  ")}`);
  const pick = String((await terminal.prompt(`Provider [${existing.provider || "anthropic"}]: `)) ?? "").trim();
  const provider = PROVIDERS[Number(pick) - 1] ?? (PROVIDERS.includes(pick) ? pick : existing.provider || "anthropic");
  // A saved model that is really a key (pasted at the wrong question) is neither shown nor kept.
  const fallback = (looksLikeSecret(existing.model) ? "" : existing.model) || DEFAULT_MODELS[provider];
  let model = fallback;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const answer = String((await terminal.prompt(`Model [${fallback || "name"}]: `)) ?? "").trim();
    if (!looksLikeSecret(answer)) {
      model = answer || fallback;
      break;
    }
    terminal.write("That looks like an API key, not a model name. The key goes at the API key question below; here type a model name, for example claude-haiku-5-5.");
  }
  let baseUrl = existing.baseUrl || "";
  if (provider === "openai-compatible") baseUrl = String((await terminal.prompt(`Base URL (for example https://openrouter.ai/api/v1) [${baseUrl}]: `)) ?? "").trim() || baseUrl;
  let apiKey = existing.apiKey || "";
  if (provider !== "ollama") apiKey = String((await terminal.prompt("API key (input is visible; paste and press Enter): ")) ?? "").trim() || apiKey;
  const config = { provider, model, apiKey, baseUrl };
  saveConfig({ home, config });
  terminal.write("Saved. Change it any time with /setup.");
  return config;
}
