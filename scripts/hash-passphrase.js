import { hashPassphrase } from "../lib/spectra/api/auth.js";

async function readPassphrase() {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks)
      .toString("utf8")
      .replace(/[\r\n]+$/, "");
  }

  const input = process.stdin;
  const output = process.stderr;
  let value = "";
  output.write("Passphrase: ");
  input.setRawMode(true);
  input.resume();
  try {
    for await (const chunk of input) {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") throw new Error("Cancelled");
        if (character === "\r" || character === "\n") {
          output.write("\n");
          return value;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
          output.write("\b \b");
        } else if (character >= " ") {
          value += character;
          output.write("*");
        }
      }
    }
    return value;
  } finally {
    input.setRawMode(false);
    input.pause();
  }
}

try {
  const passphrase = await readPassphrase();
  if (!passphrase) throw new Error("Passphrase cannot be empty");
  process.stdout.write(`${await hashPassphrase(passphrase)}\n`);
} catch (error) {
  process.stderr.write(`${error.message || "Could not hash passphrase"}\n`);
  process.exitCode = 1;
}
