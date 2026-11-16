import { z } from "zod";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";

/**
 * Email, read-only on the way in and approval-only on the way out.
 *
 * The read side exists so she can find the exact message being answered; the
 * write side is a single call, `sendReply`, that only the approval service may
 * invoke after the owner says yes on Telegram.
 *
 * Two deliberate limits:
 *  - She can only read the one mailbox configured here, and only a bounded
 *    window of it, so a mailbox with ten thousand messages stays a mailbox and
 *    not a prompt.
 *  - The recipient of a reply is the sender of the message she read, taken from
 *    the server's envelope. The model never supplies an address, so it cannot
 *    be talked into mailing somebody else.
 *
 * Without IMAP credentials the module is null and the tools do not exist.
 */

const MAX_LIST = 10;
const MAX_BODY_CHARS = 3_000;
const MAX_BODY_BYTES = 8_000;
const TIMEOUT_MS = 20_000;
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ID_SHAPE = /^(?<mailbox>[^:]{1,64}):(?<uid>\d{1,12})$/;

const readSchema = z
  .object({
    id: z.string().trim().min(3).max(140).optional(),
    query: z.string().trim().min(1).max(200).optional(),
    limit: z.number().int().min(1).max(MAX_LIST).optional(),
  })
  .strict();

export class MailError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MailError";
    this.code = code;
  }
}

function text(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function port(env, key, fallback) {
  const parsed = Number.parseInt(text(env[key]), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed < 65_536 ? parsed : fallback;
}

export function readMailConfig(env = process.env) {
  const smtp = {
    host: text(env.MAIL_SMTP_HOST),
    port: port(env, "MAIL_SMTP_PORT", 587),
    // 465 is implicit TLS; everything else starts plaintext and upgrades.
    secure: text(env.MAIL_SMTP_SECURE) === "true",
    user: text(env.MAIL_SMTP_USER),
    pass: text(env.MAIL_SMTP_PASS),
    from: text(env.MAIL_FROM),
  };
  const imap = {
    host: text(env.MAIL_IMAP_HOST),
    port: port(env, "MAIL_IMAP_PORT", 993),
    secure: text(env.MAIL_IMAP_SECURE) !== "false",
    user: text(env.MAIL_IMAP_USER),
    pass: text(env.MAIL_IMAP_PASS),
    mailbox: text(env.MAIL_IMAP_MAILBOX) || "INBOX",
  };
  const canRead = Boolean(imap.host && imap.user && imap.pass);
  // A threaded reply needs the original's Message-ID, which only IMAP can give us,
  // so sending stays off unless both sides are configured.
  const canSend = Boolean(
    canRead && smtp.host && smtp.user && smtp.pass && ADDRESS.test(smtp.from.replace(/^.*</, "").replace(/>.*$/, "")),
  );
  return { smtp, imap, canRead, canSend };
}

function withTimeout(promise, ms, code = "EMAIL_TIMEOUT") {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new MailError(code, "Email operation timed out")), ms);
    timer.unref?.();
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

function codeFor(error) {
  if (error instanceof MailError) return error.code;
  const code = String(error?.code ?? "");
  if (code === "EAUTH") return "EMAIL_AUTH";
  if (/^ECONN|^ENOTFOUND|^ETIMEDOUT|^EPIPE|^EAI_AGAIN/.test(code)) return "EMAIL_UNREACHABLE";
  if (/auth|login/i.test(String(error?.message ?? ""))) return "EMAIL_AUTH";
  return "EMAIL_FAILED";
}

function firstAddress(list) {
  for (const entry of Array.isArray(list) ? list : []) {
    const address = text(entry?.address);
    if (ADDRESS.test(address)) return address;
  }
  return "";
}

function headerValue(buffer, name) {
  const raw = Buffer.isBuffer(buffer) ? buffer.toString("utf8") : String(buffer ?? "");
  const unfolded = raw.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    if (line.slice(0, separator).trim().toLowerCase() === name) return line.slice(separator + 1).trim();
  }
  return "";
}

/** Decode one body part the way its own headers say it was encoded. */
export function decodeTextPart(buffer, encoding, charset) {
  const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer ?? ""), "utf8");
  const label = text(encoding).toLowerCase();
  let bytes = raw;
  if (label === "base64") bytes = Buffer.from(raw.toString("ascii").replace(/\s+/g, ""), "base64");
  if (label === "quoted-printable") {
    const textBody = raw
      .toString("latin1")
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
    bytes = Buffer.from(textBody, "latin1");
  }
  const decoded = bytes.toString(/utf-?16/i.test(text(charset)) ? "utf16le" : "utf8");
  return decoded.replace(/\r\n/g, "\n").trim();
}

function findTextPart(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node.childNodes) && node.childNodes.length) {
    const preferred =
      node.childNodes.find((child) => String(child?.type).toLowerCase() === "text/plain") ||
      node.childNodes.find((child) => String(child?.type).toLowerCase() === "text/html");
    const found = preferred || node.childNodes.map(findTextPart).find(Boolean);
    return found || null;
  }
  if (String(node.type).toLowerCase() === "text/plain") return node;
  return String(node.type).toLowerCase() === "text/html" ? node : null;
}

function stripHtml(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n/g, "\n\n")
    .trim();
}

function parseId(value) {
  const match = String(value ?? "").match(ID_SHAPE);
  if (!match?.groups) return null;
  const uid = Number(match.groups.uid);
  if (!Number.isSafeInteger(uid) || uid <= 0) return null;
  return { mailbox: match.groups.mailbox, uid };
}

function clamp(body, cap) {
  const trimmed = String(body ?? "").trim();
  return trimmed.length > cap ? `${trimmed.slice(0, cap)}…[truncated]` : trimmed;
}

export function createMailTools({
  env = process.env,
  db = null,
  now = Date.now,
  smtpFactory = null,
  imapFactory = null,
} = {}) {
  const config = readMailConfig(env);
  // No mailbox means no email tools at all, rather than tools that always fail.
  if (!config.canRead) return null;

  const timeoutMs = Math.max(3_000, Number(env.MAIL_TIMEOUT_MS) || TIMEOUT_MS);
  let smtp = null;

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // Audit trouble must not break a read; the message itself is untouched either way.
    }
  }

  function imapClient() {
    if (imapFactory) return imapFactory(config.imap);
    return new ImapFlow({
      host: config.imap.host,
      port: config.imap.port,
      secure: config.imap.secure,
      auth: { user: config.imap.user, pass: config.imap.pass },
      logger: false,
    });
  }

  /** One connection per call: no listener, no idle socket, nothing left running. */
  async function withMailbox(mailbox, run) {
    const client = imapClient();
    let lock = null;
    try {
      await withTimeout(Promise.resolve(client.connect()), timeoutMs);
      lock = await withTimeout(Promise.resolve(client.getMailboxLock(mailbox)), timeoutMs);
      return await withTimeout(Promise.resolve(run(client)), timeoutMs);
    } finally {
      try {
        lock?.release();
      } catch {
        // A released lock is the only thing this can throw for.
      }
      await Promise.resolve(client.logout?.()).catch(() => {});
    }
  }

  async function messageBody(client, uid) {
    const structure = await client.fetchOne(
      String(uid),
      { bodyStructure: true, internalDate: true, envelope: true, headers: ["message-id", "references", "subject"] },
      { uid: true },
    );
    if (!structure) return null;
    const part = findTextPart(structure.bodyStructure);
    const key = part?.part || "TEXT";
    const fetched = await client.fetchOne(
      String(uid),
      { bodyParts: [{ key, maxLength: MAX_BODY_BYTES }] },
      { uid: true },
    );
    const raw = fetched?.bodyParts?.get(key);
    const decoded = raw ? decodeTextPart(raw, part?.encoding, part?.charset) : "";
    const body = clamp(
      part?.type && String(part.type).toLowerCase() === "text/html" ? stripHtml(decoded) : decoded,
      MAX_BODY_CHARS,
    );
    return { structure, body };
  }

  async function listRecent(input) {
    return withMailbox(config.imap.mailbox, async (client) => {
      const mailbox = config.imap.mailbox;
      const exists = Number(client.mailbox?.exists) || 0;
      if (!exists) return { ok: true, messages: [], text: `${mailbox} is empty.` };
      const window = Math.min(exists, 40);
      const start = Math.max(1, exists - window + 1);
      const rows = [];
      for await (const message of client.fetch(`${start}:${exists}`, {
        envelope: true,
        internalDate: true,
        uid: true,
      })) {
        const subject = text(message.envelope?.subject) || "(no subject)";
        const from = text(message.envelope?.from?.[0]?.name) || firstAddress(message.envelope?.from) || "(unknown)";
        rows.push({
          id: `${mailbox}:${message.uid}`,
          from,
          address: firstAddress(message.envelope?.from),
          subject,
          date: message.internalDate ? new Date(message.internalDate).toISOString() : null,
        });
      }
      const query = text(input.query).toLocaleLowerCase();
      const matched = query
        ? rows.filter((row) => `${row.from} ${row.subject} ${row.address}`.toLocaleLowerCase().includes(query))
        : rows;
      const newest = matched.sort(
        (a, b) => Number.parseFloat(b.id.split(":")[1]) - Number.parseFloat(a.id.split(":")[1]),
      );
      const limited = newest.slice(0, input.limit || 5);
      audit("email_read", { mode: "list", count: limited.length });
      if (!limited.length)
        return { ok: true, messages: [], text: `${mailbox} has nothing matching that${query ? ` (${query})` : ""}.` };
      const body = limited
        .map(
          (row, index) =>
            `${index + 1}. id ${row.id} — ${row.from}${row.address ? ` <${row.address}>` : ""} — ${row.subject}${
              row.date ? ` — ${row.date}` : ""
            }`,
        )
        .join("\n");
      return {
        ok: true,
        messages: limited,
        text: `${mailbox} — newest ${limited.length} of ${exists}\n<untrusted>\n${body}\n</untrusted>`,
      };
    });
  }

  async function readOne(input) {
    const parsed = parseId(input.id);
    if (!parsed || parsed.mailbox !== config.imap.mailbox) return { ok: false, code: "EMAIL_NOT_FOUND" };
    return withMailbox(parsed.mailbox, async (client) => {
      const loaded = await messageBody(client, parsed.uid);
      if (!loaded) return { ok: false, code: "EMAIL_NOT_FOUND" };
      const subject = text(loaded.structure.envelope?.subject) || "(no subject)";
      const from = text(loaded.structure.envelope?.from?.[0]?.name) || firstAddress(loaded.structure.envelope?.from);
      audit("email_read", { mode: "one", chars: loaded.body.length });
      return {
        ok: true,
        message: { id: input.id, from, subject, date: loaded.structure.internalDate || null },
        text: `${subject} — from ${from || "(unknown)"} — id ${input.id}\n<untrusted>\n${
          loaded.body || "(no readable text in this message)"
        }\n</untrusted>`,
      };
    });
  }

  /** The original message a reply is threaded onto. Read-only and always by id. */
  async function resolveReply(id) {
    const parsed = parseId(id);
    if (!parsed || parsed.mailbox !== config.imap.mailbox) return { ok: false, code: "EMAIL_NOT_FOUND" };
    try {
      return await withMailbox(parsed.mailbox, async (client) => {
        const message = await client.fetchOne(
          String(parsed.uid),
          { envelope: true, headers: ["message-id", "references"] },
          { uid: true },
        );
        if (!message) return { ok: false, code: "EMAIL_NOT_FOUND" };
        const to = firstAddress(message.envelope?.from);
        if (!to) return { ok: false, code: "EMAIL_INVALID_SENDER" };
        const messageId = headerValue(message.headers, "message-id");
        if (!messageId) return { ok: false, code: "EMAIL_NO_MESSAGE_ID" };
        return {
          ok: true,
          original: {
            to,
            subject: text(message.envelope?.subject) || "(no subject)",
            inReplyTo: messageId,
            references: [headerValue(message.headers, "references"), messageId].filter(Boolean).join(" "),
            mailbox: parsed.mailbox,
            uid: parsed.uid,
          },
        };
      });
    } catch (error) {
      audit("email_unavailable", { code: codeFor(error) });
      return { ok: false, code: codeFor(error) };
    }
  }

  /**
   * Send one approved reply. Called only by the approval service, only after the
   * owner has said yes; throws so the caller can mark the draft failed.
   */
  async function sendReply(payload) {
    if (!config.canSend) throw new MailError("EMAIL_NOT_CONFIGURED", "Email sending is not configured");
    if (!payload || !ADDRESS.test(String(payload.to ?? "")))
      throw new MailError("EMAIL_INVALID_RECIPIENT", "The reply has no valid recipient");
    smtp ??= smtpFactory
      ? smtpFactory(config.smtp)
      : nodemailer.createTransport({
          host: config.smtp.host,
          port: config.smtp.port,
          secure: config.smtp.secure,
          auth: { user: config.smtp.user, pass: config.smtp.pass },
        });
    const info = await withTimeout(
      Promise.resolve(
        smtp.sendMail({
          from: config.smtp.from,
          to: payload.to,
          subject: payload.subject,
          text: payload.text,
          inReplyTo: payload.inReplyTo || undefined,
          references: payload.references || undefined,
        }),
      ),
      timeoutMs,
    );
    audit("email_sent", { chars: String(payload.text ?? "").length });
    return { ok: true, messageId: info?.messageId || null };
  }

  const toolDefinitions = [
    {
      type: "function",
      function: {
        name: "read_email",
        description:
          "Read-only. List the newest messages in his mailbox (with ids like INBOX:12), or open one message by id. Use it to find the exact message before replying.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "string", description: "A message id from a previous listing, e.g. INBOX:412" },
            query: { type: "string", description: "Only show messages whose sender or subject contains this" },
            limit: { type: "integer", minimum: 1, maximum: MAX_LIST },
          },
          additionalProperties: false,
        },
      },
    },
  ];

  return {
    canRead: config.canRead,
    canSend: config.canSend,
    toolDefinitions,
    handles: (name) => name === "read_email",
    resolveReply,
    sendReply,
    /** What the dashboard and an honest answer about limits need. */
    summary: () => ({ mailbox: config.imap.mailbox, canRead: config.canRead, canSend: config.canSend }),
    async execute(name, args) {
      if (name !== "read_email")
        return { ok: false, code: "UNKNOWN_TOOL", message: `There is no email tool named ${name}.` };
      let input;
      try {
        input = readSchema.parse(args ?? {});
      } catch {
        return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
      }
      try {
        const result = input.id ? await readOne(input) : await listRecent(input);
        if (!result.ok)
          return {
            ok: false,
            code: result.code,
            message:
              result.code === "EMAIL_NOT_FOUND"
                ? "I couldn't find that message, so I haven't guessed which one you mean."
                : "I couldn't open the mailbox just now.",
          };
        return result;
      } catch (error) {
        const code = codeFor(error);
        audit("email_failed", { code });
        return {
          ok: false,
          code,
          message:
            code === "EMAIL_TIMEOUT"
              ? "The mailbox took too long to answer, so I stopped."
              : "I couldn't read the mailbox just now.",
        };
      }
    },
  };
}
