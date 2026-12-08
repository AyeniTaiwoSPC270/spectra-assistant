// A tiny language server for tests: Content-Length framing over stdio, a few canned answers.
// `--chunk` makes it write every frame in two pieces, split inside the header, to prove the client copes.
const chunked = process.argv.includes("--chunk");
const hang = process.argv.includes("--hang-hover");
let buffer = Buffer.alloc(0);

// Frames go out one at a time, so a delayed second half can never be overtaken by the next frame.
let sending = Promise.resolve();

function send(message) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  const frame = Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body]);
  if (!chunked) {
    process.stdout.write(frame);
    return;
  }
  sending = sending.then(
    () =>
      new Promise((resolve) => {
        process.stdout.write(frame.subarray(0, 7));
        setTimeout(() => {
          process.stdout.write(frame.subarray(7));
          resolve();
        }, 5);
      }),
  );
}

const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });

function handle(message) {
  const { id, method, params } = message;
  if (method === "initialize") return reply(id, { capabilities: { definitionProvider: true, referencesProvider: true, hoverProvider: true } });
  if (method === "initialized") {
    // One diagnostic, sent unprompted, as real servers do once a file is known.
    return send({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: { uri: "file:///repo/a.js", diagnostics: [{ range: { start: { line: 2, character: 0 } }, severity: 1, message: "Cannot find name 'x'." }] },
    });
  }
  if (method === "textDocument/definition")
    return reply(id, [{ uri: "file:///repo/a.js", range: { start: { line: 4, character: 0 }, end: { line: 4, character: 3 } } }]);
  if (method === "textDocument/references")
    return reply(id, [
      { uri: "file:///repo/a.js", range: { start: { line: 4, character: 0 } } },
      { uri: "file:///repo/src/b.js", range: { start: { line: 9, character: 2 } } },
    ]);
  if (method === "textDocument/hover") {
    if (hang) return undefined;
    return reply(id, { contents: { kind: "markdown", value: "```ts\nfunction add(a, b): number\n```" } });
  }
  if (method === "textDocument/documentSymbol") return reply(id, [{ name: "add", kind: 12, range: { start: { line: 0 } }, selectionRange: { start: { line: 0 } } }]);
  if (method === "workspace/symbol") return reply(id, [{ name: "add", kind: 12, location: { uri: "file:///repo/a.js", range: { start: { line: 0 } } } }]);
  if (method === "shutdown") return reply(id, null);
  if (method === "exit") return process.exit(0);
  if (id !== undefined) return fail(id, -32601, `Method not found: ${method}`);
  return undefined;
}

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const length = Number(buffer.subarray(0, end).toString("ascii").match(/Content-Length:\s*(\d+)/i)?.[1]);
    if (buffer.length < end + 4 + length) return;
    const body = buffer.subarray(end + 4, end + 4 + length).toString("utf8");
    buffer = buffer.subarray(end + 4 + length);
    handle(JSON.parse(body));
  }
});
process.stdin.on("end", () => process.exit(0));
