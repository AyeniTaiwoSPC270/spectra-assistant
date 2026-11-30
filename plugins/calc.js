/**
 * A small arithmetic parser. `eval` is never used: this bot runs commands a model can
 * compose, and a calculator is not a place to hand JavaScript an expression.
 */
function evaluate(source) {
  const text = String(source).replace(/,/g, "").replace(/\s+/g, "");
  let at = 0;

  const eat = (expected) => {
    if (text[at] !== expected) return false;
    at += 1;
    return true;
  };

  function number() {
    if (eat("(")) {
      const value = expression();
      if (!eat(")")) throw new Error("missing closing bracket");
      return value;
    }
    if (eat("-")) return -number();
    if (eat("+")) return number();
    const start = at;
    while (at < text.length && /[0-9.]/.test(text[at])) at += 1;
    if (start === at) throw new Error("I expected a number");
    const value = Number(text.slice(start, at));
    if (!Number.isFinite(value)) throw new Error("that isn't a number");
    return value;
  }

  function power() {
    const base = number();
    if (eat("^")) return base ** power();
    return base;
  }

  function term() {
    let value = power();
    for (;;) {
      if (eat("*")) value *= power();
      else if (eat("/")) {
        const divisor = power();
        if (divisor === 0) throw new Error("division by zero");
        value /= divisor;
      } else if (eat("%")) {
        const divisor = power();
        if (divisor === 0) throw new Error("division by zero");
        value %= divisor;
      } else return value;
    }
  }

  function expression() {
    let value = term();
    for (;;) {
      if (eat("+")) value += term();
      else if (eat("-")) value -= term();
      else return value;
    }
  }

  if (!text) throw new Error("nothing to calculate");
  const result = expression();
  if (at !== text.length) throw new Error("I couldn't read the rest of that");
  return result;
}

export default {
  name: "calc",
  description: "Do arithmetic",
  category: "Utility",
  usage: "calc <expression>, e.g. calc (1200 * 3) / 7",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    const source = args.join(" ").trim();
    if (!source) return sock.sendMessage(chatID, { text: "Usage: .calc <expression>, e.g. .calc 1200 * 3." });
    try {
      const result = evaluate(source);
      const shown = Number.isInteger(result) ? String(result) : String(Number(result.toFixed(10)));
      await sock.sendMessage(chatID, { text: `${source} = *${shown}*` });
    } catch (error) {
      await sock.sendMessage(chatID, {
        text: `I couldn't calculate that: ${error.message}. Use numbers, + - * / % ^ and brackets.`,
      });
    }
  },
};
