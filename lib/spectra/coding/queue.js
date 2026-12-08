/**
 * One core means one heavy command. Everything that compiles, installs or tests goes
 * through here, so a second session waits its turn instead of making the first one's
 * timings a lie.
 */
export function createHeavyQueue() {
  let tail = Promise.resolve();
  // The head is the command that is running, or the one about to be, so a status read right
  // after run() already names it instead of reporting an idle queue.
  const entries = [];

  return {
    run(label, fn) {
      const entry = { label: String(label), queuedAt: Date.now() };
      entries.push(entry);
      const started = tail.then(() => fn());
      // The chain must survive a failure, or one bad test run blocks every later command.
      const settle = () => {
        entries.splice(entries.indexOf(entry), 1);
      };
      tail = started.then(settle, settle);
      return started;
    },
    depth() {
      return entries.length;
    },
    current() {
      return entries[0]?.label ?? null;
    },
    /** Running first, then the ones waiting, with how long each has been in the queue. */
    snapshot(now = Date.now()) {
      return entries.map((entry, index) => ({ label: entry.label, running: index === 0, waitedMs: now - entry.queuedAt }));
    },
  };
}

/** The commands that must queue: anything the shell would not run unattended, plus test runs. */
export function isHeavyCommand(command, verdict) {
  if (verdict !== "run") return true;
  return /^(?:npm|yarn|pnpm)\s+(?:run\s+)?test\b/.test(String(command ?? "").trim());
}
