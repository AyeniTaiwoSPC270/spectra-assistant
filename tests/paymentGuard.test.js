import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { PAYMENT_STEP_MESSAGE, isPaymentField, isPaymentHost, looksLikeCardNumber, paymentRefusal } from "../lib/spectra/paymentGuard.js";
import { createBrowserService } from "../lib/spectra/browserService.js";
import { createBrowserTools } from "../lib/spectra/browser.js";
import { classifyTool } from "../lib/spectra/autonomy.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { initSpectra, onWhatsAppMessage } from "../lib/spectra/index.js";

/**
 * She prepares; he pays. These cover the rules on their own, the browser service that
 * enforces them, and the hand-off that puts the half-finished order in his hands.
 */

test("a card number is spotted by shape and checksum, however it is spaced, and a phone number is not", () => {
  for (const number of ["4111 1111 1111 1111", "4111-1111-1111-1111", "5500000000000004", "378282246310005", "6011111111111117"])
    assert.equal(looksLikeCardNumber(number), true, number);
  for (const other of ["2347000000000", "2348000000008", "4111 1111 1111 1112", "123456789012", "08029061967", "2348029061967", "hello", "", "12345"])
    assert.equal(looksLikeCardNumber(other), false, other);
});

test("payment fields are recognised by what the page calls them", () => {
  for (const field of [
    { autocomplete: "cc-number", text: "" },
    { autocomplete: "cc-exp", text: "" },
    { autocomplete: "", text: "text cardnumber Card number" },
    { autocomplete: "", text: "text cvv Security code" },
    { autocomplete: "", text: "text iban IBAN" },
    { autocomplete: "", text: "text acct Account number" },
    { autocomplete: "", text: "text Expiry date MM/YY" },
  ])
    assert.equal(isPaymentField(field), true, JSON.stringify(field));
  for (const field of [
    { autocomplete: "email", text: "email Email address" },
    { autocomplete: "name", text: "text fullname Full name" },
    { autocomplete: "street-address", text: "text address Delivery address" },
    { autocomplete: "postal-code", text: "text pin Postal code" },
    { autocomplete: "", text: "search q Search products" },
  ])
    assert.equal(isPaymentField(field), false, JSON.stringify(field));
});

test("the pay button and the payment form are refused; browsing, carts and ordinary forms are not", () => {
  const button = (text, extra = {}) => ({ tag: "BUTTON", type: "button", text, attrs: "", formFields: [], ...extra });
  for (const text of ["Pay now", "Pay ₦25,000", "Pay $12.50", "Place your order", "Place order", "Complete purchase", "Complete your payment", "Buy now", "Confirm and pay", "Confirm payment", "Submit order", "Make a payment", "Donate now"])
    assert.equal(paymentRefusal({ kind: "click", facts: button(text), url: "https://shop.example/checkout" }), "pay_button", text);
  for (const text of ["Add to cart", "Checkout", "Continue to payment", "Proceed to checkout", "Next", "Search", "Apply coupon", "Payment options", "Paypal or card", "Save for later"])
    assert.equal(paymentRefusal({ kind: "click", facts: button(text), url: "https://shop.example/cart" }), null, text);
  const cardForm = [{ autocomplete: "cc-number", text: "" }, { autocomplete: "", text: "text email Email" }];
  // A plain-looking submit inside a form that collects card details is the payment.
  assert.equal(paymentRefusal({ kind: "click", facts: button("Continue", { type: "submit", formFields: cardForm }), url: "https://shop.example/pay" }), "payment_form");
  assert.equal(paymentRefusal({ kind: "click", facts: button("Search", { type: "submit", formFields: [{ autocomplete: "", text: "search q" }] }), url: "https://shop.example/" }), null);
  // Enter inside a card form submits it.
  assert.equal(paymentRefusal({ kind: "press", facts: { tag: "INPUT", type: "text", text: "", attrs: "", formFields: cardForm }, url: "https://shop.example/pay" }), "payment_form");
  assert.equal(paymentRefusal({ kind: "press", facts: { tag: "INPUT", type: "search", text: "", attrs: "", formFields: [] }, url: "https://shop.example/" }), null);
});

test("typing a card detail is refused into any field, and ordinary typing is not", () => {
  const field = (extra) => ({ tag: "INPUT", type: "text", text: "", attrs: "", autocomplete: "", label: "", formFields: [], ...extra });
  assert.equal(paymentRefusal({ kind: "type", facts: field({ autocomplete: "cc-number" }), text: "anything", url: "https://shop.example/" }), "payment_field");
  assert.equal(paymentRefusal({ kind: "type", facts: field({ attrs: "text cvv", label: "Security code" }), text: "123", url: "https://shop.example/" }), "payment_field");
  // A card number is refused even in a field the page labels something harmless.
  assert.equal(paymentRefusal({ kind: "type", facts: field({ attrs: "text notes", label: "Order notes" }), text: "4111 1111 1111 1111", url: "https://shop.example/" }), "card_number");
  assert.equal(paymentRefusal({ kind: "type", facts: field({ autocomplete: "email", attrs: "email" }), text: "ada@example.com", url: "https://shop.example/" }), null);
  assert.equal(paymentRefusal({ kind: "type", facts: field({ autocomplete: "tel" }), text: "08029061967", url: "https://shop.example/" }), null);
});

test("a payment provider's own page is never driven, whatever is on it", () => {
  for (const url of ["https://checkout.paystack.com/abc123", "https://js.stripe.com/v3/", "https://www.paypal.com/checkoutnow", "https://pay.flutterwave.com/x", "https://checkout.razorpay.com/"])
    assert.equal(isPaymentHost(url), true, url);
  for (const url of ["https://shop.example/checkout", "https://paystack-fans.example.org/", "https://example.com/stripe", "not a url"])
    assert.equal(isPaymentHost(url), false, url);
  assert.equal(paymentRefusal({ kind: "click", facts: { tag: "A", text: "Back", formFields: [] }, url: "https://checkout.paystack.com/abc" }), "payment_host");
});

// --- The browser service, with a fake page --------------------------------------------

function fakeBrowser({ url = "https://shop.example/checkout", facts = {}, focusedFacts = null } = {}) {
  const log = [];
  const element = (kindFacts) => ({
    count: async () => 1,
    evaluate: async () => kindFacts,
    click: async () => log.push("click"),
    fill: async (value) => log.push(`fill:${value}`),
    first() {
      return this;
    },
  });
  const page = {
    isClosed: () => false,
    setDefaultTimeout() {},
    setDefaultNavigationTimeout() {},
    url: () => url,
    title: async () => "Shop",
    locator: (selector) => (selector === ":focus" ? element(focusedFacts) : element(facts)),
    getByText: () => element(facts),
    keyboard: { press: async (key) => log.push(`press:${key}`) },
    mouse: { wheel: async () => {} },
    goBack: async () => {},
    waitForTimeout: async () => {},
    evaluate: async () => "page text",
    innerText: async () => "page text",
    $: async () => null,
  };
  const context = { route: async () => {}, pages: () => [page], on() {}, close: async () => {} };
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-pay-profile-"));
  const service = createBrowserService({ token: "t", profileDir: dir, loadPlaywright: async () => ({ chromium: { launchPersistentContext: async () => context } }) });
  return { service, log, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const submit = (text, formFields = []) => ({ tag: "BUTTON", type: "submit", text, attrs: "", formFields });
const cardFields = [{ autocomplete: "cc-number", text: "" }];

test("the service will not click pay, type a card, or press Enter in a card form, and does everything else", async () => {
  {
    const { service, log, cleanup } = fakeBrowser({ facts: submit("Pay now", cardFields) });
    await assert.rejects(service.act({ kind: "click", target: "Pay now" }), (error) => error.code === "PAYMENT_STEP" && error.message === PAYMENT_STEP_MESSAGE);
    assert.deepEqual(log, [], "the button was never clicked");
    await service.close();
    cleanup();
  }
  {
    const { service, log, cleanup } = fakeBrowser({ facts: { tag: "INPUT", type: "text", text: "", attrs: "text cardnumber", label: "Card number", autocomplete: "cc-number", formFields: [] } });
    await assert.rejects(service.act({ kind: "type", target: "Card number", text: "4111 1111 1111 1111" }), (error) => error.code === "PAYMENT_STEP");
    assert.deepEqual(log, [], "nothing was typed");
    await service.close();
    cleanup();
  }
  {
    const { service, log, cleanup } = fakeBrowser({ focusedFacts: { tag: "INPUT", type: "text", text: "", attrs: "", formFields: cardFields } });
    await assert.rejects(service.act({ kind: "press", key: "Enter" }), (error) => error.code === "PAYMENT_STEP");
    assert.deepEqual(log, [], "Enter was never pressed");
    await service.close();
    cleanup();
  }
  {
    const { service, log, cleanup } = fakeBrowser({ facts: submit("Add to cart") });
    await service.act({ kind: "click", target: "Add to cart" });
    await service.act({ kind: "type", target: "Full name", text: "Ada Obi" });
    assert.deepEqual(log, ["click", "click", "fill:Ada Obi"]);
    await service.close();
    cleanup();
  }
  {
    const { service, log, cleanup } = fakeBrowser({ url: "https://checkout.paystack.com/x", facts: submit("Back") });
    await assert.rejects(service.act({ kind: "click", target: "Back" }), (error) => error.code === "PAYMENT_STEP");
    assert.deepEqual(log, []);
    await service.close();
    cleanup();
  }
});

// --- The hand-off ----------------------------------------------------------------------

test("hand_off is a read: it sends a picture and a summary and moves nothing", () => {
  assert.equal(classifyTool("hand_off").actionClass, "read");
});

test("hand_off takes a picture, keeps the summary, and tells her not to say it was paid", async () => {
  const client = { screenshot: async () => ({ path: "/x/shot.jpg", url: "https://shop.example/checkout", title: "Checkout" }) };
  const tools = createBrowserTools({ env: {}, client });
  const result = await tools.execute("hand_off", { summary: "Two items, N25,000 total, delivery to Lagos. Card details are left." });
  assert.equal(result.ok, true);
  assert.equal(result.summary, "Two items, N25,000 total, delivery to Lagos. Card details are left.");
  assert.match(result.text, /does not say the order was placed or paid|do not say the order was placed or paid/);
  assert.equal((await tools.execute("hand_off", {})).code, "INVALID_TOOL_ARGS");
});

test("through the whole runtime, a hand-off puts the picture and what is left in his chat", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-handoff-test-"));
  const shotsDir = path.resolve(process.cwd(), "data/browser");
  mkdirSync(shotsDir, { recursive: true });
  const shot = path.join(shotsDir, `handoff-test-${Date.now()}.jpg`);
  writeFileSync(shot, Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex"));
  const service = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: true, path: shot, url: "https://shop.example/checkout", title: "Checkout" }));
  });
  await new Promise((resolve) => service.listen(0, "127.0.0.1", resolve));
  const db = openSpectraDb(path.join(root, "spectra.db"));
  const OWNER = "2348000000000@s.whatsapp.net";
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { getPNForLID: async () => OWNER } },
    async sendMessage(to, content, options) {
      sent.push({ to, content });
      return { key: { id: options?.messageId || `out-${sent.length}` } };
    },
  };
  let calls = 0;
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(root, "docs"),
    env: {
      SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", SPECTRA_ROUTER: "off", SPECTRA_FRESHNESS: "off",
      SPECTRA_BROWSER_TOKEN: "t", SPECTRA_BROWSER_PORT: String(service.address().port),
    },
    provider: {
      async generate(request) {
        if (request.task !== "chat") return { text: "{}", toolCalls: [] };
        calls += 1;
        return calls === 1
          ? { text: "", toolCalls: [{ id: "h1", name: "hand_off", args: { summary: "Two items, N25,000, ready for payment." } }] }
          : { text: "It is ready. Pay on the page I sent: https://shop.example/checkout", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, { key: { id: `h-${Date.now()}`, fromMe: true, remoteJid: OWNER }, message: { conversation: "Buy the shoes for me." } });
    const picture = sent.find(({ content }) => Buffer.isBuffer(content.image));
    assert.ok(picture, JSON.stringify(sent.map(({ content }) => content.text || Object.keys(content))));
    assert.match(picture.content.caption, /Two items, N25,000, ready for payment\./);
    assert.match(picture.content.caption, /https:\/\/shop\.example\/checkout/);
    assert.ok(sent.some(({ content }) => /Pay on the page/.test(content.text || "")));
  } finally {
    await runtime.stop();
    db.close();
    await new Promise((resolve) => service.close(resolve));
    rmSync(shot, { force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
