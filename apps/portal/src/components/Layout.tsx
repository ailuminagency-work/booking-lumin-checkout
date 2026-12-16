import { useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { getTenant } from "../data/api";
import { usePortal } from "./PortalProvider";
import { PortalIcon } from "./icons";
import "./portal-entry-navigation.css";

export { PortalIcon };

interface NavItem {
  to: string;
  label: string;
  glyph: string;
  end?: boolean;
  /** Workspace screens the demo portal offers but the connected shell owns elsewhere. */
  demo?: boolean;
  /** Sidebar section heading shown before this item. */
  group?: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Dashboard", glyph: "dashboard", end: true, group: "Workspace" },
  { to: "/calendar", label: "Calendar", glyph: "calendar", end: true, demo: true },
  { to: "/bookings", label: "Bookings", glyph: "bookings" },
  { to: "/customers", label: "Customers", glyph: "customers", demo: true },
  { to: "/leads", label: "Leads", glyph: "leads", demo: true },
  { to: "/embed", label: "Booking Form", glyph: "form", group: "Business" },
  { to: "/services", label: "Services & Pricing", glyph: "services" },
  { to: "/services/resources", label: "Resources", glyph: "resources", demo: true },
  { to: "/workers", label: "Workforce", glyph: "workforce", demo: true },
  { to: "/booking-journey", label: "Booking Journey", glyph: "journey", demo: true },
  { to: "/calendar/availability", label: "Availability", glyph: "calendar", demo: true },
  { to: "/media", label: "Media", glyph: "media", demo: true },
  { to: "/payments", label: "Payments", glyph: "payments", demo: true, group: "Management" },
  { to: "/documents", label: "Documents", glyph: "documents", demo: true },
  { to: "/communications", label: "Communications", glyph: "communications", demo: true },
  { to: "/analytics", label: "Analytics", glyph: "analytics", demo: true },
  { to: "/integrations", label: "Integrations", glyph: "integrations", demo: true },
  { to: "/settings", label: "Settings", glyph: "settings" },
  { to: "/operator", label: "Operator AI", glyph: "sparkles", demo: true },
];

export type ConnectedNavigationCapabilities = {
  inventory?: boolean;
  calendar?: boolean;
  journey?: boolean;
  operations?: boolean;
  integrations?: boolean;
};

/** Connected destinations are derived from the same capability gates as the routes. */
function visibleNavigation(mode: "demo"|"connected", capabilities: ConnectedNavigationCapabilities, payments: boolean) {
  if(mode === "demo") return NAV_ITEMS;
  return NAV_ITEMS.filter(item => !item.demo ||
    (item.to === "/payments" && payments) ||
    (item.to === "/services/resources" && capabilities.inventory) ||
    (["/calendar", "/calendar/availability"].includes(item.to) && capabilities.calendar) ||
    (["/customers", "/leads"].includes(item.to) && capabilities.operations) ||
    (item.to === "/integrations" && capabilities.integrations)
  ).map(item => item.to === "/embed" && capabilities.journey
    ? {...item, label:"Booking Journey", glyph:"journey"} : item);
}

/** Presentation only: connected mode never reads the demo tenant store. */
export function PortalShell({children,tenantName,roleLabel,mode,showNavigation=true,showPayments=false,connectedCapabilities={}}:{
  children:ReactNode; tenantName:string; roleLabel?:string; mode:"demo"|"connected"; showNavigation?:boolean; showPayments?:boolean; connectedCapabilities?:ConnectedNavigationCapabilities
}) {
  const [navOpen, setNavOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const path = useLocation().pathname;
  function closeNavigation() {
    setNavOpen(false);
    toggle.current?.focus();
  }
  function navigateFromDrawer() {
    if (!navOpen) return;
    setNavOpen(false);
    requestAnimationFrame(() => document.getElementById("main-content")?.focus());
  }
  function toggleNavigation() {
    setNavOpen(!navOpen);
    if (!navOpen) requestAnimationFrame(() => {
      if (toggle.current?.getAttribute("aria-expanded") === "true") {
        document.querySelector<HTMLAnchorElement>("#portal-nav a")?.focus();
      }
    });
  }
  return <div className={showNavigation ? "booking-studio" : "booking-studio portal-entry"}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <div className="portal-frame">
      {showNavigation && <header className="portal-masthead">
        <div className="portal-brand"><span className="portal-sun" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 3 3 7.5l9 4.5 9-4.5L12 3Z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/></svg></span> <span>Booking Lumin<sup>®</sup></span></div>
        <button ref={toggle} type="button" className="nav-toggle" aria-expanded={navOpen}
          aria-controls="portal-nav" onClick={toggleNavigation}>Menu</button>
        <nav id="portal-nav" className={navOpen ? "portal-primary open" : "portal-primary"}
          aria-label="Portal sections" onKeyDown={event => {if(event.key === "Escape") closeNavigation();}}>
          <button type="button" className="nav-close" onClick={closeNavigation}>Close menu <span aria-hidden="true">×</span></button>
          <ul>{visibleNavigation(mode,connectedCapabilities,showPayments).flatMap((item, i, all) => {
            const previous = i > 0 ? all[i - 1]?.group : undefined;
            const group = item.group && item.group !== previous ? item.group : undefined;
            const link = <li key={item.to}><NavLink to={item.to}
            end={item.end ?? (item.to === "/services" && /^\/services\/resources(?:\/|$)/.test(path))} onClick={navigateFromDrawer} title={mode === "demo" ? item.label : undefined}
            className={({isActive}) => isActive ? "nav-link active" : "nav-link"}>
            <PortalIcon name={item.glyph}/><span>{mode === "connected" && item.to === "/" ? "Home" : item.label}</span>
          </NavLink></li>;
            return group ? [<li key={"g-" + group} className="nav-group" aria-hidden="true">{group}</li>, link] : [link];
          })}</ul>
        </nav>
        <div className="portal-account">
          <span className="portal-account-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/></svg></span>
          <span className="portal-account-label"><strong title={tenantName}>{tenantName}</strong><small>{roleLabel ?? "Signed out"}</small></span>
        </div>
      </header>}
      <main id="main-content" className="content" tabIndex={-1} data-route={path}>
        {showNavigation && <div className="workspace-context">
          <span className="workspace-mode">{mode === "demo" ? "Demo" : "Connected workspace"}</span>
          {mode === "demo" && <p className="workspace-notice" role="note">Demo workspace  -  sample data stays in this app and is not synchronized.</p>}
        </div>}
        {children}
      </main>
    </div>
  </div>;
}

export function Layout({children}:{children:ReactNode}){const {ctx,store}=usePortal();const tenant=getTenant(ctx,store);return <PortalShell tenantName={tenant.name} roleLabel={ctx.role==='BUSINESS_OWNER'?'Owner':'Staff'} mode="demo">{children}</PortalShell>;}
