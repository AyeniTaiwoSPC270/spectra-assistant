/**
 * Whether he is asking for the whole room to be tagged.
 *
 * The request used to go to the model, which posted the literal text "@everyone"
 * — something WhatsApp does not turn into a mention, so nobody was tagged. The
 * intent is read here instead, from his own words only.
 */
export function tagEveryoneIntent(text) {
  const said = String(text || "");
  if (/\b(?:tagall|mentionall)\b/i.test(said)) return true;
  // "tag all of them except me" is a person, not the room.
  return /\b(?:tag|mention|ping)\s+(?:everyone|everybody)\b/i.test(said);
}
