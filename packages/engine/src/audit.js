import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/** An auditFn that appends one JSON line per event. Never throws: an audit failure must not stop a turn. */
export function createFileAudit(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  return (_db, ts, event, detail) => {
    try {
      appendFileSync(file, `${JSON.stringify({ ts, event, detail })}\n`);
    } catch {
      // See above.
    }
  };
}
