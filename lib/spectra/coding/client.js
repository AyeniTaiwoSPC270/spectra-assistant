/** The CLI's half of the API: the same verbs, over HTTP. */
export function createRemoteClient({ base, token, fetchImpl = fetch }) {
  const call = async (method, url, body) => {
    let response;
    try {
      response = await fetchImpl(`${base.replace(/\/$/, "")}${url}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      return { ok: false, code: "UNREACHABLE", message: "I could not reach the server." };
    }
    const json = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, code: json?.error?.code || `HTTP_${response.status}`, message: json?.error?.message || "That request failed." };
    return { ok: true, ...json };
  };
  return {
    repos: () => call("GET", "/api/code/repos"),
    start: ({ repo, goal, mode }) => call("POST", "/api/code/sessions", { repo, goal, mode }),
    session: (id) => call("GET", `/api/code/sessions/${id}`),
    events: (id, afterSeq = 0) => call("GET", `/api/code/sessions/${id}/events?afterSeq=${afterSeq}`),
    diff: (id) => call("GET", `/api/code/sessions/${id}/diff`),
    stop: (id) => call("POST", `/api/code/sessions/${id}/stop`, {}),
    mode: (id, mode) => call("POST", `/api/code/sessions/${id}/mode`, { mode }),
    approve: (id, allow) => call("POST", `/api/code/approvals/${id}`, { allow }),
  };
}
