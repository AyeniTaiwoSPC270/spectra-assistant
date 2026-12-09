/**
 * Builds every tool module the runtime wires up, with injected fakes, so tests can
 * reason about the whole tool surface at once. The wiring lives in
 * lib/spectra/toolRegistry.js so the live check (scripts/livecheck.js) shares it.
 * Nothing here touches the network or a real chat: every link check sees one public address.
 */
import { BASE_ENV, ALL_KEYS, PUBLIC_LOOKUP, buildToolRegistry } from "../../lib/spectra/toolRegistry.js";

export { BASE_ENV, ALL_KEYS, PUBLIC_LOOKUP };

export function buildAllTools(env = BASE_ENV) {
  return buildToolRegistry({ env, lookup: PUBLIC_LOOKUP });
}
