import { useEffect } from "react";
import type { Tenant } from "@lumin/contracts";
import { Link, useLocation } from "react-router-dom";
import { usePortal } from "../components/PortalProvider";
import { getTenant, listMembers } from "../data/api";
import { DemoBusinessProfile } from "./platform/DemoBusinessProfile";
import { KitAvatar, KitCard, KitIcon, KitPill } from "./platform/kit";
import "./platform/owner-pages.css";

const SECTIONS = [
  { id: "profile", label: "Business profile", icon: "building" },
  { id: "operations", label: "Operational settings", icon: "calendar" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "team", label: "Team", icon: "users" },
  { id: "admin", label: "Administration", icon: "shield" },
] as const;
const OPERATIONS = [
  { to: "/calendar/availability", title: "Availability", hint: "Working hours, blackout dates and booking rules." },
  { to: "/policies", title: "Policies", hint: "Customer terms and acceptance requirements." },
  { to: "/integrations", title: "Integrations", hint: "Provider adapters and connection health." },
] as const;
const STATUS_LABELS: Record<Tenant["status"], string> = { active: "Active", inactive: "Inactive", suspended: "Suspended" };

export function SettingsPage() {
  const { ctx, store } = usePortal();
  const { hash } = useLocation();
  const tenant = getTenant(ctx, store);
  const members = listMembers(ctx, store);
  const owner = members.find(member => member.role === "BUSINESS_OWNER");
  const localTime = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tenant.timezone }).format(new Date(store.now));
  // A router link to a section (Integrations' "Back to settings" opens /settings#operations) scrolls to it.
  // The browser does this by itself only when it loads the whole document.
  useEffect(() => {
    if (hash.length > 1) document.getElementById(hash.slice(1))?.scrollIntoView?.();
  }, [hash]);

  return (
    <div className="settings-page owp">
      <header className="kit-page-head">
        <div><p className="kit-eyebrow">Workspace</p><h1>Business settings</h1>
          <p className="kit-page-sub">Manage your business profile, scheduling preferences and workspace access.</p></div>
        <div className="kit-page-actions"><Link className="kit-btn" to="/media"><KitIcon name="image" size={16} /> Brand assets</Link></div>
      </header>
      <section className="kit-hero" aria-label="Workspace overview">
        <span className="kit-hero-glow" aria-hidden="true" />
        <div className="kit-hero-body">
          <KitAvatar name={tenant.name} size={52} />
          <div className="kit-hero-text">
            <div className="kit-hero-title"><h2>{tenant.name}</h2><span className="kit-hero-badge"><i aria-hidden="true" /> Local demo</span></div>
            <p className="kit-hero-sub">{owner ? `Owned by ${owner.name} · ` : ""}{tenant.currency} default currency · {members.length} members</p>
            <div className="kit-hero-chips">
              <span><KitIcon name="globe" size={14} /> {tenant.timezone.replace(/_/g, " ")}</span>
              <span><KitIcon name="clock" size={14} /> {localTime} workspace time</span>
            </div>
          </div>
          <div className="kit-hero-actions"><Link className="kit-btn kit-btn-hero" to="/embed">Open Booking Form <KitIcon name="arrowUpRight" size={15} /></Link></div>
        </div>
      </section>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="On this page">
          <p>On this page</p>
          {SECTIONS.map(section => <a key={section.id} href={`#${section.id}`}><KitIcon name={section.icon} size={16} />{section.label}</a>)}
        </nav>
        <div className="settings-main">
          <DemoBusinessProfile key={tenant.id} tenant={tenant} />
          <KitCard id="operations" icon="calendar" tone="blue" title="Operational settings" description="Manage how your services are scheduled and sold.">
            <ul className="owp-links">{OPERATIONS.map(row => <li key={row.to}>
              <span><strong>{row.title}</strong><small>{row.hint}</small></span>
              <Link className="kit-btn" to={row.to} aria-label={`Open ${row.title}`}>Open</Link>
            </li>)}</ul>
          </KitCard>
          <KitCard id="notifications" icon="bell" tone="amber" title="Notifications" description="Review available delivery channels and message templates.">
            <p>Notification preferences cannot be saved in this demo.</p><Link to="/communications">Open Communications</Link>
          </KitCard>
          <KitCard id="team" icon="users" tone="green" title="Team" description="Current members of this workspace.">
            <ul className="kit-member-list">{members.map(member => <li className="kit-member" key={member.id}>
              <KitAvatar name={member.name} size={38} /><span className="kit-member-main"><strong>{member.name}</strong><small>{member.email}</small></span>
              <span className="kit-role" data-role={member.role === "BUSINESS_OWNER" ? "owner" : "staff"}>{member.role === "BUSINESS_OWNER" ? "Owner" : "Staff"}</span>
            </li>)}</ul>
          </KitCard>
          <KitCard id="admin" icon="shield" tone="green" title="Workspace administration" description="Read-only workspace and account information.">
            <dl className="kit-facts">
              <div><dt>Business type</dt><dd>Not recorded</dd></div>
              <div><dt>Account security</dt><dd>Not available in demo</dd></div>
              <div><dt>Team access</dt><dd><Link to="/workers">Open Workforce</Link></dd></div>
              <div><dt>Subscription</dt><dd>No billing connected</dd></div>
            </dl>
          </KitCard>
        </div>
        <aside className="settings-aside" aria-label="Workspace details">
          <KitCard icon="sparkles" title="Workspace" description="Saved workspace facts.">
            <dl className="kit-facts">
              <div><dt>Status</dt><dd><KitPill tone={tenant.status === "active" ? "green" : "grey"}>{STATUS_LABELS[tenant.status]}</KitPill></dd></div>
              <div><dt>Workspace ID</dt><dd><code>{tenant.id}</code></dd></div>
              <div><dt>Booking slug</dt><dd>{tenant.slug}</dd></div>
              <div><dt>Currency</dt><dd>{tenant.currency}</dd></div>
            </dl>
          </KitCard>
        </aside>
      </div>
    </div>
  );
}
