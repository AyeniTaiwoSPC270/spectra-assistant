import { isPaymentHost, paymentRefusal } from "./paymentGuard.js";
import { looksSensitive } from "./memoryExtract.js";

/**
 * Teach by demonstration: while the owner drives her browser, what he does is written down as steps
 * of a routine that he must approve before it can ever run.
 *
 * Nothing sensitive is ever kept. A password, a one-time code, a card or payment detail, anything the
 * payment guard flags, and anything that looks like a secret is recorded only as "he types this
 * himself", with no value. A tap on a pay button is recorded as "he taps this himself". Query strings
 * and fragments are dropped from addresses because they often carry tokens.
 */

export const MAX_EVENTS = 200;
export const MAX_STEPS = 20;

const SENSITIVE_FIELD = /\b(otp|one[\s_-]?time|passcode|pin|verification[\s_-]?code|2fa|mfa|security[\s_-]?answer|ssn|bvn|nin)\b/i;

const clip = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** An address without its query or fragment, or null when it is not a web page. */
function cleanUrl(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.origin}${url.pathname}`.slice(0, 300);
  } catch {
    return null;
  }
}

/**
 * One raw thing the page reported, turned into what is safe to keep, or null when it cannot be
 * described. `raw.facts` is what `elementFacts` read from the element in the page.
 */
export function normaliseEvent(raw = {}, { pageUrl = "" } = {}) {
  const kind = String(raw.kind || "");
  if (kind === "open") {
    const url = cleanUrl(raw.url);
    return url ? { kind: "open", url, ...(isPaymentHost(url) ? { redacted: true } : {}) } : null;
  }
  const facts = raw.facts && typeof raw.facts === "object" ? raw.facts : null;
  if (kind === "click") {
    if (!facts) return null;
    if (paymentRefusal({ kind: "click", facts, url: pageUrl })) return { kind: "click", role: "button", text: "", redacted: true };
    const text = clip(facts.text || facts.label || facts.attrs, 80);
    return text ? { kind: "click", role: clip(facts.tag, 20).toLowerCase(), text } : null;
  }
  if (kind === "type") {
    if (!facts) return null;
    const value = String(raw.value ?? "");
    const field = clip(facts.label || facts.attrs, 80);
    const fieldWords = `${facts.type || ""} ${facts.autocomplete || ""} ${facts.attrs || ""} ${facts.label || ""}`;
    const hidden =
      String(facts.type).toLowerCase() === "password" ||
      /one-time-code/i.test(String(facts.autocomplete)) ||
      SENSITIVE_FIELD.test(fieldWords) ||
      Boolean(paymentRefusal({ kind: "type", facts, text: value, url: pageUrl })) ||
      looksSensitive(value);
    if (hidden) return { kind: "type", field, text: "", redacted: true };
    return value.trim() ? { kind: "type", field, text: clip(value, 120) } : null;
  }
  return null;
}

/** The recorder held by the browser service: one session at a time, capped, and silent when not started. */
export function createRecorder() {
  let events = null;
  return {
    start() {
      events = [];
    },
    active: () => events !== null,
    state: () => ({ active: events !== null, steps: events?.length ?? 0 }),
    /** Keep one normalised event. False when no session is running, it could not be described, or the cap is reached. */
    record(event) {
      if (!events || !event || events.length >= MAX_EVENTS) return false;
      const last = events.at(-1);
      if (last && last.kind === event.kind && last.url === event.url && last.text === event.text && last.field === event.field) return false;
      events.push(event);
      return true;
    },
    stop() {
      const taken = events ?? [];
      events = null;
      return taken;
    },
  };
}

/** Recorded events as routine steps: at most twenty, each one sentence, nothing the owner kept to himself. */
export function eventsToSteps(events = []) {
  const steps = [];
  for (const event of events) {
    if (event.kind === "open") {
      const host = (() => {
        try {
          return new URL(event.url).host;
        } catch {
          return "the page";
        }
      })();
      steps.push(
        event.redacted
          ? { title: "Owner finishes here", instruction: `Open ${host}. The owner finishes anything on this page himself.` }
          : { title: "Open a page", instruction: `Open ${event.url}.` },
      );
    } else if (event.kind === "click") {
      steps.push(
        event.redacted
          ? { title: "Owner taps this", instruction: "Stop here and hand over: the owner taps this button himself." }
          : { title: `Click ${clip(event.text, 40)}`, instruction: `Click "${event.text}".` },
      );
    } else if (event.kind === "type") {
      const where = event.field ? ` the "${event.field}" box` : " this box";
      steps.push(
        event.redacted
          ? { title: "Owner types this", instruction: `Hand over: the owner types${where} himself, and she never sees it.` }
          : { title: `Type into ${clip(event.field || "a box", 40)}`, instruction: `Type "${event.text}" into${where}.` },
      );
    }
  }
  if (steps.length <= MAX_STEPS) return { steps, truncated: false };
  return {
    steps: [...steps.slice(0, MAX_STEPS - 1), { title: "More was recorded", instruction: "More steps were recorded than fit here. Teach the rest as a second routine." }],
    truncated: true,
  };
}
