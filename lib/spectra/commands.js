import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const HELP = [
  "Spectra direct commands (no AI call):",
  "/goals · /wins · /reminders · /events · /memories",
  "/forget <memory-id> · /done <goal-id> · /pending · /status · /chats · /docs",
  "/approve <id> sends an approved draft · /reject <id> discards it · /edit <id> <text> replaces the draft.",
].join("\n");

function local(value, timezone) {
  return dayjs(value).tz(timezone).format("ddd, D MMM HH:mm");
}

function listRows(title, rows, render) {
  if (!rows.length) return `No ${title.toLowerCase()} yet.`;
  return `${title}:\n${rows.map(render).join("\n")}`;
}

function pendingSummary(row) {
  try {
    const payload = JSON.parse(row.payload);
    return `${row.kind}: ${payload.recipient || payload.title || ""} ${payload.text || payload.brief || ""}`.trim();
  } catch {
    return row.kind;
  }
}

function audit(db, now, event, detail) {
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
    now,
    event,
    JSON.stringify(detail),
  );
}

/** Execute a small, fixed set of owner-only commands without invoking any model. */
export async function handleDirectCommand({
  command,
  args = [],
  db,
  now = Date.now(),
  timezone = process.env.TIMEZONE || "Africa/Lagos",
  transport = "whatsapp",
  approvalService = null,
}) {
  const cmd = String(command || "help")
    .toLowerCase()
    .replace(/^\//, "");
  switch (cmd) {
    case "help":
      return HELP;
    case "goals": {
      const rows = db
        .prepare("SELECT id, title, status FROM goals WHERE status = 'open' ORDER BY created_at DESC LIMIT 30")
        .all();
      return listRows("Goals", rows, (row) => `#${row.id} ${row.title} [${row.status}]`);
    }
    case "wins": {
      const rows = db.prepare("SELECT id, text, created_at FROM wins ORDER BY created_at DESC LIMIT 10").all();
      return listRows("Recent wins", rows, (row) => `#${row.id} ${local(row.created_at, timezone)} — ${row.text}`);
    }
    case "reminders": {
      const rows = db
        .prepare("SELECT id, text, due_at, was_late FROM reminders WHERE sent_at IS NULL ORDER BY due_at LIMIT 30")
        .all();
      return listRows(
        "Reminders",
        rows,
        (row) => `#${row.id} ${local(row.due_at, timezone)} — ${row.text}${row.was_late ? " (late)" : ""}`,
      );
    }
    case "events": {
      const rows = db
        .prepare("SELECT id, title, starts_at, ends_at FROM events WHERE starts_at >= ? ORDER BY starts_at LIMIT 30")
        .all(now);
      return listRows("Upcoming events", rows, (row) => `#${row.id} ${local(row.starts_at, timezone)} — ${row.title}`);
    }
    case "memories": {
      const rows = db.prepare("SELECT id, content, tags FROM memories ORDER BY updated_at DESC LIMIT 30").all();
      return listRows("Memories", rows, (row) => `#${row.id} ${row.content}${row.tags ? ` [${row.tags}]` : ""}`);
    }
    case "forget": {
      const id = Number(args[0]);
      if (!Number.isSafeInteger(id) || id <= 0) return "Usage: /forget <memory-id>";
      const result = db.prepare("DELETE FROM memories WHERE id = ?").run(id);
      audit(db, now, "memory_forgotten", { id, deleted: result.changes === 1 });
      return result.changes === 1 ? `Forgot memory #${id}.` : `Memory #${id} was not found.`;
    }
    case "done": {
      const id = Number(args[0]);
      if (!Number.isSafeInteger(id) || id <= 0) return "Usage: /done <goal-id>";
      const result = db
        .prepare("UPDATE goals SET status = 'done', done_at = ? WHERE id = ? AND status = 'open'")
        .run(now, id);
      audit(db, now, "goal_completed", { id, changed: result.changes === 1 });
      return result.changes === 1 ? `Marked goal #${id} done.` : `Open goal #${id} was not found.`;
    }
    case "pending": {
      const rows = db
        .prepare(
          "SELECT id, kind, payload, expires_at FROM pending_actions WHERE status = 'pending' AND expires_at > ? ORDER BY created_at",
        )
        .all(now);
      return listRows(
        "Pending actions",
        rows,
        (row) => `#${row.id} expires ${local(row.expires_at, timezone)} — ${pendingSummary(row)}`,
      );
    }
    case "approve":
    case "reject": {
      const id = Number(args[0]);
      if (!Number.isSafeInteger(id) || id <= 0) return `Usage: /${cmd} <pending-action-id>`;
      if (!approvalService) return "The approval service is not available. Nothing was sent.";
      const result =
        cmd === "approve" ? await approvalService.approve(id, transport) : approvalService.reject(id, transport);
      if (result.ok)
        return cmd === "approve" ? `Approved and sent pending action #${id}.` : `Rejected pending action #${id}.`;
      if (result.code === "EXPIRED") return `Pending action #${id} expired. Nothing was sent.`;
      if (result.code === "RECIPIENT_NOT_ALLOWED")
        return `Recipient for pending action #${id} is no longer allowed. Nothing was sent.`;
      if (result.code === "TRANSPORT_UNAVAILABLE")
        return "WhatsApp is disconnected. The draft remains pending; nothing was sent.";
      if (result.code === "SEND_FAILED")
        return `Sending pending action #${id} failed. It will not be retried automatically.`;
      return `Pending action #${id} was not found or was already decided. Nothing was sent.`;
    }
    case "edit": {
      const id = Number(args[0]);
      const text = args.slice(1).join(" ").trim();
      if (!Number.isSafeInteger(id) || id <= 0 || !text || text.length > 4000)
        return "Usage: /edit <pending-action-id> <replacement text>";
      if (!approvalService) return "The approval service is not available. Nothing was sent.";
      const result = approvalService.edit(id, text, transport);
      if (result.ok) return `Created replacement draft #${result.id}. Review it before approving; nothing was sent.`;
      if (result.code === "EXPIRED") return `Pending action #${id} expired. Nothing was sent.`;
      return `Pending action #${id} was not found or was already decided. Nothing was sent.`;
    }
    case "status": {
      const providerSet = Boolean(process.env.OPENROUTER_API_KEY);
      const routeCount = db.prepare("SELECT COUNT(*) AS count FROM provider_routes WHERE models != '[]'").get().count;
      return `Spectra database: ready\nOpenRouter key configured: ${providerSet ? "yes" : "no"}\nProvider routes configured: ${routeCount}`;
    }
    case "chats": {
      const rows = db
        .prepare("SELECT jid, label, can_read, can_send, retention_days FROM chat_access ORDER BY label, jid")
        .all();
      return listRows(
        "Allowed chats",
        rows,
        (row) =>
          `- ${row.label || row.jid}: read=${Boolean(row.can_read)}, send=${Boolean(row.can_send)}, retention=${row.retention_days}d`,
      );
    }
    case "docs": {
      const rows = db.prepare("SELECT id, title, updated_at FROM documents ORDER BY updated_at DESC LIMIT 30").all();
      return listRows(
        "Documents",
        rows,
        (row) => `#${row.id} ${row.title} (updated ${local(row.updated_at, timezone)})`,
      );
    }
    default:
      return `Unknown Spectra command: ${cmd}\n\n${HELP}`;
  }
}
