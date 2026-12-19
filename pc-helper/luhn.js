/**
 * Card numbers, found in text she is about to type. One place, so the server's rules and the PC helper's
 * own gate agree. Pure: nothing here keeps or logs the text it is given.
 */

/** True when the digit string passes the Luhn check card numbers use. */
export function luhnValid(digits) {
  const text = String(digits);
  if (!/^\d+$/.test(text)) return false;
  let sum = 0;
  for (let i = 0; i < text.length; i += 1) {
    let n = Number(text[text.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/**
 * True when the text holds a Luhn-valid run of 13 to 19 digits. Digits may be grouped with single spaces
 * or dashes; any whole groups in a row that add up to 13-19 digits count, so a card number followed by a
 * CVV or an expiry is still caught.
 */
export function containsCardNumber(text) {
  const runs = String(text ?? "").match(/\d+(?:[ -]\d+)*/g) ?? [];
  for (const run of runs) {
    const groups = run.split(/[ -]/);
    for (let start = 0; start < groups.length; start += 1) {
      let digits = "";
      for (let end = start; end < groups.length; end += 1) {
        digits += groups[end];
        if (digits.length > 19) break;
        if (digits.length >= 13 && luhnValid(digits)) return true;
      }
    }
  }
  return false;
}
