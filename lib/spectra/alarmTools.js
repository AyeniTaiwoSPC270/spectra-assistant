import { z } from "zod";
import { runHandler } from "./invalidArgs.js";

/**
 * The list of people who may be told if an alarm he marked "must wake me" goes unanswered. Only he adds
 * a person, one at a time, with a number and a delay; she never suggests or adds one herself, and the
 * list never shows a number back.
 */

const authoriseSchema = z
  .object({ name: z.string().trim().min(1).max(40), to: z.string().trim().min(8).max(24), after_minutes: z.number().int().min(10).max(120).optional() })
  .strict();
const removeSchema = z.object({ name: z.string().trim().min(1).max(40) }).strict();
const emptySchema = z.object({}).strict();

const fn = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

const definitions = [
  fn("alarm_contacts", "Who he has authorised to be told if an alarm he marked must-wake-me is not dismissed (names and delays only)."),
  fn(
    "alarm_contact_authorise",
    "Add ONE person he has just told you to add, who will get one fixed message if an alarm he marked must-wake-me is not dismissed for a while. Needs their name, their number with country code, and optionally how many minutes after the alarm (10 to 120, default 15). Never suggest or add anyone he did not name in this message. At most three people.",
    { name: { type: "string" }, to: { type: "string" }, after_minutes: { type: "number" } },
    ["name", "to"],
  ),
  fn("alarm_contact_remove", "Take a person off the list of people told when an alarm goes unanswered.", { name: { type: "string" } }, ["name"]),
];

export function createAlarmTools({ escalation }) {
  const handlers = {
    alarm_contacts(args) {
      emptySchema.parse(args);
      return { ok: true, contacts: escalation.contacts() };
    },
    alarm_contact_authorise(args) {
      const input = authoriseSchema.parse(args);
      const result = escalation.authoriseContact({ name: input.name, to: input.to, afterMin: input.after_minutes ?? 15 });
      return result.ok ? { ok: true, confirmation: `${input.name} will be told if a must-wake-me alarm is not dismissed for ${input.after_minutes ?? 15} minutes.` } : result;
    },
    alarm_contact_remove(args) {
      return escalation.removeContact(removeSchema.parse(args).name);
    },
  };
  return {
    toolDefinitions: definitions,
    handles: (name) => Object.hasOwn(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
  };
}
