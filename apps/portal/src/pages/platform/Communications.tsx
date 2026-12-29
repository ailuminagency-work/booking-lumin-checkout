import { Link, useLocation } from "react-router-dom";
import { useEffect, useId, useRef, useState } from "react";
import type { IntegrationConnection } from "@lumin/contracts";
import { PortalIcon } from "../../components/icons";
import { usePortal } from "../../components/PortalProvider";
import { getService, getTenant, listBookings, listIntegrations, listRecentEvents } from "../../data/api";
import { instantLabel, wallMinute } from "../../connected/calendar-time";
import { LxHeader, LxPill, LxTable } from "./shared";
import "./platform.css";
import "./owner-pages.css";
import "./communications.css";

/**
 * Owner 22 — Communications. Configure and review transactional messages and
 * delivery attempts.
 *
 * Honest state: this workspace has no delivery log, so the queue, its channel
 * and status filters, the message inspector, retry and every template write are
 * not offered and no message is sent, queued or retried from here. What IS
 * recorded in this workspace is read-only and shown as such: the booking domain
 * events that a message would be triggered by (clearly labelled as events, not
 * deliveries) and the notification provider records with their connection
 * status (a provider record never sends anything by itself).
 */

const TABS = [
  ["queue", "Delivery queue", "communications"],
  ["templates", "Templates", "message"],
] as const;
type Tab = (typeof TABS)[number][0];

const TEMPLATE_ROWS = [
  { name: "Booking confirmation", note: "After confirmation", path: "/bookings?state=confirmed", action: "View confirmed bookings" },
  { name: "Appointment reminder", note: "Before an appointment", path: "/bookings?period=upcoming", action: "View upcoming bookings" },
  { name: "Cancellation notice", note: "After cancellation", path: "/bookings?state=cancelled", action: "View cancelled bookings" },
];

/** Every required delivery state, reported honestly as not recorded here. */
const DELIVERY_STATES = [
  { name: "Queued", meaning: "Accepted for delivery. Queue acceptance is not delivery." },
  { name: "Delivered", meaning: "The provider reported a successful hand-off to the recipient." },
  { name: "Retryable", meaning: "A failed attempt that may be retried without changing the message identity." },
  { name: "Failed", meaning: "A recorded attempt that will not be retried automatically." },
  { name: "Dead-letter", meaning: "An attempt set aside after the retry policy is exhausted." },
  { name: "Uncertain", meaning: "The outcome could not be verified. It is never retried automatically." },
] as const;

const PROVIDER_LABELS: Record<string, string> = {
  mock: "Built-in mock provider",
  email_smtp: "Email (SMTP)",
  sms_gateway: "SMS gateway",
};

const CONNECTION_LABELS: Record<IntegrationConnection["status"], [string, string]> = {
  not_connected: ["Not connected", "grey"],
  connected: ["Connected", "green"],
  error: ["Connection error", "red"],
  revoked: ["Revoked", "amber"],
};

/** The page lists and searches at most this many events: the newest ones. */
const EVENT_LIMIT = 100;

function eventLabel(name: string) {
  const text = name.replace(/[._]/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : name;
}

function eventReference(event: { data: Record<string, unknown> }) {
  const reference = event.data["reference"];
  return typeof reference === "string" && reference.trim() ? reference : "";
}

export function CommunicationsPage() {
  const { ctx, store } = usePortal();
  const timezone = getTenant(ctx, store).timezone;
  // One more than the page lists tells whether older events exist beyond the ones shown.
  const recent = listRecentEvents(ctx, EVENT_LIMIT + 1, store);
  const capped = recent.length > EVENT_LIMIT;
  const events = capped ? recent.slice(0, EVENT_LIMIT) : recent;
  const eventTypes = [...new Set(events.map(event => event.name))].sort();
  const channelProviders = listIntegrations(ctx, store).filter(connection => connection.kind === "notification");
  const [tab, setTab] = useState<Tab>("queue");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState("");
  const bookings = new Map(listBookings(ctx, {}, store).map(booking => [booking.id, booking]));
  function related(event: (typeof events)[number]) {
    const bookingId = event.data["bookingId"];
    const booking = typeof bookingId === "string" ? bookings.get(bookingId) : undefined;
    return booking && booking.reference === eventReference(event) ? booking : undefined;
  }
  const [eventType, setEventType] = useState("");
  const id = useId();
  const searchField = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const eventPanel = useRef<HTMLElement>(null);
  const {hash, key} = useLocation();
  useEffect(() => {
    if (hash === "#comms-events-heading") {
      setTab("queue");
      document.getElementById("comms-events-heading")?.focus();
    }
  }, [hash, key]);
  const search = query.trim().toLowerCase();
  const visible = events.filter(event => {
    const reference = eventReference(event);
    return (!eventType || event.name === eventType)
      && (!search || [event.name, eventLabel(event.name), reference].some(value => value.toLowerCase().includes(search)));
  });
  const selected = visible.find(event => event.id === selection);
  const booking = selected && related(selected);
  useEffect(() => {
    if (selected) eventPanel.current?.focus();
  }, [selected?.id]);
  const filtered = !!(search || eventType);
  return <div className="owp comms">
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
          <p><button className="owp-open" type="button" onClick={() => setTab("templates")}>Review templates and providers</button></p>
          <p className="owp-note">Queue acceptance would not be delivery: a queued message is only accepted for sending, and the reported state must come from the provider.</p>
        </section>
        <section className="lx-panel comms-events" aria-labelledby="comms-events-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="zap" size={19} /></span>
            <div>
              <h2 id="comms-events-heading" tabIndex={-1}>Recorded domain events</h2>
              <p>Events saved in this workspace, not delivery attempts</p>
            </div>
            <LxPill tone="blue">{capped ? `Newest ${EVENT_LIMIT}` : `${events.length} recorded`}</LxPill>
          </header>
          {capped ? <p className="owp-note">More than {EVENT_LIMIT} events are recorded in this workspace. Only the newest {EVENT_LIMIT} are listed and searched here.</p> : null}
          <fieldset className="owp-filters">
            <legend>Filter recorded events</legend>
            <label>Search events
              <input ref={searchField} type="search" placeholder="Event or booking reference" value={query} onChange={event => {setSelection(""); setQuery(event.target.value);}} />
            </label>
            <label>Event type
              <select value={eventType} onChange={event => {setSelection(""); setEventType(event.target.value);}}>
                <option value="">All event types</option>
                {eventTypes.map(name => <option key={name} value={name}>{eventLabel(name)}</option>)}
              </select>
            </label>
          </fieldset>
          <div className="owp-results">
            <p role="status">
              {!events.length ? "No domain events are recorded for this workspace."
                : !visible.length ? (capped ? `None of the newest ${EVENT_LIMIT} recorded events match these filters.` : "No recorded events match these filters.")
                : capped ? `${visible.length} of the newest ${EVENT_LIMIT} recorded events`
                : `${visible.length} of ${events.length} recorded events`}
            </p>
            {/* The button leaves with the filters it clears, so the keyboard goes to the search field, not the page body. */}
            {filtered ? <button type="button" onClick={() => { setSelection(""); setQuery(""); setEventType(""); searchField.current?.focus(); }}>Clear filters</button> : null}
          </div>
          {visible.length ? <LxTable columns={["Event", "Booking", "Recorded"]}>
            {visible.map(event => {
              const reference = eventReference(event);
              const match = related(event);
              return <tr key={event.id}>
                <th scope="row"><span className="lx-cell-main">
                  <button className="link-button" type="button" aria-pressed={selected?.id === event.id}
                    onClick={e => {trigger.current = e.currentTarget; setSelection(selected?.id === event.id ? "" : event.id);}}>{eventLabel(event.name)}</button>
                  <small><code>{event.name}</code></small></span></th>
                <td>{match ? <Link to={"/bookings/" + encodeURIComponent(match.id)}>{match.reference}</Link> : reference || "Not linked"}</td>
                <td>{instantLabel(event.at, timezone)}</td>
              </tr>;
            })}
          </LxTable> : null}
          <p className="owp-note">These are events recorded in this workspace, with times in {timezone}. No message was queued, sent or retried from them, no recipient is listed, and no provider status is reported.</p>
        </section>
      </div>
      <div>
        {selected ? <section className="lx-panel" ref={eventPanel} tabIndex={-1} aria-label="Selected event">
          <h2>Selected event</h2>
          <p role="status">{eventLabel(selected.name)} · {instantLabel(selected.at, timezone)}</p>
          {booking ? <>
            <p>{getService(ctx, booking.selection.serviceId, store)?.name ?? "Service unavailable"} · {instantLabel(booking.slotStart, timezone)}</p>
            <p><Link to={"/bookings/" + encodeURIComponent(booking.id)}>Open booking {booking.reference}</Link>
              {" · "}<Link to={"/calendar?date=" + wallMinute(booking.slotStart, timezone).slice(0, 10)}>View booking day</Link></p>
          </> : <p>No matching booking in this workspace.</p>}
          <p className="owp-note">This event does not establish delivery.</p>
          <button type="button" className="owp-open" onClick={() => {setSelection(""); (trigger.current ?? searchField.current)?.focus();}}>Close event</button>
        </section> : <section className="lx-panel" aria-labelledby="comms-message-heading">
          <header className="owp-panel-head">
            <div>
              <h2 id="comms-message-heading">Selected message</h2>
              <p>Event, destination, attempt and outcome</p>
            </div>
          </header>
          <div className="owp-empty center" role="status">
            <PortalIcon name="message" size={28} />
            <strong>No delivery selected</strong>
            <p>Choose a recorded event to see its booking details. Message delivery requires a connected delivery log.</p>
          </div>
        </section>}
        <section className="lx-panel" aria-labelledby="comms-states-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="shield" size={19} /></span>
            <div>
              <h2 id="comms-states-heading">Delivery states</h2>
              <p>How a connected provider reports each state</p>
            </div>
            <LxPill tone="grey">Not reported</LxPill>
          </header>
          <ul className="comms-legend">
            {DELIVERY_STATES.map(state => <li key={state.name}>
              <span><strong>{state.name}</strong><small>{state.meaning}</small></span>
              <LxPill tone="grey">Not reported</LxPill>
            </li>)}
          </ul>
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
              <span className="lx-row-main"><strong>{template.name}</strong><small>{template.note}</small>
                <Link to={template.path}>{template.action}</Link></span>
              <LxPill tone="grey">Not configured</LxPill>
            </li>
          ))}
        </ul>
        <p className="owp-note">Template authoring, activation and test sends need the notification settings capability, which this workspace does not include. No message is sent automatically.</p>
      </section>
      <section className="lx-panel" aria-labelledby="comms-channels-heading">
        <header className="owp-panel-head">
          <span className="owp-icon"><PortalIcon name="mail" size={19} /></span>
          <div>
            <h2 id="comms-channels-heading">Channel providers</h2>
            <p>Notification providers recorded for this workspace</p>
          </div>
        </header>
        {channelProviders.length ? <ul className="lx-list comms-providers">
          {channelProviders.map(connection => {
            const [label, tone] = CONNECTION_LABELS[connection.status];
            return <li className="lx-row" key={connection.id}>
              <span className="lx-row-main">
                <strong>{PROVIDER_LABELS[connection.provider] ?? connection.provider}</strong>
                <small>{connection.lastCheckAt ? `Last checked ${instantLabel(connection.lastCheckAt, timezone)}` : "Never verified"}</small>
              </span>
              <LxPill tone={tone}>{label}</LxPill>
            </li>;
          })}
        </ul> : <div className="owp-empty" role="status"><strong>No channel provider recorded</strong><p>This workspace has no notification provider record to review.</p></div>}
        <p><Link to="/integrations">Review integrations</Link></p>
        <p className="owp-note">Connection status only. A recorded provider sends nothing by itself, credentials never reach the browser, and no test message is offered here.</p>
      </section>
    </div>
  </div>;
}
