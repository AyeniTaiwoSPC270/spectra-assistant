import { useState } from "react";
import { apiRequest } from "../lib/api.js";
import { useApiResource } from "../lib/useApiResource.js";
import { Badge, Button, Card, EmptyState } from "../components/ui/Primitives.jsx";
import { localDate } from "../lib/format.js";

/**
 * Accounts she is signed in to. A token is pasted here and goes straight to the server,
 * which keeps it encrypted: it is never shown again, and never goes through a chat where
 * it would sit in the history. GitHub and Google sign in from chat (/connect) because they
 * use a one-time code rather than a secret.
 */
export function ConnectionsPage() {
  const { data, loading, error, reload } = useApiResource("/api/connections", { events: ["connection"] });
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const connected = new Map((data?.items || []).map((item) => [item.provider, item]));

  async function save(provider) {
    const token = (drafts[provider] || "").trim();
    if (!token) return;
    setBusy(provider);
    setNotice("");
    try {
      await apiRequest(`/api/connections/${provider}`, { method: "PUT", body: JSON.stringify({ token }) });
      setDrafts((current) => ({ ...current, [provider]: "" }));
      setNotice("Saved and encrypted. It switches on at the next restart: say /restart in chat.");
      await reload();
    } catch (cause) {
      setNotice(cause.message || "That could not be saved.");
    } finally {
      setBusy("");
    }
  }

  async function disconnect(provider) {
    setBusy(provider);
    setNotice("");
    try {
      await apiRequest(`/api/connections/${provider}`, { method: "DELETE" });
      setNotice("Disconnected. It switches off at the next restart.");
      await reload();
    } catch (cause) {
      setNotice(cause.message || "That could not be removed.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="page-stack">
      <Card className="connected-panel">
        <h2>Connections</h2>
        <p className="muted">
          Tokens are encrypted on the server and never shown again. To sign in to GitHub or Google Calendar, use
          <code> /connect github </code> or <code> /connect google </code> in chat.
        </p>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {loading && !data && <p className="muted">Loading…</p>}
        {data && !data.providers?.length && <EmptyState title="Nothing to connect" description="No providers are available." />}
        <ul className="connection-list">
          {(data?.providers || []).map((provider) => {
            const item = connected.get(provider.id);
            return (
              <li key={provider.id} className="connection-row">
                <div>
                  <strong>{provider.label}</strong>{" "}
                  {item ? <Badge tone="success">Connected {localDate(item.connectedAt)}</Badge> : <Badge>Not connected</Badge>}
                </div>
                {provider.tokenEntry && (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      save(provider.id);
                    }}
                  >
                    <label>
                      <span className="visually-hidden">{provider.label} token</span>
                      <input
                        type="password"
                        autoComplete="off"
                        spellCheck="false"
                        placeholder={item ? "Paste a new token to replace it" : "Paste your token"}
                        value={drafts[provider.id] || ""}
                        onChange={(event) => setDrafts((current) => ({ ...current, [provider.id]: event.target.value }))}
                      />
                    </label>{" "}
                    <Button type="submit" disabled={busy === provider.id || !(drafts[provider.id] || "").trim()}>
                      Save
                    </Button>
                  </form>
                )}
                {item && (
                  <Button variant="secondary" disabled={busy === provider.id} onClick={() => disconnect(provider.id)}>
                    Disconnect
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
