import { useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { getTenant } from "../data/api";
import { usePortal } from "./PortalProvider";
import "./portal-entry-navigation.css";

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
];

const ICONS:Record<string,string>={dashboard:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',bookings:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M7 3v4 M17 3v4 M3 11h18 M7 15h3 M14 15h3',form:'M7 3h10l3 3v15H4V3h3 M8 9h8 M8 13h8 M8 17h5',services:'M12 3 3 8l9 5 9-5-9-5Z M3 12l9 5 9-5 M3 16l9 5 9-5',customers:'M16 20a4 4 0 0 0-8 0 M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M20 19a3 3 0 0 0-2.5-3 M4 19a3 3 0 0 1 2.5-3',calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M7 3v4 M17 3v4 M3 11h18 M8 15h2 M14 15h2',media:'M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5 M9 9.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',integrations:'M10 4H5v5 M14 20h5v-5 M4 9l6-6 M20 15l-6 6 M9 4h6v6H9z M9 14h6v6H9z',settings:'M4 7h16 M4 17h16 M8 4v6 M16 14v6',
leads:'M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M5 20a7 7 0 0 1 14 0 M19 5v6 M16 8h6',
resources:'M4 7h16v13H4z M4 7l2-3h12l2 3 M9 12h6',
workforce:'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M2 20a7 7 0 0 1 14 0 M17 8a2.5 2.5 0 1 1 0 5 M18 20a5.5 5.5 0 0 0-2-4.3',
journey:'M6 4v10a3 3 0 0 0 3 3h6 M15 14l3 3-3 3 M6 4a2 2 0 1 0 0 .1',
payments:'M3 6h18v12H3z M3 10h18 M7 15h4',
documents:'M7 3h7l4 4v14H7z M14 3v5h5 M10 13h5 M10 17h5',
communications:'M4 5h16v11H9l-5 4V5Z M8 9h8 M8 12h5',
analytics:'M4 20V6 M4 20h16 M8 16v-5 M12 16V8 M16 16v-3'};
export function PortalIcon({name}:{name:string}){return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]??ICONS.dashboard}/></svg>;}

/** Presentation only: connected mode never reads the demo tenant store. */
export function PortalShell({children,tenantName,roleLabel,mode,showNavigation=true}:{
  children:ReactNode; tenantName:string; roleLabel?:string; mode:"demo"|"connected"; showNavigation?:boolean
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
          <ul>{NAV_ITEMS.filter(item => mode === "demo" || !item.demo).flatMap((item, i, all) => {
            const previous = i > 0 ? all[i - 1]?.group : undefined;
            const group = item.group && item.group !== previous ? item.group : undefined;
            const link = <li key={item.to}><NavLink to={item.to}
            end={item.end ?? false} onClick={navigateFromDrawer} title={mode === "demo" ? item.label : undefined}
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
        <div className="portal-operator-ai" aria-hidden="true"><span className="operator-spark">✦</span><span><strong>Operator AI</strong><small><i/> Online</small></span></div>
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
