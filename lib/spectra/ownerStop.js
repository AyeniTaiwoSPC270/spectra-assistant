import { isGroupJid } from "./ownerIdentity.js";
import { groupSettings, setGroupMuted } from "./groupParticipation.js";
import { stopAllRuns } from "./runs.js";

/**
 * What "stop" actually does, kept out of the transport so it can be proven without
 * a phone. It cancels every run that could still act, remembers the moment so a
 * reply already in flight is dropped, and in a group it mutes her there.
 *
 * Returns null when the word was not really a stop for this conversation — a
 * "continue" with nothing stopped is ordinary speech and stays with the model.
 */
export function applyOwnerStop({
  db,
  intent,
  origin,
  destination,
  groupName = null,
  now = Date.now(),
  stoppedAt = new Map(),
}) {
  const key = String(destination);
  const inGroup = origin === "whatsapp" && isGroupJid(destination);
  const label = groupName && groupName !== "one of his groups" ? groupName : "this group";
  if (intent === "stop") {
    stoppedAt.set(key, now);
    const stopped = stopAllRuns(db, now, "owner-word-stop");
    if (inGroup) setGroupMuted(db, destination, true, now);
    const count = stopped ? `Stopped ${stopped} run${stopped === 1 ? "" : "s"}. ` : "";
    return {
      stopped,
      muted: inGroup,
      message: inGroup
        ? `${count}I'll stay quiet in ${label} until you say continue.`
        : `${count}${stopped ? "Nothing else will start." : "Nothing else is running."}`,
    };
  }
  const mutedHere = inGroup && groupSettings(db, destination).muted;
  if (!stoppedAt.has(key) && !mutedHere) return null;
  stoppedAt.delete(key);
  if (inGroup) {
    setGroupMuted(db, destination, false, now);
    return { stopped: 0, muted: false, message: `Back. I can speak in ${label} again.` };
  }
  return { stopped: 0, muted: false, message: "Back. I'll answer normally again." };
}
