/**
 * The line she does not cross: money. She may find the thing, fill in the order, and walk
 * a checkout up to the payment step. She never types a card or account detail, never
 * presses the button that pays, and never acts on a payment provider's own page. At that
 * point she hands over (the hand_off tool) and he pays himself.
 *
 * This is enforced where the browser acts, on facts read from the page, so a page that
 * tells her "it is fine, press pay" changes nothing. It is a second line of defence: no
 * rule can recognise every shop's page, which is why the final tap is always his and no
 * payment method is ever stored.
 */

export const PAYMENT_STEP_MESSAGE =
  "That is the payment step, so I stop here. I never enter card or account details or press the button that pays. I can hand the order over to him with hand_off, and he finishes it himself.";

/** A card number: 13 to 19 digits that pass the Luhn check, however they are spaced. */
export function looksLikeCardNumber(text) {
  const digits = String(text || "").replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(digits)) return false;
  // A Nigerian number in international form (234 and ten digits) is thirteen digits too,
  // and one in ten of those would pass the checksum by chance.
  if (/^234\d{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let value = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
  }
  return sum % 10 === 0;
}

const PAYMENT_FIELD_WORDS =
  /\b(card[\s_-]?(number|no|num|holder)?|cc[\s_-]?(num|number|exp|csc)|cvv|cvc|cvn|csc|security[\s_-]?code|expir(y|es|ation)|exp[\s_-]?(date|month|year)|iban|account[\s_-]?(number|no)|routing[\s_-]?number|sort[\s_-]?code|bank[\s_-]?account)\b/i;

/** The payment providers whose own pages are never ours to drive. */
const PAYMENT_HOSTS =
  /(^|\.)(paystack|flutterwave|stripe|paypal|squareup|razorpay|paddle|braintreegateway|checkout|adyen|mollie|klarna|interswitch|opay|moniepoint|paga)\.(com|co|ng|io|me|net|nl|eu)$/i;

export function isPaymentHost(url) {
  try {
    return PAYMENT_HOSTS.test(new URL(String(url)).hostname);
  } catch {
    return false;
  }
}

const PAY_BUTTON =
  /\b(pay(\s+now|\s+securely|\s+with)?|pay\s+[$£€₦]\s?[\d,.]+|pay\s+[\d,.]+|place\s+(your\s+)?order|complete\s+(your\s+)?(purchase|order|payment|booking)|buy\s+now|confirm\s+(and\s+pay|payment|purchase|order|booking)|submit\s+(order|payment)|make\s+(a\s+)?payment|authori[sz]e\s+payment|donate(\s+now)?|subscribe\s+and\s+pay)\b/i;

/** Whether one form control is a payment detail, from what the page says about it. */
export function isPaymentField(field = {}) {
  const autocomplete = String(field.autocomplete || "").toLowerCase();
  if (/(^|\s)cc-/.test(autocomplete)) return true;
  return PAYMENT_FIELD_WORDS.test(String(field.text || ""));
}

/**
 * Why a click or keystroke must not happen, or null. `facts` is what the page reported
 * about the element (see elementFacts), and `url` is where the browser is.
 */
export function paymentRefusal({ kind, facts = null, text = "", url = "" }) {
  if (isPaymentHost(url)) return "payment_host";
  if (kind === "type") {
    if (looksLikeCardNumber(text)) return "card_number";
    if (facts && (isPaymentField({ autocomplete: facts.autocomplete, text: `${facts.attrs || ""} ${facts.label || ""}` }))) return "payment_field";
    return null;
  }
  if (kind === "click" || kind === "press") {
    if (!facts) return null;
    const formHasPayment = (facts.formFields || []).some(isPaymentField);
    const looksLikeSubmit = facts.type === "submit" || facts.tag === "BUTTON" || facts.tag === "INPUT" || kind === "press";
    if (kind === "click" && PAY_BUTTON.test(String(facts.text || ""))) return "pay_button";
    if (kind === "click" && PAY_BUTTON.test(String(facts.attrs || ""))) return "pay_button";
    // Any submit inside a form that collects card details is the payment itself.
    if (formHasPayment && looksLikeSubmit) return "payment_form";
    return null;
  }
  return null;
}

/**
 * Runs inside the page, on the element about to be used. It reports plain strings only,
 * so what comes back can be judged in Node without trusting the page's script.
 */
export function elementFacts(element) {
  const attrOf = (node) =>
    ["type", "name", "id", "autocomplete", "placeholder", "aria-label", "title", "value"]
      .map((name) => node.getAttribute && node.getAttribute(name))
      .filter(Boolean)
      .join(" ");
  const form = element.closest ? element.closest("form") : null;
  const label = element.labels && element.labels[0] ? element.labels[0].innerText || "" : "";
  const fields = form
    ? Array.from(form.querySelectorAll("input,select,textarea")).slice(0, 60).map((field) => ({
        autocomplete: field.getAttribute("autocomplete") || "",
        text: `${attrOf(field)} ${(field.labels && field.labels[0] && field.labels[0].innerText) || ""}`.slice(0, 200),
      }))
    : [];
  return {
    tag: element.tagName || "",
    type: (element.getAttribute && element.getAttribute("type")) || "",
    text: String(element.innerText || element.value || "").slice(0, 160),
    attrs: attrOf(element).slice(0, 200),
    autocomplete: (element.getAttribute && element.getAttribute("autocomplete")) || "",
    label: String(label).slice(0, 120),
    formFields: fields,
  };
}
