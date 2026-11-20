import { z } from "zod";

/**
 * Spectra's own workers. One message to her is one model loop; a job big enough to
 * split is handed to these instead, two at a time, and their reports come back into the
 * turn she is already having.
 *
 * A worker gets the same tools she has — research, files, even WhatsApp — because the
 * owner asked for them to act, not just read. What it does not get is another worker:
 * fan-out is one level deep on purpose, so a message can never turn into an unbounded
 * tree of model calls on a one-core machine.
 */

const WORKER_PROMPT = [
  "You are one worker inside Spectra, doing one job that the owner already asked for and approved.",
  "Do the job with the tools you have instead of asking questions or describing what you would do.",
  "You cannot delegate further: finish this job yourself.",
  "Never message a third party unless these instructions say to, and never invent a result you did not get.",
  "When you are done, reply with a short report of what you actually did and what you found: at most four sentences, plain text, no markdown.",
].join(" ");

const delegateSchema = z
  .object({
    tasks: z
      .array(
        z
          .object({
            title: z.string().trim().min(2).max(80),
            instructions: z.string().trim().min(3).max(4000),
          })
          .strict(),
      )
      .min(1)
      .max(4),
  })
  .strict();

export const agentToolDefinitions = [
  {
    type: "function",
    function: {
      name: "delegate_tasks",
      description:
        "Hand 1–4 independent jobs to workers and let them run at the same time, then read their reports. Use it when a request has parts that do not depend on each other — research two things, build a PDF while another worker checks facts, look into three questions. Each job must stand alone: a worker only sees its own instructions, not this conversation, so put everything it needs in the instructions. Workers have my own tools, including sending in WhatsApp. The workers start straight away and their reports come back to him as a separate message, so do not wait for them: tell him in one short line that they have started.",
      parameters: {
        type: "object",
        properties: {
          tasks: {
            type: "array",
            description: "One entry per job. Two or three is usually right; four is the most.",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "Short name for the job, used in the report." },
                instructions: {
                  type: "string",
                  description: "Everything that worker needs on its own: what to do, what to look at, what to produce.",
                },
              },
              required: ["title", "instructions"],
              additionalProperties: false,
            },
          },
        },
        required: ["tasks"],
        additionalProperties: false,
      },
    },
  },
];

export function createAgentPool({
  provider,
  toolDefinitions = [],
  executeTool = null,
  maxConcurrency = 2,
  maxRounds = 3,
  deadlineMs = 75_000,
  now = Date.now,
  db = null,
} = {}) {
  if (!provider?.generate) throw new TypeError("An agent pool needs a provider");
  if (typeof executeTool !== "function") throw new TypeError("An agent pool needs executeTool(name, args)");

  // A worker never gets the delegation tool, however the caller built the list.
  const workerTools = toolDefinitions.filter((tool) => tool.function?.name !== "delegate_tasks");
  const concurrency = Math.max(1, Math.min(4, Number(maxConcurrency) || 2));

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // Losing the note must not lose the work.
    }
  }

  /** One job, start to finish, with its own small loop of tool rounds. */
  async function runWorker(job, deadline) {
    const used = [];
    // What the worker made or sent, so the caller can deliver the files afterwards —
    // a design a worker drew is useless if its id is thrown away with the loop.
    const actions = [];
    const messages = [
      { role: "system", content: WORKER_PROMPT },
      { role: "user", content: job.instructions },
    ];
    let last = "";
    for (let round = 0; round <= maxRounds; round += 1) {
      const remaining = deadline - Number(now());
      if (remaining < 5_000)
        return { title: job.title, ok: false, text: last || "Ran out of time before finishing.", used, actions };
      // A worker answers a part of the job, not the whole of it: a small budget keeps
      // two of them from starving the chat model of the same one core.
      const result = await provider.generate({
        task: "chat",
        lane: "owner",
        messages,
        tools: workerTools,
        maxTokens: 1500,
        temperature: 0.4,
        timeoutMs: Math.min(60_000, remaining),
      });
      last = String(result?.text || "").trim() || last;
      if (!result?.toolCalls?.length)
        return { title: job.title, ok: true, text: last || "(the worker said nothing)", used, actions };
      messages.push({
        role: "assistant",
        content: result.text || null,
        tool_calls: result.toolCalls.map((call, index) => ({
          id: call.id || `worker-${round}-${index}`,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        })),
      });
      for (const call of result.toolCalls) {
        used.push(call.name);
        let outcome;
        try {
          outcome = await executeTool(call.name, call.args);
        } catch (error) {
          outcome = { ok: false, code: error?.code || "TOOL_FAILED", message: "That tool failed." };
        }
        audit("agent_tool", { agent: job.title, tool: call.name, ok: outcome?.ok !== false });
        if (outcome?.ok !== false && outcome?.id) actions.push({ name: call.name, result: outcome });
        messages.push({
          role: "tool",
          tool_call_id: call.id || `worker-${round}-${used.length}`,
          content: JSON.stringify(outcome ?? null).slice(0, 4000),
        });
      }
    }
    return { title: job.title, ok: true, text: last || "(the worker used its rounds without a report)", used, actions };
  }

  async function delegate(args) {
    const input = delegateSchema.parse(args);
    const deadline = Number(now()) + Math.max(20_000, Number(deadlineMs) || 75_000);
    const reports = new Array(input.tasks.length);
    let next = 0;
    // Two workers at a time: the machine has one core, and the chat model still has to
    // answer him while these run.
    const runners = Array.from({ length: Math.min(concurrency, input.tasks.length) }, async () => {
      while (next < input.tasks.length) {
        const index = next;
        next += 1;
        reports[index] = await runWorker(input.tasks[index], deadline).catch((error) => ({
          title: input.tasks[index].title,
          ok: false,
          text: `That worker failed: ${String(error?.message || error).slice(0, 200)}`,
          used: [],
        }));
      }
    });
    await Promise.all(runners);
    const finished = reports.filter((report) => report?.ok).length;
    audit("agents_finished", {
      asked: input.tasks.length,
      finished,
      tools: reports.flatMap((report) => report?.used || []).slice(0, 20),
    });
    return {
      ok: true,
      asked: input.tasks.length,
      finished,
      reports,
      // Everything the workers produced, in the shape the delivery layer already reads.
      actions: reports.flatMap((report) => report?.actions || []),
      text: `${finished} of ${input.tasks.length} worker${input.tasks.length === 1 ? "" : "s"} reported back. Their reports are above, in order — tell him what they actually did.`,
    };
  }

  const handlers = { delegate_tasks: delegate };

  return {
    toolDefinitions: agentToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    get concurrency() {
      return concurrency;
    },
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError) return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those jobs were not valid." };
        return { ok: false, code: "AGENTS_FAILED", message: "I couldn't run those jobs just now." };
      }
    },
  };
}
