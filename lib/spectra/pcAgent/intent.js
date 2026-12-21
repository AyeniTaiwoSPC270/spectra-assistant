/**
 * Is this message an instruction to do something on the owner's PC ("open Chrome and search for spectra")?
 *
 * The word "search" makes a message look like it needs fresh facts, so every such command used to start with a web
 * search. That search is pointless for a PC command, and worse: its results count as outside content, so her very first
 * PC action of the turn was held for his yes even with auto mode on. A PC command does not get that search.
 *
 * It needs both a leading action word and a PC target, so ordinary questions that merely mention a browser or a
 * computer ("what is the latest chrome version?", "is my pc slow?") still get checked as before.
 */

const ACTION = /^\s*(?:(?:please|pls|can you|could you|will you|kindly)\s+)*(?:open|launch|start|run|close|go to|type|press|click|scroll|search|use|turn on auto mode)\b/i;
const TARGET =
  /\b(?:google chrome|chrome|microsoft edge|edge|firefox|notepad|calculator|calc|word|excel|powerpoint|spotify|file explorer|explorer|vs ?code|visual studio code|(?:my|this) (?:pc|computer|laptop|desktop)|(?:my|this|the) (?:screen|browser|taskbar|window))\b/i;
// A request to look something up for HIM (an answer to read) is a question, not a command to drive the PC.
const ASKS_FOR_ANSWER = /\b(?:tell me|what(?:'s| is| are| was)|who(?:'s| is)|when (?:is|was|did)|how (?:much|many|do|does|to)|why)\b/i;

export function looksLikePcCommand(text) {
  const message = String(text ?? "").trim();
  if (!message || message.length > 400) return false;
  return ACTION.test(message) && TARGET.test(message) && !ASKS_FOR_ANSWER.test(message);
}
