import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getSession } from "../lib/api.js";
import { demoMode } from "../lib/demoMode.js";
import { useAuthStore } from "../store/useAppStore.js";
import { SpectrumMark } from "../components/SpectrumMark.jsx";
import { Icon } from "../components/Icons.jsx";
import { ThemeToggle } from "../components/ThemeToggle.jsx";
import "./LandingPage.css";

function Wordmark() {
  return (
    <Link to="/" className="lp-wordmark" aria-label="Spectra home">
      <span className="brand-mark">
        <SpectrumMark size={16} />
      </span>
      <span>
        <strong>Spectra</strong>
        <small>by Mellow</small>
      </span>
    </Link>
  );
}

function MiniBar({ title, meta }) {
  return (
    <div className="lp-mini-bar">
      <span className="lp-mini-title">{title}</span>
      <span className="lp-mono">{meta}</span>
    </div>
  );
}

function PreviewMemory() {
  return (
    <div className="lp-mini" aria-hidden="true">
      <MiniBar title="Memory" meta="3 kept" />
      <div className="lp-mini-list">
        <div>
          <p>Deadlines make more sense when they start on Tuesday.</p>
          <em>preferences</em>
        </div>
        <div>
          <p>Ada is the person to call about the flat.</p>
          <em>people</em>
        </div>
        <div>
          <p>Long walks clear the afternoon fog.</p>
          <em>patterns</em>
        </div>
      </div>
    </div>
  );
}

function PreviewPlans() {
  return (
    <div className="lp-mini" aria-hidden="true">
      <MiniBar title="Life" meta="this week" />
      <div className="lp-mini-list">
        <div className="lp-mini-row">
          <p>Finish the application</p>
          <em>open</em>
        </div>
        <div className="lp-mini-row">
          <p>Dentist</p>
          <em>Thu 16:30</em>
        </div>
        <div className="lp-mini-row">
          <p>Call the landlord</p>
          <em>reminder</em>
        </div>
      </div>
    </div>
  );
}

function PreviewMood() {
  const bars = [38, 52, 44, 66, 58, 72, 63, 80, 56, 70, 82, 61];
  return (
    <div className="lp-mini" aria-hidden="true">
      <MiniBar title="Mood" meta="14 days" />
      <div className="lp-mood">
        {bars.map((height, index) => (
          <span key={index} style={{ height: `${height}%` }} className={index === bars.length - 2 ? "is-now" : ""} />
        ))}
      </div>
      <div className="lp-mini-foot">
        <span>from conversation</span>
        <span className="lp-mono">12 entries</span>
      </div>
    </div>
  );
}

function PreviewDocs() {
  return (
    <div className="lp-mini" aria-hidden="true">
      <MiniBar title="Documents" meta="v3" />
      <div className="lp-mini-list">
        <div className="lp-mini-row">
          <p>Version 3</p>
          <em>Markdown · DOCX · PDF</em>
        </div>
        <div className="lp-mini-row">
          <p>Version 2</p>
          <em>tightened the opening</em>
        </div>
        <div className="lp-mini-row">
          <p>Version 1</p>
          <em>from your brief</em>
        </div>
      </div>
    </div>
  );
}

function PreviewOutbound() {
  return (
    <div className="lp-mini" aria-hidden="true">
      <MiniBar title="Approvals" meta="1 pending" />
      <div className="lp-draft">
        <p>“Thursday still works. I’ll bring the keys and the folder you asked about.”</p>
        <div className="lp-draft-meta">
          <span>To Ada</span>
          <span>expires in 22h</span>
        </div>
        <div className="lp-draft-actions">
          <span className="is-primary">Approve &amp; send</span>
          <span>Edit</span>
          <span>Reject</span>
        </div>
      </div>
    </div>
  );
}

function PreviewChat() {
  return (
    <div className="lp-mini" aria-hidden="true">
      <MiniBar title="Companion" meta="private" />
      <div className="lp-mini-body">
        <div className="lp-msg">
          <span className="lp-msg-name">Spectra</span>
          <p>You have one thing waiting on you tonight. Everything else is quiet.</p>
        </div>
        <div className="lp-msg lp-msg-you">
          <span className="lp-msg-name">You</span>
          <p>Move the dentist reminder to Thursday.</p>
        </div>
        <div className="lp-msg">
          <span className="lp-msg-name">Spectra</span>
          <p>Moved to Thursday, 4:30pm. I’ll leave it alone until then.</p>
        </div>
        <div className="lp-approval">
          <span className="lp-wait-dot" />
          <span>Draft to Ada</span>
          <em>Awaiting your word</em>
        </div>
      </div>
    </div>
  );
}

const CAPABILITIES = [
  {
    index: "01",
    title: "Conversation",
    copy: "Talk in the browser, or through WhatsApp and Telegram when those transports are connected. One thread, kept in one room.",
    preview: <PreviewChat />,
  },
  {
    index: "02",
    title: "Memory",
    copy: "The facts and preferences you choose to keep. Every memory is visible, editable, and removable.",
    preview: <PreviewMemory />,
  },
  {
    index: "03",
    title: "Plans",
    copy: "Goals, reminders, the week ahead, and the small wins that keep it moving. One ledger, not five apps.",
    preview: <PreviewPlans />,
  },
  {
    index: "04",
    title: "Mood",
    copy: "Reflection drawn from real check-ins and conversation replies, so patterns have somewhere to show up.",
    preview: <PreviewMood />,
  },
  {
    index: "05",
    title: "Documents",
    copy: "Draft from a brief, revise it, and export versioned Markdown, DOCX, or PDF without losing the history.",
    preview: <PreviewDocs />,
  },
  {
    index: "06",
    title: "Outbound",
    copy: "Messages to other people are drafts. She writes, shows you the recipient and the words, and waits.",
    preview: <PreviewOutbound />,
  },
];

const DAY = [
  {
    time: "07:10",
    title: "A check-in, not a feed",
    copy: "She starts with the day you actually have. One question, the reminder you set, nothing performing for an audience.",
    artifact: "Two things today: the application, and the call at four.",
  },
  {
    time: "11:40",
    title: "A reminder, before it is late",
    copy: "Reminders live beside your plans instead of in a separate app you forget to open.",
    artifact: "Call the landlord · today · 16:00",
  },
  {
    time: "15:20",
    title: "A draft waits for your word",
    copy: "She can prepare the reply, but the send belongs to you. The card shows the person, the words, and the expiry.",
    artifact: "Draft to Ada · pending",
  },
  {
    time: "22:05",
    title: "The day, kept",
    copy: "A mood note from the conversation, the win you recorded, and the plan for tomorrow. The room closes quietly.",
    artifact: "Steadier than yesterday. The application is out.",
  },
];

const FAQ = [
  {
    q: "What is Spectra?",
    a: "A private companion workspace for one owner. It keeps conversations, plans, memories, moods, and documents together, and can reach you through messaging transports when they are connected.",
  },
  {
    q: "Where does my data live?",
    a: "On the machine that runs the workspace, in its local database. The web client is a window into that instance, not a hosted account.",
  },
  {
    q: "Can she message other people on her own?",
    a: "No. Outbound messages are created as drafts and require your approval. A recipient must also be explicitly allowed, and the transport must be connected.",
  },
  {
    q: "Which channels does she use?",
    a: "The web app here, plus optional WhatsApp and Telegram transports. Chat access starts closed; you grant reading and sending per chat.",
  },
  {
    q: "Is there a signup or a subscription?",
    a: "No. This is a self-hosted, single-owner workspace gated by a passphrase. There is no public account system, pricing page, or waitlist.",
  },
  {
    q: "What do I need to run it?",
    a: "A Node runtime for the Spectra API, this web client, and whichever provider keys and messaging connections you choose. The interface stays useful without the avatar model.",
  },
];

function AppFrame() {
  return (
    <div className="lp-frame" aria-label="The Spectra workspace: conversation, today's plans, and one pending approval">
      <div className="lp-frame-bar">
        <span className="lp-frame-brand">
          <SpectrumMark size={11} /> Spectra
        </span>
        <span className="lp-mono">workspace / companion</span>
        <span className="lp-frame-status">
          <i /> Private
        </span>
      </div>
      <div className="lp-frame-body">
        <div className="lp-frame-side">
          <span className="lp-frame-nav is-active">
            <Icon name="companion" size={13} /> Companion
          </span>
          <span className="lp-frame-nav">
            <Icon name="life" size={13} /> Life
          </span>
          <span className="lp-frame-nav">
            <Icon name="brain" size={13} /> Brain
          </span>
          <span className="lp-frame-nav">
            <Icon name="mood" size={13} /> Mood
          </span>
          <span className="lp-frame-nav">
            <Icon name="approvals" size={13} /> Approvals
          </span>
          <span className="lp-frame-nav">
            <Icon name="docs" size={13} /> Docs
          </span>
        </div>
        <div className="lp-frame-main">
          <div className="lp-frame-head">
            <div>
              <span className="lp-mono">Companion</span>
              <h3>Good evening.</h3>
            </div>
            <span className="lp-mono">Wed, Nov 18</span>
          </div>
          <div className="lp-frame-grid">
            <div className="lp-frame-chat">
              <div className="lp-msg">
                <span className="lp-msg-name">Spectra</span>
                <p>You have one thing waiting on you tonight. Everything else is quiet.</p>
              </div>
              <div className="lp-msg lp-msg-you">
                <span className="lp-msg-name">You</span>
                <p>Move the dentist reminder to Thursday.</p>
              </div>
              <div className="lp-msg">
                <span className="lp-msg-name">Spectra</span>
                <p>Moved to Thursday, 4:30pm. I’ll leave it alone until then.</p>
              </div>
              <div className="lp-frame-compose">
                <span>Write a message</span>
                <span className="lp-frame-send">Send</span>
              </div>
            </div>
            <div className="lp-frame-rail">
              <div className="lp-frame-metric">
                <strong>3</strong>
                <span>open goals</span>
              </div>
              <div className="lp-frame-metric">
                <strong>2</strong>
                <span>reminders today</span>
              </div>
              <div className="lp-frame-note">
                <span className="lp-mono">Next</span>
                <p>Call the landlord at four.</p>
              </div>
              <div className="lp-frame-pending">
                <span className="lp-wait-dot" />
                <div>
                  <strong>Draft to Ada</strong>
                  <small>Awaiting your word</small>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const authenticated = useAuthStore((store) => store.state === "authenticated");
  const setSession = useAuthStore((store) => store.setSession);
  const [sessionChecked, setSessionChecked] = useState(demoMode);

  useEffect(() => {
    if (demoMode) return undefined;
    let alive = true;
    getSession()
      .then((session) => {
        if (!alive) return;
        setSession(session.csrfToken);
        setSessionChecked(true);
      })
      .catch(() => {
        if (alive) setSessionChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [setSession]);

  const ctaLabel = authenticated && sessionChecked ? "Return to workspace" : "Open workspace";

  return (
    <div className="lp">
      <a className="lp-skip" href="#lp-main">
        Skip to content
      </a>

      <header className="lp-nav">
        <Wordmark />
        <nav className="lp-nav-links" aria-label="Sections">
          <a href="#capabilities">Product</a>
          <a href="#day">A day</a>
          <a href="#privacy">Privacy</a>
          <a href="#faq">Questions</a>
        </nav>
        <div className="lp-nav-actions">
          <ThemeToggle />
          <Link className="lp-button lp-button-sm" to="/companion">
            {ctaLabel}
            <Icon name="arrow" size={14} />
          </Link>
        </div>
      </header>

      <main id="lp-main">
        <section className="lp-hero">
          <div className="lp-hero-copy">
            <p className="lp-kicker">
              <span className="lp-wait-dot" />
              Private companion · one owner
            </p>
            <h1>A private workspace for the life you’re building.</h1>
            <p className="lp-lede">
              Spectra keeps your conversations, plans, memories, and moods in one place. She remembers what you choose
              to keep, and asks before she sends a word to anyone else.
            </p>
            <div className="lp-actions">
              <Link className="lp-button" to="/companion">
                {ctaLabel}
                <Icon name="arrow" size={15} />
              </Link>
              <a className="lp-button-ghost" href="#capabilities">
                See the product
                <Icon name="down" size={15} />
              </a>
            </div>
            <ul className="lp-facts">
              <li>Self-hosted</li>
              <li>One owner</li>
              <li>Approval before send</li>
            </ul>
          </div>
          <div className="lp-hero-frame">
            <AppFrame />
          </div>
        </section>

        <section className="lp-section" id="capabilities">
          <div className="lp-section-head">
            <div>
              <p className="lp-kicker">01 · Product</p>
              <h2>Six parts, one room.</h2>
            </div>
            <p className="lp-section-lede">
              Everything below is a real part of the workspace, not a promise about a future release.
            </p>
          </div>
          <div className="lp-cap-grid">
            {CAPABILITIES.map((item) => (
              <article className="lp-cap" key={item.title}>
                <div className="lp-cap-copy">
                  <span className="lp-cap-index">{item.index}</span>
                  <h3>{item.title}</h3>
                  <p>{item.copy}</p>
                </div>
                <div className="lp-cap-preview">{item.preview}</div>
              </article>
            ))}
          </div>
        </section>

        <section className="lp-section" id="day">
          <div className="lp-section-head">
            <div>
              <p className="lp-kicker">02 · A day</p>
              <h2>Not another inbox. A rhythm.</h2>
            </div>
            <p className="lp-section-lede">
              She works in the background of a normal day: a question, a reminder, a draft, and somewhere to put the
              evening.
            </p>
          </div>
          <div className="lp-day">
            {DAY.map((item) => (
              <div className="lp-day-row" key={item.time}>
                <span className="lp-mono lp-day-time">{item.time}</span>
                <div className="lp-day-copy">
                  <h3>{item.title}</h3>
                  <p>{item.copy}</p>
                </div>
                <div className="lp-day-artifact">{item.artifact}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="lp-privacy" id="privacy">
          <div className="lp-privacy-copy">
            <p className="lp-kicker">03 · The approval spine</p>
            <h2>She doesn’t speak for you.</h2>
            <p className="lp-lede">
              Every message to another person is a draft first. Spectra writes it, shows you the recipient and the
              exact words, and waits. If you do not answer, it expires.
            </p>
            <div className="lp-privacy-facts">
              <div>
                <span className="lp-mono">Closed by default</span>
                <p>Other chats stay unread until you grant access, one conversation at a time.</p>
              </div>
              <div>
                <span className="lp-mono">Yours on disk</span>
                <p>The instance and its database run on the machine you control, not in an account.</p>
              </div>
              <div>
                <span className="lp-mono">No keys in the browser</span>
                <p>Provider credentials stay server-side. This client never receives them.</p>
              </div>
            </div>
          </div>
          <div className="lp-seal">
            <div className="lp-seal-top">
              <span className="lp-mono">Pending action · web approval</span>
              <span className="lp-seal-badge">Awaiting your word</span>
            </div>
            <div className="lp-seal-body">
              <span className="lp-mono">send_message</span>
              <p>“Thursday still works. I’ll bring the keys and the folder you asked about.”</p>
              <div className="lp-seal-meta">
                <span>To Ada · allowed recipient</span>
                <span>expires in 22h</span>
              </div>
            </div>
            <div className="lp-seal-actions">
              <span className="is-primary">Approve &amp; send</span>
              <span>Edit</span>
              <span>Reject</span>
            </div>
            <div className="lp-seal-foot">
              <Icon name="shield" size={14} />
              Approval is recorded in the audit trail
            </div>
          </div>
        </section>

        <section className="lp-section" id="faq">
          <div className="lp-section-head">
            <div>
              <p className="lp-kicker">04 · Questions</p>
              <h2>The honest version.</h2>
            </div>
            <p className="lp-section-lede">What this is, where it lives, and what it will not do without you.</p>
          </div>
          <div className="lp-faq-list">
            {FAQ.map((item, index) => (
              <details key={item.q}>
                <summary>
                  <span className="lp-faq-index">{String(index + 1).padStart(2, "0")}</span>
                  {item.q}
                  <Icon name="plus" size={16} />
                </summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="lp-cta">
          <SpectrumMark size={20} />
          <h2>The room is ready when you are.</h2>
          <p>One passphrase, one owner, and a quiet place for everything you meant to keep.</p>
          <Link className="lp-button" to="/companion">
            {ctaLabel}
            <Icon name="arrow" size={15} />
          </Link>
        </section>
      </main>

      <footer className="lp-footer">
        <Wordmark />
        <div className="lp-footer-links">
          <a href="#capabilities">Product</a>
          <a href="#privacy">Privacy</a>
          <a href="#faq">Questions</a>
          <Link to="/companion">Open workspace</Link>
        </div>
        <span className="lp-mono">© 2026 Spectra · by Mellow</span>
      </footer>
    </div>
  );
}
