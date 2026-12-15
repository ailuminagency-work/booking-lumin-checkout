import { useEffect, useState } from "react";
import { usePortal } from "../components/PortalProvider";
import { getTenant, listMembers, updateTenantSettings } from "../data/api";
import { KitAvatar, KitCard, KitIcon, KitPill, KitSwitchRow } from "./platform/kit";
import "./platform/owner-pages.css";

const TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Mexico_City",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Amsterdam",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Australia/Sydney",
] as const;

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "MXN", "BRL", "JPY"] as const;

const SECTIONS = [
  { id: "profile", label: "Business profile", icon: "building" },
  { id: "locale", label: "Locale & money", icon: "globe" },
  { id: "operations", label: "Operational settings", icon: "calendar" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "team", label: "Team", icon: "users" },
  { id: "admin", label: "Administration", icon: "shield" },
] as const;

/** "America/Los_Angeles" → "America / Los Angeles" for a friendlier chip. */
function zoneLabel(zone: string) {
  return zone.replace(/_/g, " ");
}

function currencyExample(code: string) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(125);
  } catch {
    return `${code} 125.00`;
  }
}

function localTime(zone: string) {
  try {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(new Date());
  } catch {
    return "—";
  }
}

function createdLabel(iso: string) {
  try {
    return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
  } catch {
    return "—";
  }
}

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export function SettingsPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const members = listMembers(ctx, store);
  // Typed text is committed once (blur or Enter) so one edit records one change.
  const [nameDraft, setNameDraft] = useState(tenant.name);
  const [copied, setCopied] = useState(false);
  const [activeSection, setActiveSection] = useState<string>(SECTIONS[0].id);
  const [alerts, setAlerts] = useState({ bookings: true, reminders: true, digest: false, payments: true });

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible?.target.id) setActiveSection(visible.target.id);
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: 0 },
    );
    for (const section of SECTIONS) {
      const node = document.getElementById(section.id);
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, []);

  function commitName() {
    const next = nameDraft.trim();
    if (!next) {
      setNameDraft(tenant.name);
      return;
    }
    if (next !== tenant.name) updateTenantSettings(ctx, { name: next }, store);
    setNameDraft(next);
  }

  async function copyBookingLink() {
    try {
      await navigator.clipboard.writeText(`lumin.app/b/${tenant.slug}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  const owner = members.find((member) => member.role === "BUSINESS_OWNER");
  const bookingHandle = `lumin.app/b/${tenant.slug}`;

  return (
    <div className="settings-page">
      <header className="kit-page-head">
        <div>
          <p className="kit-eyebrow">Workspace</p>
          <h1>Settings</h1>
          <p className="kit-page-sub">Identity, locale, notifications and the people who run {tenant.name}.</p>
        </div>
        <div className="kit-page-actions">
          <a className="kit-btn" href="/media">
            <KitIcon name="image" size={16} />
            Brand assets
          </a>
          <a className="kit-btn kit-btn-primary" href="/embed">
            Open booking form
            <KitIcon name="arrowUpRight" size={16} />
          </a>
        </div>
      </header>

      <section className="kit-hero" aria-label="Workspace overview">
        <span className="kit-hero-glow" aria-hidden="true" />
        <div className="kit-hero-body">
          <span className="kit-hero-avatar" aria-hidden="true">
            {initials(tenant.name)}
          </span>
          <div className="kit-hero-text">
            <div className="kit-hero-title">
              <h2>{tenant.name}</h2>
              <span className="kit-hero-badge">
                <i aria-hidden="true" />
                {tenant.status === "active" ? "Active" : tenant.status}
              </span>
            </div>
            <p className="kit-hero-sub">
              Owned by {owner?.name ?? "—"} · {tenant.currency} pricing · {members.length} members
            </p>
            <div className="kit-hero-chips">
              <span>
                <KitIcon name="globe" size={14} />
                {zoneLabel(tenant.timezone)}
              </span>
              <span>
                <KitIcon name="clock" size={14} />
                {localTime(tenant.timezone)} local
              </span>
              <span>
                <KitIcon name="calendar" size={14} />
                Since {createdLabel(tenant.createdAt)}
              </span>
            </div>
          </div>
          <div className="kit-hero-actions">
            <div className="kit-hero-link">
              <KitIcon name="link" size={15} />
              <span>{bookingHandle}</span>
              <button type="button" onClick={copyBookingLink} aria-label={copied ? "Booking link copied" : "Copy booking link"}>
                <KitIcon name={copied ? "check" : "copy"} size={14} strokeWidth={2} />
              </button>
            </div>
            <a className="kit-btn kit-btn-hero" href="/embed">
              Preview booking page
              <KitIcon name="arrowUpRight" size={15} />
            </a>
          </div>
        </div>
      </section>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <p>On this page</p>
          {SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              aria-current={activeSection === section.id ? "true" : undefined}
            >
              <KitIcon name={section.icon} size={16} />
              {section.label}
            </a>
          ))}
          <div className="settings-nav-note">
            <strong>
              <KitIcon name="shield" size={15} />
              Owner only
            </strong>
            Only business owners can change identity, locale and team access.
            <a href="/workers">
              Manage team <KitIcon name="arrowUpRight" size={13} />
            </a>
          </div>
        </nav>

        <div className="settings-main">
          <KitCard
            id="profile"
            icon="building"
            title="Business profile"
            description="The name customers see on the booking form, receipts and confirmation emails."
            actions={<KitPill tone="violet" icon="globe">Public</KitPill>}
            index={0}
          >
            <div className="kit-brand-strip">
              <KitAvatar name={tenant.name} size={44} />
              <div>
                <strong>{tenant.name}</strong>
                <small>Logo and cover image are managed in Media.</small>
              </div>
              <a className="kit-btn" href="/media">
                <KitIcon name="image" size={15} />
                Manage
              </a>
            </div>

            <div className="kit-name-row">
              <label className="kit-field">
                <span id="business-name-label">Business name</span>
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={commitName}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitName();
                    }
                  }}
                  aria-labelledby="business-name-label"
                  aria-describedby="business-name-hint"
                />
              </label>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={commitName}
                disabled={nameDraft.trim() === tenant.name}
              >
                Save name
              </button>
            </div>
            <small className="kit-hint" id="business-name-hint">
              Saves once when you press Save, leave the field, or press Enter.
            </small>

            <div className="kit-grid-2" style={{ marginTop: 16 }}>
              <label className="kit-field">
                <span>Booking link</span>
                <span className="kit-affix">
                  <em>lumin.app/b/</em>
                  <output>{tenant.slug}</output>
                </span>
              </label>
              <div className="kit-field">
                <span>Tenant ID</span>
                <output className="readonly-value" aria-label="Tenant ID (read-only)">
                  <code>{tenant.id}</code>
                </output>
              </div>
            </div>

            <div className="kit-grid-2" style={{ marginTop: 16 }}>
              <div className="kit-field">
                <span>Operating profile</span>
                <output className="readonly-value">Not recorded in this workspace</output>
              </div>
              <div className="kit-field">
                <span>Support email</span>
                <output className="readonly-value">Not recorded in this workspace</output>
              </div>
              <div className="kit-field">
                <span>Business address</span>
                <output className="readonly-value">Not recorded in this workspace</output>
              </div>
            </div>
            <small className="kit-hint" style={{ display: "block", marginTop: 8 }}>
              These facts are read-only here: the workspace does not record them, so no edit is offered.
            </small>
          </KitCard>

          <KitCard
            id="operations"
            icon="calendar"
            tone="blue"
            title="Operational settings"
            description="Owner-approved settings that schedule and sell your services."
            index={2}
          >
            <ul className="owp-links">
              <li>
                <span>
                  <strong>Availability</strong>
                  <small>Working hours, blackout dates and booking rules.</small>
                </span>
                <a className="kit-btn" href="/calendar/availability">Open</a>
              </li>
              <li>
                <span>
                  <strong>Policies</strong>
                  <small>Customer terms and their acceptance requirements.</small>
                </span>
                <a className="kit-btn" href="/policies">Open</a>
              </li>
              <li>
                <span>
                  <strong>Integrations</strong>
                  <small>Provider adapters and their connection health.</small>
                </span>
                <a className="kit-btn" href="/integrations">Open</a>
              </li>
            </ul>
          </KitCard>

          <KitCard
            id="locale"
            icon="globe"
            tone="blue"
            title="Locale & money"
            description="Times and prices are shown to customers in these settings."
            index={1}
          >
            <div className="kit-grid-2">
              <label className="kit-field">
                <span>Timezone (IANA)</span>
                <select
                  value={tenant.timezone}
                  onChange={(e) => updateTenantSettings(ctx, { timezone: e.target.value }, store)}
                >
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                  {TIMEZONES.includes(tenant.timezone as (typeof TIMEZONES)[number]) ? null : (
                    <option value={tenant.timezone}>{tenant.timezone}</option>
                  )}
                </select>
              </label>
              <label className="kit-field">
                <span>Currency (ISO 4217)</span>
                <select
                  value={tenant.currency}
                  onChange={(e) => updateTenantSettings(ctx, { currency: e.target.value }, store)}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  {CURRENCIES.includes(tenant.currency as (typeof CURRENCIES)[number]) ? null : (
                    <option value={tenant.currency}>{tenant.currency}</option>
                  )}
                </select>
              </label>
            </div>

            <div className="kit-preview">
              <div>
                <small>Example price</small>
                <strong>{currencyExample(tenant.currency)}</strong>
              </div>
              <div>
                <small>Local time now</small>
                <strong>{localTime(tenant.timezone)}</strong>
              </div>
              <div>
                <small>Currency</small>
                <strong>{tenant.currency}</strong>
              </div>
            </div>

            <p className="kit-hint" style={{ marginTop: 12 }}>
              New bookings use these settings. Existing bookings keep the times and prices they were confirmed with.
            </p>
          </KitCard>

          <KitCard
            id="notifications"
            icon="bell"
            tone="amber"
            title="Notifications"
            description="What the owner inbox receives for this workspace."
            actions={<KitPill tone="amber">Preview</KitPill>}
            index={2}
            footer={
              <span>
                Delivery channels and message templates live in <a href="/communications">Communications</a>.
              </span>
            }
          >
            <div className="kit-switch-list">
              <KitSwitchRow
                icon="calendar"
                label="New booking emails"
                hint="Sent to owners whenever a booking is confirmed."
                checked={alerts.bookings}
                onChange={(next) => setAlerts((current) => ({ ...current, bookings: next }))}
              />
              <KitSwitchRow
                icon="phone"
                label="SMS reminders"
                hint="A reminder to the customer 24 hours before the appointment."
                checked={alerts.reminders}
                onChange={(next) => setAlerts((current) => ({ ...current, reminders: next }))}
              />
              <KitSwitchRow
                icon="mail"
                label="Daily schedule digest"
                hint="One email each morning with the day's appointments."
                checked={alerts.digest}
                onChange={(next) => setAlerts((current) => ({ ...current, digest: next }))}
              />
              <KitSwitchRow
                icon="wallet"
                label="Payment failure alerts"
                hint="Tells you when a pending payment fails so you can follow up."
                checked={alerts.payments}
                onChange={(next) => setAlerts((current) => ({ ...current, payments: next }))}
              />
            </div>
          </KitCard>

          <KitCard
            id="team"
            icon="users"
            tone="green"
            title="Team"
            description="Owners manage the business; staff can use the workspace."
            actions={<KitPill tone="grey">{members.length} members</KitPill>}
            index={3}
            footer={
              <span>
                Working hours and availability are set per member in <a href="/workers">Workforce</a>.
              </span>
            }
          >
            <ul className="kit-member-list">
              {members.map((member) => (
                <li className="kit-member" key={member.id}>
                  <KitAvatar name={member.name} size={38} />
                  <span className="kit-member-main">
                    <strong>{member.name}</strong>
                    <small>{member.email}</small>
                  </span>
                  <span className="kit-role" data-role={member.role === "BUSINESS_OWNER" ? "owner" : "staff"}>
                    {member.role === "BUSINESS_OWNER" ? "Owner" : "Staff"}
                  </span>
                </li>
              ))}
            </ul>
            <div className="kit-legend">
              <div>
                <strong>Owner</strong>
                Full access: business identity, locale, team and payments.
              </div>
              <div>
                <strong>Staff</strong>
                Uses the workspace for bookings and customers; cannot change settings.
              </div>
            </div>
          </KitCard>

          <KitCard
            id="admin"
            icon="shield"
            tone="green"
            title="Workspace administration"
            description="Workspace-level facts and access. Read-only in this demo."
            index={4}
          >
            <dl className="kit-facts">
              <div>
                <dt>Business type</dt>
                <dd>Not set — demo workspace</dd>
              </div>
              <div>
                <dt>Account security</dt>
                <dd>Managed by workspace sign-in</dd>
              </div>
              <div>
                <dt>Team access</dt>
                <dd><a href="/workers">Open team</a></dd>
              </div>
              <div>
                <dt>Subscription</dt>
                <dd>Demo workspace — no billing connected</dd>
              </div>
            </dl>
            <p className="kit-hint" style={{ marginTop: 12 }}>
              Business type changes, account security and subscription management need a connected workspace; none
              is available in this demo, so no change is offered here.
            </p>
          </KitCard>
        </div>

        <aside className="settings-aside" aria-label="Workspace details">
          <KitCard icon="sparkles" title="Workspace" description="Read-only workspace facts." index={2}>
            <dl className="kit-facts">
              <div>
                <dt>Status</dt>
                <dd>
                  <KitPill tone="green">{tenant.status === "active" ? "Active" : tenant.status}</KitPill>
                </dd>
              </div>
              <div>
                <dt>Plan</dt>
                <dd>Demo workspace</dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>{tenant.currency}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{createdLabel(tenant.createdAt)}</dd>
              </div>
              <div>
                <dt>Members</dt>
                <dd>{members.length}</dd>
              </div>
            </dl>
          </KitCard>

          <KitCard icon="shield" tone="green" title="Access & security" index={3}>
            <p className="kit-hint">
              {owner?.name ?? "The owner"} is the business owner for this workspace. Staff accounts can use the
              workspace but cannot change identity or locale settings.
            </p>
            <a className="kit-btn" href="/workers" style={{ marginTop: 12, width: "100%" }}>
              <KitIcon name="users" size={15} />
              Review team access
            </a>
          </KitCard>

          <KitCard icon="message" tone="blue" title="Need a hand?" index={4}>
            <p className="kit-hint">Guides for services, booking forms and payouts live in Resources.</p>
            <a className="kit-btn" href="/services/resources" style={{ marginTop: 12, width: "100%" }}>
              <KitIcon name="download" size={15} />
              Open resources
            </a>
          </KitCard>
        </aside>
      </div>
    </div>
  );
}
