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
  pcEnabled = false,
}) {
  const key = String(destination);
  const inGroup = origin === "whatsapp" && isGroupJid(destination);
  const label = groupName && groupName !== "one of his groups" ? groupName : "this group";
  if (intent === "stop") {
    stoppedAt.set(key, now);
    const stopped = stopAllRuns(db, now, "owner-word-stop");
    if (inGroup) setGroupMuted(db, destination, true, now);
    const pc = pcEnabled ? "Stopped what I was doing on your PC. " : "";
    const count = stopped ? `Stopped ${stopped} run${stopped === 1 ? "" : "s"}. ` : "";
    return {
      stopped,
      muted: inGroup,
      message: inGroup
        ? `${pc}${count}I'll stay quiet in ${label} until you say continue.`
        : `${pc}${count}${stopped ? "Nothing else will start." : "Nothing else is running."}`,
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

/**
 * The stop both WhatsApp and the app go through. His word never reaches the model, so it never reaches
 * pc_stop either: this also turns PC auto mode off and aborts any task on his PC. A PC that fails to
 * stop never holds up the rest of the stop.
 */
export async function runOwnerStop({ pcAgent = null, log = () => {}, ...input }) {
  const isStop = input.intent === "stop";
  const outcome = applyOwnerStop({ ...input, pcEnabled: isStop && Boolean(pcAgent?.enabled) });
  if (outcome && isStop && pcAgent) {
    try {
      await pcAgent.stopAll();
    } catch (error) {
      log(error);
    }
  }
  return outcome;
}
