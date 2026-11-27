/**
 * A stop is a word, not a request. "Stop it" has to work when every model is down,
 * so it is read here before any provider is called, and only the owner's own words
 * count: a guest saying "stop" is a member talking, not an instruction to her.
 *
 * The lists are closed on purpose. A sentence that merely contains "stop" (the bus
 * stop, stop the music, don't stop) must keep going to her as normal speech.
 */

const STOP_PHRASES = new Set([
  "stop",
  "stoppit",
  "stop it",
  "stop that",
  "stop this",
  "stop now",
  "stop please",
  "please stop",
  "stop there",
  "stop talking",
  "stop replying",
  "stop answering",
  "stop messaging",
  "stop texting",
  "stop sending",
  "stop everything",
  "stop all",
  "stop all runs",
  "halt",
  "cut it",
  "enough",
  "that's enough",
  "thats enough",
  "that is enough",
  "abeg stop",
  "stop am",
  "make you stop",
  "make una stop",
  "you too stop",
  "stop this one",
]);

const RESUME_PHRASES = new Set([
  "continue",
  "carry on",
  "go on",
  "resume",
  "keep going",
  "unmute",
  "start again",
  "come back",
  "wake up",
  "you can talk",
  "you can talk now",
  "you can continue",
  "talk again",
  "i'm back",
  "im back",
]);

// "Don't stop" is a request for more, and "stopped" is a report, not an order.
const NOT_A_STOP = /\b(don'?t|do not|never|can'?t|cannot|won'?t|no need to|stopped|stopping)\b/i;
// Things that happen to contain the word and mean something else entirely.
const OTHER_STOP =
  /\b(stop by|bus stop|bus-stop|stop over|stop off|stop the (music|song|video|audio|playback|car|bus|timer|alarm)|music stop|song stop|video stop)\b/i;

const MAX_STOP_WORDS = 6;

/** Normalised comparison form: lowercase, no punctuation noise, single spaces. */
function normalise(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * "stop" | "resume" | null, from the owner's words alone.
 * A question is never an order ("did you stop?"), and a long sentence is a
 * sentence, not a command.
 */
export function stopIntent(text) {
  const said = normalise(text);
  if (!said) return null;
  if (said.length > 80) return null;
  // A question mark is stripped by normalisation, so ask the raw text.
  if (String(text).includes("?")) return null;
  if (STOP_PHRASES.has(said)) return "stop";
  if (RESUME_PHRASES.has(said)) return "resume";
  return null;
}

/**
 * The guard version used on a whole message: keeps "don't stop", "stop by" and
 * anything longer than a short order out of the deterministic lane.
 */
export function ownerStopIntent(text) {
  const said = normalise(text);
  if (!said) return null;
  if (NOT_A_STOP.test(said) || OTHER_STOP.test(said)) return null;
  if (said.split(" ").length > MAX_STOP_WORDS) return null;
  return stopIntent(said);
}
