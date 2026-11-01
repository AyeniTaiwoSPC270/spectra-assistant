import { motion } from "framer-motion";
import { Badge, Button, Card, EmptyState } from "../components/ui/Primitives.jsx";
import { Icon } from "../components/Icons.jsx";

const fadeUp = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.35, ease: "easeOut" },
};

function PageHeader({ eyebrow, title, description, action }) {
  return (
    <div className="page-header">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}

function MetricCard({ icon, label, value = "—", footnote }) {
  return (
    <Card className="metric-card">
      <div className="metric-top">
        <span className="metric-icon">
          <Icon name={icon} size={18} />
        </span>
        <span className="metric-dash" />
      </div>
      <div className="metric-value">{value}</div>
      <div className="metric-label">{label}</div>
      {footnote && <div className="metric-footnote">{footnote}</div>}
    </Card>
  );
}

export function CompanionPage({ demo }) {
  return (
    <motion.div {...fadeUp} className="page-content">
      <PageHeader
        eyebrow="COMPANION · OVERVIEW"
        title="Your workspace, at a glance"
        description="A private place for conversations, reminders, and the things you want to keep moving."
        action={
          <Badge tone={demo ? "violet" : "green"}>
            <span className="status-dot" />
            {demo ? "Preview mode" : "API authenticated"}
          </Badge>
        }
      />
      <div className="metrics-grid">
        <MetricCard icon="life" label="Open goals" footnote="Waiting for live data" />
        <MetricCard icon="calendar" label="Upcoming reminders" footnote="Waiting for live data" />
        <MetricCard icon="brain" label="Saved memories" footnote="Private to this workspace" />
        <MetricCard icon="clock" label="Next check-in" footnote="Africa/Lagos time" />
      </div>
      <div className="overview-grid">
        <Card className="welcome-card">
          <div className="welcome-orbit orbit-one" />
          <div className="welcome-orbit orbit-two" />
          <div className="welcome-copy">
            <span className="welcome-mark">
              <Icon name="sparkle" size={19} />
            </span>
            <div className="eyebrow">SPECTRA · MELLOW</div>
            <h2>
              A thoughtful space
              <br />
              <span>for what comes next.</span>
            </h2>
            <p>
              Connect the authenticated API to bring your goals, schedule, and conversation into one calm workspace.
            </p>
            <div className="welcome-actions">
              <Button variant="soft" onClick={() => window.location.assign("/life")}>
                Explore your life view <Icon name="arrow" size={16} />
              </Button>
              <span className="privacy-note">
                <Icon name="shield" size={15} /> Local-first by design
              </span>
            </div>
          </div>
          <div className="welcome-art" aria-hidden="true">
            <div className="orb orb-back" />
            <div className="orb orb-front">
              <Icon name="sparkle" size={28} />
            </div>
            <div className="orb-dot dot-a" />
            <div className="orb-dot dot-b" />
            <div className="orb-dot dot-c" />
          </div>
        </Card>
        <Card className="rhythm-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">YOUR RHYTHM</div>
              <h3>Daily check-ins</h3>
            </div>
            <span className="quiet-icon">
              <Icon name="more" size={18} />
            </span>
          </div>
          <div className="rhythm-row">
            <div className="rhythm-symbol morning">
              <Icon name="sparkle" size={17} />
            </div>
            <div className="rhythm-details">
              <strong>Morning</strong>
              <span>Awaiting API data</span>
            </div>
            <Badge tone="neutral">—</Badge>
          </div>
          <div className="rhythm-row">
            <div className="rhythm-symbol evening">
              <Icon name="clock" size={17} />
            </div>
            <div className="rhythm-details">
              <strong>Evening</strong>
              <span>Awaiting API data</span>
            </div>
            <Badge tone="neutral">—</Badge>
          </div>
          <div className="rhythm-footer">
            <span className="live-dot" /> Check-in timing will appear when the API is connected.
          </div>
        </Card>
      </div>
      <div className="bottom-grid">
        <Card className="activity-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">RECENT ACTIVITY</div>
              <h3>Nothing to catch up on</h3>
            </div>
            <Button variant="ghost" onClick={() => window.location.assign("/life")}>
              View life <Icon name="arrow" size={15} />
            </Button>
          </div>
          <EmptyState
            icon={<Icon name="calendar" size={22} />}
            title="Your timeline is ready"
            description="Goals, reminders, and events will appear here once the API is connected."
          />
        </Card>
        <Card className="transport-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">CONNECTIONS</div>
              <h3>Transport status</h3>
            </div>
            <Badge tone="neutral">Private</Badge>
          </div>
          <div className="transport-row">
            <span className="transport-brand whatsapp-brand">W</span>
            <div>
              <strong>WhatsApp</strong>
              <small>Owner self-chat</small>
            </div>
            <Badge tone="neutral">Status unavailable</Badge>
          </div>
          <div className="transport-row">
            <span className="transport-brand telegram-brand">T</span>
            <div>
              <strong>Telegram</strong>
              <small>Optional fallback</small>
            </div>
            <Badge tone="neutral">Awaiting API data</Badge>
          </div>
          <div className="transport-footnote">
            <Icon name="shield" size={15} /> Spectra only responds in the owner lane.
          </div>
        </Card>
      </div>
    </motion.div>
  );
}

function EmptyPage({ eyebrow, title, description, icon, label }) {
  return (
    <motion.div {...fadeUp} className="page-content">
      <PageHeader
        eyebrow={eyebrow}
        title={title}
        description={description}
        action={
          label && (
            <Button variant="soft" disabled>
              <Icon name="plus" size={16} /> {label}
            </Button>
          )
        }
      />
      <Card className="page-empty-card">
        <EmptyState
          icon={<Icon name={icon} size={24} />}
          title="Waiting for workspace data"
          description="This view will populate when the authenticated API is configured."
        />
      </Card>
    </motion.div>
  );
}

export function LifePage() {
  return (
    <motion.div {...fadeUp} className="page-content">
      <PageHeader
        eyebrow="LIFE · PLANNING"
        title="Make room for what matters"
        description="Goals, small wins, reminders, and the schedule ahead."
        action={
          <Button variant="soft" disabled>
            <Icon name="plus" size={16} /> New item
          </Button>
        }
      />
      <div className="life-grid">
        <Card className="life-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">FOCUS</div>
              <h3>Open goals</h3>
            </div>
            <span className="count-pill">—</span>
          </div>
          <EmptyState
            icon={<Icon name="life" size={22} />}
            title="No goals loaded"
            description="Connect the API to manage goals and milestones."
          />
        </Card>
        <Card className="life-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">UP NEXT</div>
              <h3>Reminders</h3>
            </div>
            <span className="count-pill">—</span>
          </div>
          <EmptyState
            icon={<Icon name="clock" size={22} />}
            title="No reminders loaded"
            description="Upcoming reminders will appear in your local time."
          />
        </Card>
        <Card className="life-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">ON THE CALENDAR</div>
              <h3>Schedule</h3>
            </div>
            <span className="count-pill">—</span>
          </div>
          <EmptyState
            icon={<Icon name="calendar" size={22} />}
            title="No events loaded"
            description="Your schedule stays private in the local database."
          />
        </Card>
        <Card className="life-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">MOMENTUM</div>
              <h3>Recent wins</h3>
            </div>
            <span className="count-pill">—</span>
          </div>
          <EmptyState
            icon={<Icon name="approvals" size={22} />}
            title="No wins loaded"
            description="Small progress belongs here too."
          />
        </Card>
      </div>
    </motion.div>
  );
}

export function BrainPage() {
  return (
    <motion.div {...fadeUp} className="page-content">
      <PageHeader
        eyebrow="BRAIN · PRIVATE CONTEXT"
        title="A memory you can manage"
        description="Review what is remembered and choose which model routes are configured."
      />
      <div className="brain-grid">
        <Card className="brain-main">
          <div className="section-heading">
            <div>
              <div className="eyebrow">MEMORY</div>
              <h3>Saved memories</h3>
            </div>
            <Button variant="soft" disabled>
              <Icon name="plus" size={16} /> Add memory
            </Button>
          </div>
          <EmptyState
            icon={<Icon name="brain" size={24} />}
            title="No memories loaded"
            description="Memory controls appear after the API connects."
          />
        </Card>
        <Card className="route-card">
          <div className="eyebrow">MODEL ROUTING</div>
          <h3>Provider routes</h3>
          <p>Keys stay on the server. This view will show configuration status, never credential values.</p>
          {["Chat", "Check-ins", "Summaries", "Documents"].map((name) => (
            <div className="route-row" key={name}>
              <span>{name}</span>
              <Badge tone="neutral">Awaiting API data</Badge>
            </div>
          ))}
        </Card>
        <Card className="privacy-card">
          <div className="privacy-emblem">
            <Icon name="shield" size={22} />
          </div>
          <div>
            <div className="eyebrow">PRIVACY BY DEFAULT</div>
            <h3>Access starts closed</h3>
            <p>Other chats are not included in Spectra context unless they are explicitly enabled.</p>
          </div>
        </Card>
      </div>
    </motion.div>
  );
}

export function MoodPage() {
  return (
    <motion.div {...fadeUp} className="page-content">
      <PageHeader
        eyebrow="MOOD · REFLECTION"
        title="Notice the patterns"
        description="A gentle view of emotion check-ins over time. No interpretation is shown without recorded data."
      />
      <Card className="mood-card">
        <div className="mood-chart-head">
          <div>
            <div className="eyebrow">RECENT HISTORY</div>
            <h3>Emotion log</h3>
          </div>
          <Badge tone="neutral">No entries</Badge>
        </div>
        <div className="mood-chart" aria-hidden="true">
          <div className="chart-grid">
            <span />
            <span />
            <span />
            <span />
          </div>
          <div className="chart-placeholder">
            <div className="chart-wave wave-one" />
            <div className="chart-wave wave-two" />
            <div className="chart-empty">Your history will appear here</div>
          </div>
        </div>
        <div className="mood-legend">
          <span>
            <i className="legend-dot violet-dot" /> Recorded entries
          </span>
          <span>
            <i className="legend-dot cyan-dot" /> Private to this account
          </span>
        </div>
      </Card>
    </motion.div>
  );
}

export function ApprovalsPage() {
  return (
    <EmptyPage
      eyebrow="APPROVALS · OUTBOUND SAFETY"
      title="Nothing leaves without your say"
      description="Review message drafts and approval history before anything is sent to another person."
      icon="approvals"
    />
  );
}

export function DocsPage() {
  return (
    <EmptyPage
      eyebrow="DOCS · VERSIONS"
      title="Documents, with a clear history"
      description="Drafts and revisions will be stored as Markdown first, with downloadable versions."
      icon="docs"
      label="New document"
    />
  );
}

export function BotPage() {
  return (
    <motion.div {...fadeUp} className="page-content">
      <PageHeader
        eyebrow="BOT · MELLOW SETTINGS"
        title="Keep the controls close"
        description="Connection health and existing Mellow settings belong in one place."
      />
      <div className="bot-grid">
        <Card>
          <div className="section-heading">
            <div>
              <div className="eyebrow">TRANSPORTS</div>
              <h3>Connection status</h3>
            </div>
            <Badge tone="violet">Local session</Badge>
          </div>
          <div className="connection-list">
            <div className="connection-item">
              <span className="transport-brand whatsapp-brand">W</span>
              <div>
                <strong>WhatsApp</strong>
                <small>Owner self-chat transport</small>
              </div>
              <Badge tone="neutral">Status unavailable</Badge>
            </div>
            <div className="connection-item">
              <span className="transport-brand telegram-brand">T</span>
              <div>
                <strong>Telegram</strong>
                <small>Owner-only fallback</small>
              </div>
              <Badge tone="neutral">Awaiting API data</Badge>
            </div>
          </div>
        </Card>
        <Card>
          <div className="eyebrow">SAFE DEFAULTS</div>
          <h3>Existing Mellow features</h3>
          <p className="muted-copy">
            Risky automatic features remain unchanged until their controls are wired through the API.
          </p>
          <div className="setting-line">
            <span>Remote updates</span>
            <Badge tone="green">Disabled</Badge>
          </div>
          <div className="setting-line">
            <span>Remote plugins</span>
            <Badge tone="green">Disabled</Badge>
          </div>
          <div className="setting-line">
            <span>Feature toggles</span>
            <Badge tone="neutral">Not available</Badge>
          </div>
        </Card>
      </div>
    </motion.div>
  );
}
