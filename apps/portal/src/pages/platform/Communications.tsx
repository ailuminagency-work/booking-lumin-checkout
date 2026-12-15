import { useId, useState } from "react";
import { PortalIcon } from "../../components/icons";
import { LxHeader, LxPill } from "./shared";
import "./platform.css";
import "./owner-pages.css";

/**
 * Owner 22 — Communications. Transactional message templates and delivery
 * attempts. Honest state: this workspace has no delivery log and no message
 * template source, so queue rows, the search/channel/status filters, retry and
 * template authoring writes are not offered. No message is ever sent from here.
 */

const TABS = [
  ["queue", "Delivery queue", "communications"],
  ["templates", "Templates", "message"],
] as const;
type Tab = (typeof TABS)[number][0];

const TEMPLATE_ROWS = [
  { name: "Booking confirmation", note: "Sent when a booking is confirmed." },
  { name: "Appointment reminder", note: "Scheduled ahead of the booking slot." },
  { name: "Cancellation notice", note: "Sent when a booking is cancelled." },
];

export function CommunicationsPage() {
  const [tab, setTab] = useState<Tab>("queue");
  const id = useId();
  return <div className="owp">
    <LxHeader title="Communications" subtitle="Review transactional messages, delivery attempts and templates." eyebrow="Management / Communications" />
    <p className="owp-scope" role="note">Local demo · message delivery is not connected. No messages are sent, queued or retried in this workspace.</p>

    <div className="owp-tabs" role="tablist" aria-label="Communications views">
      {TABS.map(([key, label, icon], i) => <button key={key} type="button" id={`${id}-${key}`} role="tab"
        aria-selected={tab === key} aria-controls={`${id}-${key}-panel`} tabIndex={tab === key ? 0 : -1}
        onClick={() => setTab(key)} onKeyDown={event => {
          const index = event.key === "ArrowRight" ? (i + 1) % TABS.length
            : event.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length
            : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : null;
          if (index === null) return;
          event.preventDefault();
          const next = TABS[index]![0];
          setTab(next);
          event.currentTarget.ownerDocument.getElementById(`${id}-${next}`)?.focus();
        }}>
        <PortalIcon name={icon} size={15} />{label}
      </button>)}
    </div>

    <div id={`${id}-queue-panel`} role="tabpanel" aria-labelledby={`${id}-queue`} className="owp-grid" hidden={tab !== "queue"}>
      <div>
        <section className="lx-panel" aria-labelledby="comms-queue-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="communications" size={19} /></span>
            <div>
              <h2 id="comms-queue-heading">Message queue</h2>
              <p>Delivery attempts with recipient, type, channel and state</p>
            </div>
            <LxPill tone="grey">Unavailable</LxPill>
          </header>
          <div className="owp-empty" role="status">
            <strong>No delivery log connected</strong>
            <p>Delivery attempts are not recorded in this workspace, so queue rows and the search, channel and status filters are not available.</p>
          </div>
        </section>
      </div>
      <div>
        <section className="lx-panel" aria-labelledby="comms-message-heading">
          <header className="owp-panel-head">
            <div>
              <h2 id="comms-message-heading">Selected message</h2>
              <p>Event, destination, attempt and outcome</p>
            </div>
          </header>
          <div className="owp-empty center" role="status">
            <PortalIcon name="message" size={28} />
            <strong>No delivery selected</strong>
            <p>A saved delivery record is required to review its event, destination, attempt count and outcome. Message retry is not offered without a connected delivery log.</p>
          </div>
        </section>
      </div>
    </div>

    <div id={`${id}-templates-panel`} role="tabpanel" aria-labelledby={`${id}-templates`} hidden={tab !== "templates"}>
      <section className="lx-panel" aria-labelledby="comms-templates-heading">
        <header className="owp-panel-head">
          <span className="owp-icon"><PortalIcon name="message" size={19} /></span>
          <div>
            <h2 id="comms-templates-heading">Message templates</h2>
            <p>Transactional message content per event</p>
          </div>
          <LxPill tone="amber">Not configured</LxPill>
        </header>
        <ul className="lx-list">
          {TEMPLATE_ROWS.map(template => (
            <li className="lx-row" key={template.name}>
              <span className="lx-row-main"><strong>{template.name}</strong><small>{template.note}</small></span>
              <LxPill tone="grey">Not configured</LxPill>
            </li>
          ))}
        </ul>
        <p className="owp-note">Template authoring, activation and test sends need the notification settings capability, which this workspace does not include. No message is sent automatically.</p>
      </section>
    </div>
  </div>;
}
