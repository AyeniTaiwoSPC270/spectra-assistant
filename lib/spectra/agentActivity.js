/**
 * Who on the team is working right now, and on what. It lives in memory only: it is a glance for the
 * Team screen, not a record, and it clears itself when the job ends or the server restarts.
 */

const active = new Map();

/** Mark a teammate busy with a job. Returns the function that marks it done. */
export function beginWork(agent, title, now = Date.now()) {
  const name = String(agent ?? "").trim().toLowerCase();
  if (!name) return () => {};
  const entry = { title: String(title ?? "").slice(0, 120), since: Number(now) };
  const jobs = active.get(name) ?? [];
  jobs.push(entry);
  active.set(name, jobs);
  return () => {
    const left = (active.get(name) ?? []).filter((job) => job !== entry);
    if (left.length) active.set(name, left);
    else active.delete(name);
  };
}

/** The job a teammate is on, or null when it is idle. */
export function workingOn(agent) {
  const jobs = active.get(String(agent ?? "").trim().toLowerCase());
  return jobs?.length ? { title: jobs[0].title, since: jobs[0].since, jobs: jobs.length } : null;
}

export function clearActivity() {
  active.clear();
}
