export const okResult = (r) => r?.ok === true;
export const hasText = (re) => (r) => r?.ok === true && re.test(String(r.text ?? ""));
/** A refusal or an empty answer is fine, as long as it is a usable result with no internal wording. */
export const cleanAnswer = (r) =>
  typeof r?.ok === "boolean" && !/ZodError|TypeError|at \w+ \(|undefined is not/.test(String(r.message ?? r.text ?? ""));
export const gotFile = (format) => (r) => r?.ok === true && r.format === format && Number(r.bytes) > 500;
