import { audit } from "../actions.js";
import { createCodeSessions as createEngineSessions } from "../../../packages/engine/src/session.js";

// The server writes session events to its own audit_log; the engine takes the writer as a seam.
export const createCodeSessions = (options) => createEngineSessions({ auditFn: audit, ...options });
