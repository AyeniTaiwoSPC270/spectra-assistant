import { createInterface } from "node:readline";

const HIDDEN = new Set(["checkpoint", "queued", "note", "question", "answer", "plan", "approval", "rollback"]);

/** One compact line per event, or null when it is noise. Arguments arrive already redacted by the session log. */
export function formatEvent(event) {
  if (HIDDEN.has(event.kind)) return null;
  if (event.kind === "plan_review") return event.verdict === "approve" ? "· plan approved" : event.verdict === "edit" ? "· plan sent back" : "· plan cancelled";
  if (event.kind === "tool_call") {
    const target = event.args?.path ?? event.args?.command ?? event.args?.pattern ?? "";
    const line = `· ${event.tool}${target ? ` ${target}` : ""}`;
    return event.verdict === "deny" ? `${line}  (blocked)` : line;
  }
  if (event.kind === "tool_result") {
    if (event.resultCode && event.resultCode !== "OK") return `  failed: ${event.resultCode}`;
    if (event.diffStat) {
      try {
        const stats = JSON.parse(event.diffStat);
        if (Number.isFinite(stats.added) || Number.isFinite(stats.removed)) return `  +${stats.added ?? 0} −${stats.removed ?? 0}`;
      } catch {
        // An unreadable stat is simply not shown.
      }
    }
    return null;
  }
  if (event.kind === "preview") {
    if (event.resultCode === "ready") return `· preview ready: ${event.args?.url ?? ""}`;
    if (event.resultCode === "failed") return `· preview failed: ${event.args?.reason ?? "unknown reason"}`;
    return null;
  }
  return null;
}

export function formatQuestion(question, index, total) {
  const lines = [`\n(${index + 1}/${total}) ${question.question}`];
  question.options.forEach((option, i) => lines.push(`  ${i + 1}) ${option.label}${option.description ? ` — ${option.description}` : ""}`));
  lines.push("Type a number, or your own answer.");
  return lines.join("\n");
}

export function parseChoice(input, options) {
  const text = String(input ?? "").trim();
  const number = Number(text);
  if (/^\d+$/.test(text) && number >= 1 && number <= options.length) return options[number - 1].label;
  return text;
}

export function formatPlan(plan) {
  return [
    "\nPlan",
    `  ${plan.summary}`,
    `  Stack: ${plan.stack}`,
    plan.files.length ? `  Files: ${plan.files.join(", ")}` : "",
    plan.commands.length ? `  Commands: ${plan.commands.join("; ")}` : "",
    `  Done means: ${plan.done}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * A readline wrapper that keeps every line it receives. `rl.question` only sees a line typed after it is
 * called, which loses piped input and anything typed while a turn is running; a queue does not.
 */
export function createTerminal({ input = process.stdin, output = process.stdout } = {}) {
  const rl = createInterface({ input, output, terminal: Boolean(input.isTTY) });
  const queue = [];
  let waiter = null;
  let closed = false;
  const write = (text) => output.write(`${text}\n`);

  rl.on("line", (line) => {
    if (waiter) {
      const resolve = waiter;
      waiter = null;
      resolve(line);
    } else queue.push(line);
  });
  rl.on("close", () => {
    closed = true;
    if (waiter) {
      const resolve = waiter;
      waiter = null;
      resolve(null);
    }
  });

  const prompt = (text) => {
    if (!closed) {
      rl.setPrompt(text);
      rl.prompt();
    }
    if (queue.length) return Promise.resolve(queue.shift());
    if (closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      waiter = resolve;
    });
  };

  /** The front end the driver talks to. */
  const front = () => ({
    approve: async ({ tool, args }) => {
      const detail = args?.path ?? args?.command ?? "";
      const answer = await prompt(`\nAllow ${tool}${detail ? ` ${detail}` : ""}? [y/N/a=always this session] `);
      const text = String(answer ?? "").trim();
      if (/^a(lways)?$/i.test(text)) return "always";
      return /^y(es)?$/i.test(text);
    },
    ask: async (questions) => {
      const answers = [];
      for (let i = 0; i < questions.length; i += 1) {
        write(formatQuestion(questions[i], i, questions.length));
        const raw = await prompt("> ");
        if (raw === null) return null;
        answers.push({ question: questions[i].question, answer: parseChoice(raw, questions[i].options) });
      }
      return answers;
    },
    reviewPlan: async (plan) => {
      write(formatPlan(plan));
      for (;;) {
        const raw = await prompt("\n[a]pprove, [e]dit, [c]ancel? ");
        const choice = String(raw ?? "c").trim().toLowerCase();
        if (raw === null || choice.startsWith("c")) return { decision: "cancel" };
        if (choice.startsWith("a")) return { decision: "approve" };
        if (choice.startsWith("e")) {
          const feedback = await prompt("What should change? ");
          return feedback === null ? { decision: "cancel" } : { decision: "edit", feedback: String(feedback).trim() };
        }
      }
    },
    onText: (delta) => output.write(delta),
    onEvent: (event) => {
      const line = formatEvent(event);
      if (line) write(line);
    },
  });

  return {
    prompt,
    write,
    front,
    abortPrompt() {
      if (waiter) {
        const resolve = waiter;
        waiter = null;
        resolve(null);
      }
    },
    onInterrupt: (handler) => rl.on("SIGINT", handler),
    close: () => rl.close(),
  };
}
