import { WRITE_TOOLS, decide, isMcpTool } from "./permissions.js";
import { classify, shellToolDefinitions } from "./shell.js";
import { ASK_TOOL, PLAN_TOOL, interviewToolDefinitions, validatePlan, validateQuestions } from "./interview.js";
import { PREVIEW_TOOL_NAMES, previewToolDefinitions, runPreviewTool } from "./preview/tools.js";
import { isHeavyCommand } from "./queue.js";
import { KEEP_MESSAGES, MAX_EVENTS, MAX_TOKENS_ESTIMATE, compactEvents, estimateTokens, eventsInTail, trimConversation } from "./compact.js";

const VERIFICATION = /^(?:(?:yarn|npm|pnpm)\s+(?:run\s+)?(?:test|build|lint|typecheck)\b|node\s+--test\b|pytest\b)/;
const NUDGE =
  "You have not run the project's checks since your last change. Run the test or build command now and tell me what it printed. If you cannot, say plainly that the change is unverified.";

/**
 * Providers answer with `{ id, name, args }` (arguments already parsed), while the conversation they are
 * given back is the OpenAI shape `{ id, type, function: { name, arguments } }`. The loop works in the second
 * shape, so a reply is converted once on arrival; a call already in that shape is passed through, and a call
 * with no id is given one so its result can be matched to it.
 */
export function normaliseCalls(raw, round = 0) {
  if (!Array.isArray(raw)) return [];
  return raw.map((call, index) => {
    const id = call?.id || `code-${round}-${index}`;
    if (call?.function) return { id, type: "function", function: { name: call.function.name, arguments: call.function.arguments ?? "{}" } };
    return { id, type: "function", function: { name: call?.name, arguments: JSON.stringify(call?.args ?? {}) } };
  });
}

/** True for a command that would tell us the change still works. */
export function isVerificationCommand(command) {
  return VERIFICATION.test(String(command ?? "").trim());
}

const runCommandDefinition = shellToolDefinitions.find((tool) => tool.function.name === "run_command");

export function createCodeLoop({ provider, tools, sessions, shell, db = null, now = Date.now, checkpoints = null, queue = null, hooks = null, mcp = null, preview = null, auditFn = () => {} }) {
  async function handleAsk({ session, args, ask }) {
    const checked = validateQuestions(args);
    if (!checked.ok) return { ok: false, code: "BAD_QUESTIONS", message: checked.message };
    if (!ask) return { ok: false, code: "NO_ONE_TO_ASK", message: "Nobody can answer questions in this session. Choose sensible defaults and say what you chose." };
    sessions.append(session.id, { kind: "question", tool: ASK_TOOL, args: { questions: checked.questions } });
    const answers = await ask(checked.questions);
    if (!Array.isArray(answers)) return { ok: false, code: "NO_ANSWER", message: "He did not answer. Stop and wait for him." };
    sessions.append(session.id, { kind: "answer", tool: ASK_TOOL, args: { answers } });
    return { ok: true, answers };
  }

  async function handlePlan({ session, args, reviewPlan, state }) {
    const checked = validatePlan(args);
    if (!checked.ok) return { ok: false, code: "BAD_PLAN", message: checked.message };
    if (!reviewPlan) return { ok: false, code: "NO_ONE_TO_ASK", message: "Nobody can review a plan in this session. Say what you will do and go ahead only if your mode allows it." };
    sessions.append(session.id, { kind: "plan", tool: PLAN_TOOL, args: checked.plan });
    const review = (await reviewPlan(checked.plan)) ?? { decision: "cancel" };
    sessions.append(session.id, { kind: "plan_review", tool: PLAN_TOOL, verdict: review.decision });
    if (review.decision === "approve") {
      if (state.mode === "plan") {
        state.mode = "acceptEdits";
        sessions.touch(session.id, { mode: state.mode });
      }
      return { ok: true, approved: true, message: "He approved the plan. Build it now: write the files, run the build or test command, and report what it printed." };
    }
    if (review.decision === "edit")
      return { ok: false, code: "PLAN_REVISE", message: `He wants changes before approving: ${String(review.feedback || "revise it").slice(0, 600)}. Submit a revised plan.` };
    state.cancelled = true;
    return { ok: false, code: "PLAN_CANCELLED", message: "He cancelled. Stop now and say so in one line." };
  }

  async function executeOne({ session, state, rules, approve, ask, reviewPlan, call, root, allowed }) {
    const name = call?.function?.name;
    let args;
    try {
      args = call?.function?.arguments ? JSON.parse(call.function.arguments) : {};
    } catch {
      sessions.append(session.id, { kind: "tool_call", tool: name, verdict: "deny", resultCode: "BAD_ARGS" });
      return { ok: false, code: "BAD_ARGS", message: "Those arguments were not valid JSON." };
    }
    // A restricted session cannot call a tool it was not given, even if the model invents the name.
    if (allowed && !allowed.has(name)) {
      sessions.append(session.id, { kind: "tool_call", tool: name, verdict: "deny", resultCode: "NOT_ALLOWED" });
      return { ok: false, code: "NOT_ALLOWED", message: "This session was not given that tool." };
    }
    if (name === ASK_TOOL) return handleAsk({ session, args, ask });
    if (name === PLAN_TOOL) return handlePlan({ session, args, reviewPlan, state });
    // A server tool that is not on offer (MCP off, or the server never connected) is simply unknown.
    if (isMcpTool(name) && !mcp?.handles(name)) {
      sessions.append(session.id, { kind: "tool_call", tool: name, verdict: "deny", resultCode: "UNKNOWN_TOOL" });
      return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${String(name).slice(0, 60)}.` };
    }
    // The preview tools exist only where a manager was given; elsewhere the name is simply unknown, and nobody is asked.
    if (PREVIEW_TOOL_NAMES.has(name) && !preview) {
      sessions.append(session.id, { kind: "tool_call", tool: name, verdict: "deny", resultCode: "UNKNOWN_TOOL" });
      return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${String(name).slice(0, 60)}.` };
    }
    const verdict = decide({ mode: state.mode, tool: name, command: args?.command, relative: args?.path, rules, readOnlyServers: mcp?.readOnlyServers ?? [] });
    sessions.append(session.id, { kind: "tool_call", tool: name, verdict, args });
    // The event log is for this session; the audit table is where everything else lives.
    // Only the tool and the verdict go in: arguments stay in the session's own hash.
    if (db) auditFn(db, now(), "code_tool_call", { session: session.id, tool: name, verdict });

    if (verdict === "deny") return { ok: false, code: "DENIED", message: "The rules deny that action." };
    if (verdict === "ask") {
      const yes = await approve({ tool: name, args });
      sessions.append(session.id, { kind: "approval", tool: name, verdict: yes ? "approved" : "declined" });
      if (!yes) return { ok: false, code: "DECLINED", message: "He declined that action." };
    }

    // Hooks can stop an action here but never allow one: the engine has already decided, and this
    // only ever says "no" after it. A blocked write takes no checkpoint, because nothing happens.
    if (hooks) {
      let gate = await hooks.beforeTool({ tool: name, sessionId: session.id });
      if (!gate.blocked && name === "run_command") gate = await hooks.beforeCommand({ tool: name, sessionId: session.id });
      if (gate.blocked) {
        sessions.append(session.id, { kind: "tool_result", tool: name, resultCode: "HOOK_BLOCKED" });
        return { ok: false, code: "HOOK_BLOCKED", message: gate.output };
      }
    }

    // One checkpoint per turn, taken before the first write, so one command can put the turn back.
    // A repo that cannot be checkpointed is said so in the log; the write still goes ahead.
    if (checkpoints && root && WRITE_TOOLS.has(name) && !session.checkpointed) {
      session.checkpointed = true;
      const seq = (checkpoints.list(session.id, 1)[0]?.seq ?? 0) + 1;
      const made = checkpoints.create({ root, sessionId: session.id, seq, label: `${name} ${args?.path ?? ""}`.trim() });
      sessions.append(session.id, { kind: "checkpoint", tool: name, resultCode: made.ok ? `CHECKPOINT_${seq}` : made.code });
    }

    let result;
    if (name === "run_command") {
      const execute = async () => {
        const first = await shell.execute(name, args);
        // The shell keeps its own numbered ask; the owner already answered in this turn.
        return !first.ok && first.code === "NEEDS_APPROVAL" ? shell.approve(first.id) : first;
      };
      if (queue && isHeavyCommand(args?.command, classify(args?.command).verdict)) {
        if (queue.depth() > 0) sessions.append(session.id, { kind: "queued", tool: name, resultCode: `POSITION_${queue.depth() + 1}` });
        result = await queue.run(String(args.command), execute);
      } else {
        result = await execute();
      }
    } else if (PREVIEW_TOOL_NAMES.has(name)) {
      result = await runPreviewTool(preview, name);
    } else if (isMcpTool(name)) {
      result = await mcp.execute(name, args);
    } else {
      result = await tools.run(name, args);
    }

    if (name === "run_command" && result?.ok && Number(result.exitCode) === 0 && isVerificationCommand(args.command))
      session.verifiedAt = now();
    if (WRITE_TOOLS.has(name) && result?.ok) {
      session.changed = true;
      session.lastWriteAt = now();
      const files = name === "apply_patch" ? (result.files ?? []) : [args?.path].filter(Boolean);
      if (hooks) {
        const after = await hooks.afterEdit({ files, tool: name, sessionId: session.id });
        // If a hook rewrote a file, the hash recorded for it no longer matches the disk, so the next edit
        // is refused as STALE_READ until she reads it again. That is the file tools' own check, not a new one.
        if (after.output) result = { ...result, hookOutput: after.output };
      }
      // What a running language server makes of the new text: information for the next step, never a block.
      if (typeof tools.afterWrite === "function") {
        const diagnostics = await tools.afterWrite(files).catch(() => []);
        if (diagnostics.length) result = { ...result, diagnostics };
      }
    }
    sessions.append(session.id, {
      kind: "tool_result",
      tool: name,
      resultCode: result?.ok ? "OK" : result?.code || "FAILED",
      ...(result?.stats ? { diffStat: JSON.stringify(result.stats) } : {}),
    });
    return result;
  }

  return {
    async run({
      session,
      goal,
      system,
      messages = [],
      mode = "manual",
      rules = {},
      maxIterations = 60,
      costCapUsd = 2,
      wallClockMs = 20 * 60_000,
      maxTokens = 4096,
      root = null,
      toolNames = null,
      approve = async () => false,
      ask = null,
      reviewPlan = null,
      onText = null,
      isCancelled = () => false,
    }) {
      session.changed = false;
      session.checkpointed = false;
      session.lastWriteAt = 0;
      session.verifiedAt = 0;
      const state = { mode, cancelled: false };
      const allowed = toolNames ? new Set(toolNames) : null;
      const interview = interviewToolDefinitions.filter((tool) => (tool.function.name === ASK_TOOL ? Boolean(ask) : Boolean(reviewPlan)));
      const offered = [...tools.definitions, ...(runCommandDefinition ? [runCommandDefinition] : []), ...(preview ? previewToolDefinitions : []), ...(mcp?.definitions() ?? []), ...interview];
      // A restricted session is only shown, and only able to call, the tools it was given.
      const definitions = allowed ? offered.filter((tool) => allowed.has(tool.function.name)) : offered;
      let conversation = [...messages, { role: "user", content: goal }];
      const startedAt = now();
      let cost = 0;
      let iterations = 0;
      let text = "";

      const finish = async (status, reason, verifyState = "none") => {
        sessions.touch(session.id, { verifyState, costUsd: cost });
        // The turn-end hook's output is for the owner; it never goes back into the conversation.
        const stopped = hooks ? await hooks.onStop({ sessionId: session.id }) : { output: "" };
        return { status, text: text || reason, reason, verifyState, iterations, costUsd: cost, ...(stopped.output ? { hookOutput: stopped.output } : {}) };
      };

      const summarise = async (facts) => {
        const reply = await provider.generate({
          task: "code",
          system:
            "You compress a coding session into one short paragraph for your own later use. Keep file paths, commands and failures verbatim, and keep anything that was denied marked as denied. No preamble.",
          messages: [{ role: "user", content: facts }],
          tools: [],
          maxTokens: 300,
        });
        cost += Number(reply?.costUsd ?? 0) || 0;
        return String(reply?.text ?? "").trim();
      };

      /** Long sessions shrink instead of overflowing. A failed summary never stops the work. */
      const compactIfNeeded = async () => {
        try {
          const floor = db?.prepare("SELECT compacted_through FROM code_sessions WHERE id = ?").get(session.id)?.compacted_through ?? 0;
          const events = sessions.events(session.id, 1000).filter((event) => event.seq > floor);
          const tooLong = estimateTokens(conversation) > MAX_TOKENS_ESTIMATE;
          if ((events.length <= MAX_EVENTS && !tooLong) || conversation.length <= KEEP_MESSAGES + 1) return;
          const prior = String(conversation[0]?.content ?? "").startsWith("Task: ") ? conversation[0].content : "";
          const compacted = await compactEvents({ events, summarise, keep: eventsInTail(conversation), force: tooLong, prior });
          if (!compacted.changed) return;
          conversation = trimConversation({ conversation, goal, summary: compacted.summary });
          db?.prepare("UPDATE code_sessions SET compacted_through = ? WHERE id = ?").run(compacted.through, session.id);
          sessions.append(session.id, { kind: "note", tool: "compact", resultCode: "COMPACTED" });
        } catch {
          // Compaction is an optimisation; the turn goes on with what it has.
        }
      };

      while (iterations < maxIterations) {
        if (isCancelled() || state.cancelled) return finish("cancelled", "I stopped when he asked me to.");
        if (now() - startedAt > wallClockMs) return finish("capped", "I ran out of time for this turn.");
        if (cost >= costCapUsd) return finish("capped", "I reached the cost cap for this turn.");
        iterations += 1;
        await compactIfNeeded();

        const reply = await provider.generate({ task: "code", system, messages: conversation, tools: definitions, maxTokens, onText });
        cost += Number(reply?.costUsd ?? 0) || 0;
        const calls = normaliseCalls(reply?.toolCalls, iterations);
        if (typeof reply?.text === "string") text = reply.text;

        if (!calls.length) {
          if (session.changed && session.verifiedAt < session.lastWriteAt) {
            conversation.push({ role: "assistant", content: reply?.text ?? "" });
            conversation.push({ role: "user", content: NUDGE });
            const retried = await provider.generate({ task: "code", system, messages: conversation, tools: definitions, maxTokens, onText });
            cost += Number(retried?.costUsd ?? 0) || 0;
            iterations += 1;
            if (typeof retried?.text === "string") text = retried.text;
            const retryCalls = normaliseCalls(retried?.toolCalls, iterations);
            if (retryCalls.length) {
              conversation.push({ role: "assistant", content: retried?.text ?? "", tool_calls: retryCalls });
              for (const call of retryCalls) {
                const result = await executeOne({ session, state, rules, approve, ask, reviewPlan, call, root, allowed });
                conversation.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 20_000) });
              }
              continue;
            }
            if (session.verifiedAt < session.lastWriteAt) return finish("done", "", "unverified");
          }
          return finish("done", "", session.changed ? "verified" : "none");
        }

        conversation.push({
          role: "assistant",
          content: reply?.text ?? "",
          tool_calls: calls,
        });
        for (const call of calls) {
          const result = await executeOne({ session, state, rules, approve, ask, reviewPlan, call, root, allowed });
          conversation.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 20_000) });
        }
      }
      return finish("capped", "I used every step this turn was allowed.");
    },
  };
}
