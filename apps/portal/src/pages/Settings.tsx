import { useEffect } from "react";
import type { Tenant } from "@lumin/contracts";
import { Link, useLocation } from "react-router-dom";
import { usePortal } from "../components/PortalProvider";
import { getSchedulingPolicy, getTenant, listBookings, listIntegrations, listMembers, listServices } from "../data/api";
import { demoContext } from "../data/mockTenant";
import { DemoOwnerContact } from "./platform/DemoOwnerContact";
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
const STATUS_LABELS: Record<Tenant["status"], string> = { active: "Active", inactive: "Inactive", suspended: "Suspended" };

export function SettingsPage() {
  const { ctx, store } = usePortal();
  const { hash } = useLocation();
  const tenant = getTenant(ctx, store);
  const members = listMembers(ctx, store);
  const ownerAccount = ctx.tenantId === demoContext.tenantId && ctx.userId === demoContext.userId && ctx.role === "BUSINESS_OWNER";
  const policy = getSchedulingPolicy(ctx, store);
  const services = listServices(ctx, store);
  const payments = listBookings(ctx, {}, store).filter(booking => booking.paymentId);
  const providers = listIntegrations(ctx, store);
  const channels = providers.filter(row => row.kind === "notification");
  const operations = [
    { to: "/calendar/availability", title: "Availability", hint: `${policy.leadTimeMinutes} minutes’ notice · ${policy.horizonDays} days ahead · ${policy.slotIntervalMinutes}-minute intervals` },
    { to: "/services", title: "Services & prices", hint: `${services.filter(service => service.active).length} of ${services.length} active. Edit your service catalog.` },
    { to: "/services/resources", title: "Bookable resources", hint: "Check capacity for equipment and people." },
    { to: "/payments", title: "Payments", hint: `${payments.length} booking-linked payment references. Review the register.` },
    { to: "/policies", title: "Policies", hint: "Review customer terms and acceptance requirements." },
    { to: "/integrations", title: "Integrations", hint: `${providers.length} provider records. Check recorded connection states.` },
  ];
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
            <p className="kit-hero-sub">{tenant.currency} default currency · {members.length} {members.length === 1 ? "member" : "members"}</p>
            <div className="kit-hero-chips">
              <span><KitIcon name="globe" size={14} /> {tenant.timezone.replace(/_/g, " ")}</span>
              <span><KitIcon name="clock" size={14} /> {localTime} demo time</span>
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
            <ul className="owp-links">{operations.map(row => <li key={row.to}>
              <span><strong>{row.title}</strong><small>{row.hint}</small></span>
              <Link className="kit-btn" to={row.to} aria-label={`Open ${row.title}`}>Open</Link>
            </li>)}</ul>
          </KitCard>
          <KitCard id="notifications" icon="bell" tone="amber" title="Notifications" description="Review available delivery channels and message templates.">
            <p>{channels.length} notification provider records · {channels.filter(row => row.status === "connected").length} connected in demo</p>
            <p className="kit-hint">Notification preferences cannot be saved in this demo.</p>
            <Link className="kit-btn" to="/communications">Open Communications</Link>
          </KitCard>
          <KitCard id="team" icon="users" tone="green" title="Team" description="Sample members and access roles. Invitations and role changes are unavailable." footer={<Link to="/workers">Open Workforce</Link>}>
            <Link className="kit-btn" to="/workers">Open workforce</Link>
            {!members.length && <p>No members are recorded for this workspace.</p>}
            <ul className="kit-member-list">{members.map(member => <li className="kit-member" key={member.id}>
              <KitAvatar name={member.name} size={38} /><span className="kit-member-main"><strong>{member.name}</strong><small>{member.email}</small></span>
              <span className="kit-role" data-role={member.role === "BUSINESS_OWNER" ? "owner" : "staff"}>{member.role === "BUSINESS_OWNER" ? "Owner" : "Staff"}</span>
            </li>)}</ul>
          </KitCard>
          <KitCard id="admin" icon="shield" tone="green" title="Workspace administration" description="Owner details from local demo setup.">
            {ownerAccount ? <DemoOwnerContact /> : <p>Only the demo owner can view or edit the setup contact.</p>}
          </KitCard>
        </div>
        <aside className="settings-aside" aria-label="Workspace details">
          <KitCard icon="sparkles" title="Workspace" description="Current workspace details.">
            <dl className="kit-facts">
              <div><dt>Status</dt><dd><KitPill tone={tenant.status === "active" ? "green" : "grey"}>{STATUS_LABELS[tenant.status]}</KitPill></dd></div>
              <div><dt>Workspace ID</dt><dd><code>{tenant.id}</code></dd></div>
              <div><dt>Booking slug</dt><dd>{tenant.slug}</dd></div>
              <div><dt>Currency</dt><dd>{tenant.currency}</dd></div>
              <div><dt>Your role</dt><dd>{ctx.role === "BUSINESS_OWNER" ? "Owner" : "Staff"}</dd></div>
              <div><dt>Billing</dt><dd>No billing connected</dd></div>
            </dl>
          </KitCard>
        </aside>
      </div>
    </div>
  );
}
