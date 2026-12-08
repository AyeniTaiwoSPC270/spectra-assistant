export const MAX_EVENTS = 40;
/** Roughly four characters to a token; used only to decide when a conversation is too long. */
export const MAX_TOKENS_ESTIMATE = 24_000;
export const KEEP_MESSAGES = 12;

export const estimateTokens = (conversation) =>
  Math.ceil(conversation.reduce((total, message) => total + String(message?.content ?? "").length + JSON.stringify(message?.tool_calls ?? "").length, 0) / 4);

/** A paragraph that keeps the decisions and drops the bodies. */
export async function compactEvents({ events, summarise, keep = 12, force = false, prior = "" }) {
  if (!force && events.length <= MAX_EVENTS) return { changed: false };
  const cut = events.slice(0, Math.max(0, events.length - keep));
  if (!cut.length) return { changed: false };
  const facts = cut.map((event) => {
    const tool = event.tool ?? event.kind;
    const code = event.result_code ?? "";
    const path = (() => {
      try {
        return JSON.parse(event.args_json ?? "{}")?.path ?? "";
      } catch {
        return "";
      }
    })();
    return `${tool}${path ? ` ${path}` : ""}${code ? ` -> ${code}` : ""}${event.verdict === "denied" ? " (denied)" : ""}`;
  });
  const body = facts.join("\n");
  const summary = String((await summarise(prior ? `Earlier summary: ${prior}\n${body}` : body)) ?? "").trim();
  if (!summary) return { changed: false };
  return { changed: true, summary, through: cut.at(-1).seq };
}

/**
 * The index the kept tail starts at. A tool result is never the first kept message, because it
 * would then answer a call the model can no longer see; the cut moves back to the assistant
 * message that made the call instead.
 */
export function tailStart(conversation, keepMessages = KEEP_MESSAGES) {
  let at = Math.max(1, conversation.length - keepMessages);
  while (at > 1 && conversation[at]?.role === "tool") at -= 1;
  return at;
}

/** Replace everything before the kept tail with one message that restates the task and the summary. */
export function trimConversation({ conversation, goal, summary, keepMessages = KEEP_MESSAGES }) {
  const at = tailStart(conversation, keepMessages);
  if (at <= 1) return conversation;
  const note = { role: "user", content: `Task: ${goal}\n\nEarlier in this session: ${summary}` };
  return [note, ...conversation.slice(at)];
}

/** How many events the kept tail accounts for: one call and one result per tool message. */
export const eventsInTail = (conversation, keepMessages = KEEP_MESSAGES) =>
  conversation.slice(tailStart(conversation, keepMessages)).filter((message) => message?.role === "tool").length * 2;
