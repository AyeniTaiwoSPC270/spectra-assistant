import { z } from "zod";

/**
 * A tool call whose arguments did not fit, as a result the turn can use. The fields
 * that were wrong are named so the model can correct them once; nothing from zod's
 * internals, and nothing the model sent, is echoed back.
 */
export function invalidToolArgs(error) {
  const fields = (error?.issues || [])
    .slice(0, 4)
    .map((issue) => `${issue.path?.length ? issue.path.join(".") : "arguments"}: ${issue.message}`)
    .join("; ");
  return {
    ok: false,
    code: "INVALID_TOOL_ARGS",
    message: fields ? `Those arguments were not valid (${fields.slice(0, 280)}).` : "Those arguments were not valid.",
  };
}

/** Wraps a tool module's handlers so a bad argument set is a refusal, never a throw. */
export async function runHandler(handlers, name, args) {
  const handler = Object.prototype.hasOwnProperty.call(handlers, name) ? handlers[name] : null;
  if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
  try {
    return await handler(args);
  } catch (error) {
    if (error instanceof z.ZodError) return invalidToolArgs(error);
    throw error;
  }
}
