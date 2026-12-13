export const ASK_TOOL = "ask_user";
export const PLAN_TOOL = "submit_plan";

const MAX_TEXT = 280;
const MAX_FILES = 40;
const MAX_COMMANDS = 10;
const MAX_ITEM = 100;

export const interviewToolDefinitions = [
  {
    type: "function",
    function: {
      name: ASK_TOOL,
      description:
        "Ask him 1 to 4 short multiple-choice questions and wait for the answers. Use it when a real choice changes what you build (stack, look and feel, key features, where data lives). Put your recommended option first and say so in its label. Never ask what you can decide sensibly yourself.",
      parameters: {
        type: "object",
        properties: {
          questions: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: {
              type: "object",
              properties: {
                question: { type: "string" },
                options: {
                  type: "array",
                  minItems: 2,
                  maxItems: 4,
                  items: { type: "object", properties: { label: { type: "string" }, description: { type: "string" } }, required: ["label"], additionalProperties: false },
                },
              },
              required: ["question", "options"],
              additionalProperties: false,
            },
          },
        },
        required: ["questions"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: PLAN_TOOL,
      description:
        "Show him your plan for a new project and wait for his decision. Nothing may be written or installed until he approves. Say what you will build, the stack, the files you will create, the commands you will run, and what 'done' means (a build or test command that passes).",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "One short paragraph." },
          stack: { type: "string" },
          files: { type: "array", items: { type: "string" } },
          commands: { type: "array", items: { type: "string" } },
          done: { type: "string", description: "What must pass for this to count as done." },
        },
        required: ["summary", "stack", "done"],
        additionalProperties: false,
      },
    },
  },
];

const cut = (value, max) => String(value ?? "").trim().slice(0, max);
const list = (value, maxItems) => (Array.isArray(value) ? value.map((item) => cut(item, MAX_ITEM)).filter(Boolean).slice(0, maxItems) : []);

export function validateQuestions(args) {
  const raw = args?.questions;
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, message: "Give 1 to 4 questions." };
  if (raw.length > 4) return { ok: false, message: "Ask at most 4 questions at once." };
  const questions = [];
  for (const entry of raw) {
    const question = cut(entry?.question, MAX_TEXT);
    const options = (Array.isArray(entry?.options) ? entry.options : [])
      .map((option) => ({ label: cut(option?.label, 80), ...(option?.description ? { description: cut(option.description, 160) } : {}) }))
      .filter((option) => option.label);
    if (!question) return { ok: false, message: "Every question needs its text." };
    if (options.length < 2 || options.length > 4) return { ok: false, message: "Every question needs 2 to 4 options." };
    questions.push({ question, options });
  }
  return { ok: true, questions };
}

export function validatePlan(args) {
  const summary = cut(args?.summary, MAX_TEXT);
  const stack = cut(args?.stack, MAX_TEXT);
  const done = cut(args?.done, MAX_TEXT);
  if (!summary || !stack || !done) return { ok: false, message: "A plan needs a summary, a stack and what done means." };
  return { ok: true, plan: { summary, stack, files: list(args?.files, MAX_FILES), commands: list(args?.commands, MAX_COMMANDS), done } };
}

/** The last question that no answer has followed, from session event rows; used to re-ask after a resume. */
export function pendingQuestion(events) {
  for (let index = (events ?? []).length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.kind === "answer") return null;
    if (event.kind === "question") {
      try {
        const parsed = JSON.parse(event.args_json ?? "{}");
        return Array.isArray(parsed.questions) ? { questions: parsed.questions } : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}
