import { audit } from "../actions.js";
import { createCodeLoop as createEngineLoop } from "../../../packages/engine/src/loop.js";

export * from "../../../packages/engine/src/loop.js";
export const createCodeLoop = (options) => createEngineLoop({ auditFn: audit, ...options });
