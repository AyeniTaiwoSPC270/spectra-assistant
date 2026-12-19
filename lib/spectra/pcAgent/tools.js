import { z } from "zod";
import { runHandler } from "../invalidArgs.js";

/** What she can say to the PC agent. The yes for a step comes from him in chat and arrives as pc_approve. */

const NOT_CONFIGURED = {
  ok: false,
  code: "PC_NOT_CONFIGURED",
  message: "I have no PC link set up. You set SPECTRA_PC_TOKEN and SPECTRA_PC_LINK_PORT on the server and SPECTRA_PC_LINK_URL on the PC, then restart both.",
};

const schemas = {
  pc_do: z.object({ task: z.string().trim().min(3).max(500) }).strict(),
  pc_approve: z.object({ id: z.string().trim().min(1).max(40), decision: z.enum(["yes", "no"]) }).strict(),
  pc_auto: z
    .object({ action: z.enum(["start", "stop"]), minutes: z.number().int().optional() })
    .strict()
    .refine((v) => v.action === "stop" || v.minutes !== undefined, { path: ["minutes"], message: "minutes is required to start" }),
  pc_stop: z.object({}).strict(),
};

const toolDefinitions = [
  {
    type: "function",
    function: {
      name: "pc_do",
      description:
        "Do a task on his Windows PC by looking at its screen and acting one step at a time. Give the task in plain words (open Notepad and write the shopping list). A small window on his PC shows while she works. Looking is free; clicking, typing and pressing keys need his yes unless auto mode is on, and sending, deleting, installing and changing settings always need it. Payments, passwords, banking and security prompts are refused for good. If the result says needs_approval, ask him in plain words and only then call pc_approve. She can misread the screen, so say what she did, never promise it is right.",
      parameters: { type: "object", properties: { task: { type: "string", description: "What to do on the PC, in plain words." } }, required: ["task"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "pc_approve",
      description: "Answer a step that pc_do or an earlier pc_approve said needs his yes. Call it only after he has said yes or no in his own words in this conversation. id is the approvalId from that result; decision is yes or no.",
      parameters: { type: "object", properties: { id: { type: "string" }, decision: { type: "string", enum: ["yes", "no"] } }, required: ["id", "decision"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "pc_auto",
      description: "Turn auto mode on for a set time (5 to 120 minutes) so ordinary steps on his PC need no yes, or turn it off. Only when he asks for it, and name the minutes he said. Sending, deleting, installing, changing settings, payments and passwords still stop.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["start", "stop"] }, minutes: { type: "number", description: "Whole minutes, 5 to 120. Required to start." } }, required: ["action"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "pc_stop",
      description: "Stop whatever she is doing on his PC right now and close the session. Use it the moment he says stop.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

const normalizeTask = (task = "") =>
  String(task)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "");

const say = (text) => ({ ok: true, confirmation: text, text });
const fail = (code, message) => ({ ok: false, code, message, confirmation: message, text: message });

function present(result) {
  if (result.status === "done") return { ...say(result.summary), steps: result.steps };
  if (result.status === "stopped") return say(result.summary);
  if (result.status === "needs_approval" || result.status === "paused") {
    // confirmation and text are appended to the owner's reply, so they are written to him; the model's
    // instructions live in instruction, which only the model sees.
    const text = result.status === "paused" ? result.summary : `Waiting for your yes to ${result.summary}.`;
    const instruction = `Ask him in plain words. If he says yes, call pc_approve with id ${result.approvalId} and decision yes; if no, decision no.`;
    return { ...say(text), instruction, status: result.status, approvalId: result.approvalId };
  }
  const codes = { stuck: "PC_STUCK", refused: "PC_REFUSED", offline: "PC_OFFLINE", busy: "PC_BUSY", expired: "PC_EXPIRED" };
  return fail(codes[result.status] ?? "PC_STUCK", result.summary);
}

export function createPcAgentTools({ enabled, loop, auto }) {
  const guard = (name, run) => async (args) => {
    const input = schemas[name].parse(args);
    return enabled ? run(input) : { ...NOT_CONFIGURED, confirmation: NOT_CONFIGURED.message, text: NOT_CONFIGURED.message };
  };
  const handlers = {
    pc_do: guard("pc_do", async ({ task }) => {
      // Asked again for the same task while a step waits on his yes: show that step again
      // instead of starting over and losing the waiting yes.
      const waiting = loop?.pending?.();
      if (waiting && normalizeTask(waiting.task) === normalizeTask(task)) return present(waiting);
      return present(await loop.run({ task }));
    }),
    pc_approve: guard("pc_approve", async ({ id, decision }) => present(await loop.resume(id, decision))),
    pc_auto: guard("pc_auto", async ({ action, minutes }) => {
      if (action === "stop") {
        auto.stop();
        return say("Auto mode is off. Steps on your PC ask for your yes again.");
      }
      const started = auto.start(minutes);
      if (!started.ok) return fail("BAD_DURATION", "Auto mode runs for a whole number of minutes from 5 to 120.");
      return say(`Auto mode is on for ${started.minutes} minutes. Ordinary steps will not ask. Sending, deleting, installing, changing settings, payments and passwords still stop.`);
    }),
    pc_stop: guard("pc_stop", async () => present(await loop.stop())),
  };
  return {
    toolDefinitions,
    enabled,
    handles: (name) => Object.hasOwn(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
    /** The PC step that waits for his yes, if any. */
    pending: () => loop?.pending?.() ?? null,
  };
}
