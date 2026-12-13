import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defaultHome } from "./store.js";

export const PROVIDERS = ["anthropic", "openai-compatible", "ollama"];
const OLLAMA_URL = "http://localhost:11434/v1";
const FILE = "config.json";

const DEFAULTS = {
  provider: "anthropic",
  model: "",
  apiKey: "",
  baseUrl: "",
  // A whole file is often written in one tool call, so the harness default of 4096 truncates real builds.
  maxTokens: 8192,
  maxIterations: 120,
  wallClockMs: 30 * 60_000,
};

const number = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);

/** The file, then the environment on top. Anything unreadable falls back to defaults. */
export function loadConfig({ home = defaultHome(), env = process.env, read = (file) => readFileSync(file, "utf8") } = {}) {
  let saved = {};
  try {
    const parsed = JSON.parse(read(path.join(home, FILE)));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed;
  } catch {
    // No file yet, or a broken one: first-run setup handles it.
  }
  const provider = String(env.SPECTRA_CODE_PROVIDER || saved.provider || DEFAULTS.provider);
  const config = {
    provider: PROVIDERS.includes(provider) ? provider : DEFAULTS.provider,
    model: String(env.SPECTRA_CODE_MODEL || saved.model || DEFAULTS.model),
    apiKey: String(env.SPECTRA_CODE_API_KEY || saved.apiKey || DEFAULTS.apiKey),
    baseUrl: String(env.SPECTRA_CODE_BASE_URL || saved.baseUrl || DEFAULTS.baseUrl),
    maxTokens: number(saved.maxTokens, DEFAULTS.maxTokens),
    maxIterations: number(saved.maxIterations, DEFAULTS.maxIterations),
    wallClockMs: number(saved.wallClockMs, DEFAULTS.wallClockMs),
  };
  if (config.provider === "ollama" && !config.baseUrl) config.baseUrl = OLLAMA_URL;
  return config;
}

export function saveConfig({ home = defaultHome(), config }) {
  mkdirSync(home, { recursive: true });
  const file = path.join(home, FILE);
  const clean = {
    provider: config.provider,
    model: config.model,
    apiKey: config.apiKey ?? "",
    baseUrl: config.baseUrl ?? "",
    ...(config.maxTokens ? { maxTokens: config.maxTokens } : {}),
    ...(config.maxIterations ? { maxIterations: config.maxIterations } : {}),
    ...(config.wallClockMs ? { wallClockMs: config.wallClockMs } : {}),
  };
  writeFileSync(file, `${JSON.stringify(clean, null, 2)}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows has no modes; the file relies on the user profile's permissions and the docs say so.
  }
  return file;
}

export function isConfigured(config) {
  if (!config.model) return false;
  if (config.provider === "ollama") return true;
  if (config.provider === "openai-compatible") return Boolean(config.apiKey && config.baseUrl);
  return Boolean(config.apiKey);
}

/** What is safe to print: the key shows only its last four characters. */
export function describeConfig(config) {
  const key = config.apiKey || "";
  return { ...config, apiKey: key ? `…${key.slice(-4)}` : "" };
}
