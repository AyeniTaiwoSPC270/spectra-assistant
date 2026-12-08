const MAX_INSTRUCTIONS = 8_000;
const MAX_EVENTS = 10;

/** The repo's own rules, read from disk by the caller so this stays testable. */
export function readInstructions(readFile) {
  try {
    const text = readFile();
    if (typeof text !== "string") return "";
    const trimmed = text.trim();
    return trimmed.length > MAX_INSTRUCTIONS ? `${trimmed.slice(0, MAX_INSTRUCTIONS - 2)}\n…` : trimmed;
  } catch {
    return "";
  }
}

export function buildCodingPrompt({ repo, branch, mode, instructions, todos = [], events = [] }) {
  const parts = [
    "You are coding in a repository on his machine, as Spectra. You pick the next action; the harness runs it and enforces his rules.",
    `Repository: ${repo}${branch ? ` on branch ${branch}` : ""}. Permission mode: ${mode}.`,
    instructions ? `The repository's own instructions:\n${instructions}` : "",
    todos.length ? `Your checklist:\n${todos.map((todo) => `- [${todo.state}] ${todo.text}`).join("\n")}` : "",
    events.length
      ? `What you have already done this session:\n${events
          .slice(-MAX_EVENTS)
          .map((event) => `- ${event.kind} ${event.tool ?? ""} ${event.result_code ?? ""}`.trim())
          .join("\n")}`
      : "",
    "Read before you write. Change as little as the task needs. If a test or build exists, run it before you call the work done; if you cannot, say the change is unverified.",
  ];
  return parts.filter(Boolean).join("\n\n");
}
