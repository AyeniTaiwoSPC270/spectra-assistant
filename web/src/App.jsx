import { useEffect, useState } from "react";
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { apiRequest, getSession, login, logout, UNAUTHORIZED_EVENT } from "./lib/api.js";
import { useAppStore, useAuthStore } from "./store/useAppStore.js";
import { Icon } from "./components/Icons.jsx";
import { Badge, Button } from "./components/ui/Primitives.jsx";
import {
  ApprovalsPage,
  BotPage,
  BrainPage,
  CompanionPage,
  DocsPage,
  LifePage,
  MoodPage,
} from "./pages/ConnectedPages.jsx";

const navigation = [
  { to: "/companion", label: "Companion", icon: "companion", section: "Workspace" },
  { to: "/life", label: "Life", icon: "life", section: "Workspace" },
  { to: "/brain", label: "Brain", icon: "brain", section: "Workspace" },
  { to: "/mood", label: "Mood", icon: "mood", section: "Workspace" },
  { to: "/approvals", label: "Approvals", icon: "approvals", section: "Manage" },
  { to: "/docs", label: "Docs", icon: "docs", section: "Manage" },
  { to: "/bot", label: "Bot settings", icon: "bot", section: "Manage" },
];

const titleByPath = Object.fromEntries(navigation.map(({ to, label }) => [to, label]));
const demoMode = import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "false";

function AuthGate({ children }) {
  const state = useAuthStore((store) => store.state);
  const error = useAuthStore((store) => store.error);
  const setSession = useAuthStore((store) => store.setSession);
  const setDemo = useAuthStore((store) => store.setDemo);
  const setUnauthenticated = useAuthStore((store) => store.setUnauthenticated);
  const setAuthError = useAuthStore((store) => store.setAuthError);
  const setChecking = useAuthStore((store) => store.setChecking);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const handleUnauthorized = () => setUnauthenticated();
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
  }, [setUnauthenticated]);

  useEffect(() => {
    let alive = true;
    if (demoMode) {
      setDemo();
      return () => {
        alive = false;
      };
    }
    getSession()
      .then((session) => alive && setSession(session.csrfToken))
      .catch((cause) => {
        if (!alive) return;
        if (cause.status === 401) setUnauthenticated();
        else setAuthError(cause.message || "Could not reach the Spectra API.");
      });
    return () => {
      alive = false;
    };
  }, [retry, setAuthError, setDemo, setSession, setUnauthenticated]);

  if (state === "checking")
    return (
      <div className="full-screen-state">
        <div className="loading-mark">
          <Icon name="sparkle" size={22} />
        </div>
        <p>Opening your private workspace…</p>
      </div>
    );
  if (state === "unauthenticated") return <LoginPage onLogin={setSession} />;
  if (state === "unavailable") {
    return (
      <div className="full-screen-state">
        <div className="login-panel">
          <div className="brand-mark">
            <Icon name="sparkle" size={21} />
          </div>
          <div className="eyebrow">SPECTRA · MELLOW</div>
          <h1>Workspace unavailable</h1>
          <p>{error}</p>
          <Button
            onClick={() => {
              setChecking();
              setRetry((value) => value + 1);
            }}
          >
            Retry connection
          </Button>
        </div>
      </div>
    );
  }
  return children;
}

function LoginPage({ onLogin }) {
  const [passphrase, setPassphrase] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [show, setShow] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const result = await login(passphrase);
      setPassphrase("");
      onLogin(result.csrfToken);
    } catch (cause) {
      setError(cause.message || "Sign-in failed. Check the passphrase and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-screen">
      <div className="login-backdrop" />
      <div className="login-panel">
        <div className="brand-mark">
          <Icon name="sparkle" size={21} />
        </div>
        <div className="eyebrow">MELLOW · PRIVATE WORKSPACE</div>
        <h1>Welcome back.</h1>
        <p>Sign in to continue to your Spectra workspace.</p>
        <form onSubmit={submit} className="login-form">
          <label htmlFor="passphrase">Passphrase</label>
          <div className="password-wrap">
            <input
              id="passphrase"
              autoComplete="current-password"
              type={show ? "text" : "password"}
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              required
              maxLength={1024}
            />
            <button type="button" className="reveal-button" onClick={() => setShow((value) => !value)}>
              {show ? "Hide" : "Show"}
            </button>
          </div>
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
          <Button type="submit" disabled={submitting || !passphrase} className="login-submit">
            {submitting ? "Checking…" : "Sign in"}
            <Icon name="arrow" size={16} />
          </Button>
        </form>
        <div className="login-security">
          <Icon name="shield" size={15} /> Protected by a private session and CSRF checks.
        </div>
      </div>
      <span className="login-footer">
        Spectra <i /> Local-first, owner-controlled
      </span>
    </div>
  );
}

function Brand() {
  return (
    <Link to="/companion" className="brand-lockup" aria-label="Spectra home">
      <span className="brand-mark">
        <Icon name="sparkle" size={21} />
      </span>
      <span>
        <strong>Spectra</strong>
        <small>by Mellow</small>
      </span>
    </Link>
  );
}

function SidebarNav({ onNavigate, pendingCount = 0 }) {
  const location = useLocation();
  return ["Workspace", "Manage"].map((section) => (
    <div className="nav-section" key={section}>
      <div className="nav-label">{section}</div>
      {navigation
        .filter((item) => item.section === section)
        .map((item) => {
          const active = location.pathname === item.to;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              className={`nav-link ${active ? "active" : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
              {item.to === "/approvals" && pendingCount > 0 && (
                <span className="nav-count">{pendingCount > 99 ? "99+" : pendingCount}</span>
              )}
            </Link>
          );
        })}
    </div>
  ));
}

function SidebarFooter({ onLogout }) {
  const demo = useAuthStore((store) => store.demo);
  return (
    <div className="sidebar-footer">
      <div className="sidebar-foot-top">
        <span className="avatar-mark">S</span>
        <div>
          <strong>Private space</strong>
          <small>{demo ? "Preview session" : "Owner session"}</small>
        </div>
        {!demo && (
          <button className="icon-button logout-button" onClick={onLogout} aria-label="Sign out" title="Sign out">
            <Icon name="more" size={18} />
          </button>
        )}
      </div>
      <div className="sidebar-note">
        <span className="live-dot" /> Local database <span className="note-separator">·</span> Access closed by default
      </div>
    </div>
  );
}

function Topbar() {
  const location = useLocation();
  const demo = useAuthStore((store) => store.demo);
  const toggleSidebar = useAppStore((store) => store.toggleSidebar);
  const title = titleByPath[location.pathname] || "Companion";
  const date = new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "Africa/Lagos",
  }).format(new Date());
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="icon-button menu-button" onClick={toggleSidebar} aria-label="Open navigation">
          <Icon name="menu" size={20} />
        </button>
        <div className="breadcrumbs">
          <span>Workspace</span>
          <Icon name="chevron" size={13} />
          <strong>{title}</strong>
        </div>
      </div>
      <div className="topbar-right">
        <div className="top-date">
          <Icon name="calendar" size={15} />
          <span>{date}</span>
        </div>
        <Badge tone={demo ? "violet" : "green"}>
          <span className="status-dot" />
          {demo ? "Preview" : "Private"}
        </Badge>
        <div className="top-avatar" title="Owner session">
          S
        </div>
      </div>
    </header>
  );
}

function BottomNav({ pendingCount = 0 }) {
  const location = useLocation();
  return (
    <nav className="bottom-nav" aria-label="Primary navigation">
      {navigation
        .filter((item) => ["/companion", "/life", "/brain", "/approvals", "/bot"].includes(item.to))
        .map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className={location.pathname === item.to ? "active" : ""}
            aria-label={item.label}
          >
            <Icon name={item.icon} size={19} />
            {item.to === "/approvals" && pendingCount > 0 && (
              <span className="bottom-nav-count">{pendingCount > 9 ? "9+" : pendingCount}</span>
            )}
            <span>
              {item.label === "Companion"
                ? "Home"
                : item.label === "Approvals"
                  ? "Review"
                  : item.label === "Bot settings"
                    ? "Bot"
                    : item.label}
            </span>
          </Link>
        ))}
    </nav>
  );
}

function usePendingApprovals(demo) {
  const authenticated = useAuthStore((store) => store.state === "authenticated");
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (demo || !authenticated) {
      setCount(0);
      return undefined;
    }
    let alive = true;
    const load = () => {
      apiRequest("/api/pending-actions")
        .then((result) => {
          if (!alive) return;
          const now = Date.now();
          setCount((result?.items || []).filter((item) => item.status === "pending" && item.expires_at > now).length);
        })
        .catch(() => {
          /* The badge is advisory; a failed poll must not disturb the shell. */
        });
    };
    load();
    const refresh = (event) => {
      const type = event.detail?.type;
      if (!type || type === "pending_action" || type === "ready") load();
    };
    window.addEventListener("spectra:update", refresh);
    return () => {
      alive = false;
      window.removeEventListener("spectra:update", refresh);
    };
  }, [authenticated, demo]);

  return count;
}

function AppShell() {
  const location = useLocation();
  const demo = useAuthStore((store) => store.demo);
  const pendingCount = usePendingApprovals(demo);

  useEffect(() => {
    if (demo || useAuthStore.getState().state !== "authenticated") return undefined;
    const stream = new EventSource("/api/events", { withCredentials: true });
    const eventTypes = [
      "ready",
      "auth",
      "message",
      "conversation",
      "memory",
      "goal",
      "win",
      "reminder",
      "schedule",
      "provider_routes",
      "chat_access",
      "pending_action",
      "mellow_settings",
      "mood",
      "document",
      "status",
    ];
    const handlers = eventTypes.map((type) => {
      const handler = (event) => {
        let detail = {};
        try {
          detail = JSON.parse(event.data || "{}");
        } catch {
          /* Ignore malformed event payloads. */
        }
        if (type === "auth" && detail.authenticated === false) {
          useAuthStore.getState().clearSession();
          return;
        }
        window.dispatchEvent(new CustomEvent("spectra:update", { detail: { ...detail, type } }));
      };
      stream.addEventListener(type, handler);
      return [type, handler];
    });
    return () => {
      for (const [type, handler] of handlers) stream.removeEventListener(type, handler);
      stream.close();
    };
  }, [demo]);
  const sidebarOpen = useAppStore((store) => store.sidebarOpen);
  const setSidebarOpen = useAppStore((store) => store.setSidebarOpen);
  const clearSession = useAuthStore((store) => store.clearSession);

  async function signOut() {
    if (!demo) {
      try {
        await logout();
      } catch {
        /* The local session is cleared even if the API is unavailable. */
      }
    }
    clearSession();
  }

  return (
    <div className="app-shell min-h-screen bg-night text-white">
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="sidebar-brand">
          <Brand />
          <button
            className="icon-button sidebar-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <Icon name="close" size={19} />
          </button>
        </div>
        <div className="sidebar-scroll">
          <SidebarNav onNavigate={() => setSidebarOpen(false)} pendingCount={pendingCount} />
        </div>
        <SidebarFooter onLogout={signOut} />
      </aside>
      {sidebarOpen && (
        <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />
      )}
      <div className="main-area">
        <Topbar />
        <main className="main-content">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 7 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18 }}
            >
              <Outlet context={{ demo }} />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <BottomNav pendingCount={pendingCount} />
    </div>
  );
}

function CompanionRoute() {
  const demo = useAuthStore((store) => store.demo);
  return <CompanionPage demo={demo} />;
}

function ApiFallback() {
  return <Navigate to="/companion" replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthGate>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<ApiFallback />} />
            <Route path="/companion" element={<CompanionRoute />} />
            <Route path="/life" element={<LifePage />} />
            <Route path="/brain" element={<BrainPage />} />
            <Route path="/mood" element={<MoodPage />} />
            <Route path="/approvals" element={<ApprovalsPage />} />
            <Route path="/docs" element={<DocsPage />} />
            <Route path="/bot" element={<BotPage />} />
            <Route path="/specstar" element={null} />
            <Route path="*" element={<ApiFallback />} />
          </Route>
        </Routes>
      </AuthGate>
    </BrowserRouter>
  );
}
