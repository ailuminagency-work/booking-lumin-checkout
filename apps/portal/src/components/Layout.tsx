import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { getTenant } from "../data/api";
import { usePortal } from "./PortalProvider";
import { PortalIcon } from "./icons";
import { BreadcrumbDestinations } from "./PortalBreadcrumbs";
import { LuminMark } from "./PortalStart";
import "./portal-entry-navigation.css";
import "./portal-shell.css";
import "./portal-rail.css";

const pinKey = 'lumin:sidebar:pinned';
function readPin() {
  try { return localStorage.getItem(pinKey) === '1'; }
  catch { return false; }
}

export { PortalIcon };

interface NavItem {
  to: string;
  label: string;
  glyph: string;
  end?: boolean;
  /** Workspace screens the demo portal offers but the connected shell owns elsewhere. */
  demo?: boolean;
  /** Sidebar section this item belongs to; the heading is shown before the first visible item of a section. */
  group: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Dashboard", glyph: "dashboard", end: true, group: "Workspace" },
  { to: "/calendar", label: "Calendar", glyph: "calendar", end: true, demo: true, group: "Workspace" },
  { to: "/bookings", label: "Bookings", glyph: "bookings", group: "Workspace" },
  { to: "/customers", label: "Customers", glyph: "customers", demo: true, group: "Workspace" },
  { to: "/leads", label: "Leads", glyph: "leads", demo: true, group: "Workspace" },
  { to: "/embed", label: "Booking Form", glyph: "form", group: "Business" },
  { to: "/services", label: "Services", glyph: "services", group: "Business" },
  { to: "/services/resources", label: "Resources", glyph: "resources", demo: true, group: "Business" },
  { to: "/workers", label: "Workforce", glyph: "workforce", demo: true, group: "Business" },
  { to: "/booking-journey", label: "Booking Journey", glyph: "journey", demo: true, group: "Business" },
  { to: "/calendar/availability", label: "Availability", glyph: "calendar", demo: true, group: "Business" },
  { to: "/payments", label: "Payments", glyph: "payments", demo: true, group: "Management" },
  { to: "/documents", label: "Documents", glyph: "documents", demo: true, group: "Management" },
  { to: "/communications", label: "Communications", glyph: "communications", demo: true, group: "Management" },
  { to: "/analytics", label: "Analytics", glyph: "analytics", demo: true, group: "Management" },
  { to: "/integrations", label: "Integrations", glyph: "integrations", demo: true, group: "Management" },
  { to: "/settings", label: "Settings", glyph: "settings", group: "Management" },
  { to: "/operator", label: "Operator AI", glyph: "sparkles", demo: true, group: "Management" },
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
    (item.to === "/integrations" && capabilities.integrations) ||
    (item.to === "/booking-journey" && capabilities.journey)
  );
}

/** Where a sidebar item leads in the connected workspace when its screen lives under another path there. */
const CONNECTED_TARGETS: Readonly<Record<string, string>> = { "/integrations": "/settings/integrations" };

/**
 * Other addresses of a sidebar item's screen in the connected workspace. The calendar's own links open the availability
 * screen at /settings/availability; whenever the Availability item is shown, it is the current item there, as at its
 * own address.
 */
const CONNECTED_ALIASES: Readonly<Record<string, string>> = {
  "/settings/availability": "/calendar/availability",
  "/settings/payments": "/payments",
};

/** The one current sidebar item: the longest destination that contains the current path. */
function currentDestination(path: string, items: ReadonlyArray<{ target: string; end: boolean }>) {
  let current: string | undefined;
  for (const { target, end } of items) {
    const matches = path === target || (!end && target !== "/" && path.startsWith(target + "/"));
    if (matches && (current === undefined || target.length > current.length)) current = target;
  }
  return current;
}

/** Presentation only: connected mode never reads the demo tenant store. */
export function PortalShell({children,tenantName,roleLabel,mode,sessionBar=false,showNavigation=true,showPayments=false,connectedDestinations=[],connectedCapabilities={}}:{
  children:ReactNode; tenantName:string; roleLabel?:string; mode:"demo"|"connected"; sessionBar?:boolean; showNavigation?:boolean; showPayments?:boolean;
  /** Sidebar paths whose connected screen is live for this business and role. Nothing is listed that would open "not available". */
  connectedDestinations?:readonly string[];
  /** Capability gates derived from the same staging flags as the routes. */
  connectedCapabilities?:ConnectedNavigationCapabilities
}) {
  const [navOpen, setNavOpen] = useState(false);
  const [pinned, setPinned] = useState(readPin);
  const [hoverDismissed, setHoverDismissed] = useState(false);
  function togglePin() {
    setPinned(!pinned);
    try {
      if (pinned) localStorage.removeItem(pinKey);
      else localStorage.setItem(pinKey, '1');
    } catch { /* Storage can be unavailable in an embedded workspace. */ }
  }
  const toggle = useRef<HTMLButtonElement>(null);
  const masthead = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);
  const frame = useRef<number | null>(null);
  const location = useLocation();
  const path = location.pathname;
  const previous = useRef({ location, tenantName, roleLabel, mode, showNavigation });
  function cancelFocus() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }
  function scheduleFocus(focus: () => void) {
    cancelFocus();
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      focus();
    });
  }
  useLayoutEffect(() => cancelFocus, []);
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = { location, tenantName, roleLabel, mode, showNavigation };
    const changed = old.tenantName !== tenantName || old.roleLabel !== roleLabel ||
      old.mode !== mode || old.showNavigation !== showNavigation;
    if (changed) cancelFocus();
    // History changes can bypass the drawer links. Only an open drawer
    // needs focus moved away from controls that are about to disappear.
    if (navOpen && (changed || old.location !== location)) {
      setNavOpen(false);
      scheduleFocus(() => main.current?.focus({ preventScroll: true }));
    }
  }, [location, tenantName, roleLabel, mode, showNavigation, navOpen]);
  useEffect(() => {
    if (!showNavigation || navOpen) return;
    const active = masthead.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const nav = active?.closest('nav');
    if (!active || !nav || !active.offsetHeight) return;
    // Only scroll the rail: scrollIntoView also moves the browser's initial Tab target.
    const link = active.getBoundingClientRect();
    const bounds = nav.getBoundingClientRect();
    if (link.top < bounds.top) nav.scrollTop += link.top - bounds.top;
    if (link.bottom > bounds.bottom) nav.scrollTop += link.bottom - bounds.bottom;
  }, [path, showNavigation, navOpen]);
  useEffect(() => {
    if (!navOpen) return;
    function dismissOutside(event: Event) {
      if (event.target instanceof Node && !masthead.current?.contains(event.target)) {
        cancelFocus();
        setNavOpen(false);
      }
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [navOpen]);
  // A screen enters the sidebar either because the workspace lists its path in `connectedDestinations`, or because
  // its capability gate is live. A listed destination keeps the address its screen answers at in the connected
  // workspace (Integrations opens the settings screen); a capability-gated item keeps its own address and the label
  // its gate gives it, as the capability-gated sidebar has always shown it.
  const gatedItems = visibleNavigation(mode, connectedCapabilities, showPayments);
  const gated = new Set(mode === "connected" ? gatedItems.map(item => item.to) : []);
  const hasMedia = mode === "demo" || connectedDestinations.includes("/media");
  const mediaOnly = mode === "connected" && hasMedia && !gated.has("/services/resources")
    && !connectedDestinations.includes("/services/resources");
  const items = NAV_ITEMS
    .filter(item => mode === "demo" || !item.demo || (showPayments && item.to === "/payments")
      || (mediaOnly && item.to === "/services/resources")
      || connectedDestinations.includes(item.to) || gated.has(item.to))
    .map(item => {
      if (mediaOnly && item.to === "/services/resources") return { ...item, end: true, target: "/media" };
      const viaGate = gated.has(item.to);
      const shown = item;
      const target = mode !== "connected" ? item.to : viaGate ? item.to : CONNECTED_TARGETS[item.to] ?? item.to;
      const label = mode === "connected" && item.to === "/" ? "Home" : item.label;
      return { ...shown, label, end: shown.end ?? false, target };
    });
  const screen = path.replace(/\/+$/, "") || "/";
  const alias = screen === "/media" && hasMedia && !mediaOnly ? "/services/resources"
    : mode === "connected" ? CONNECTED_ALIASES[screen] : undefined;
  const current = currentDestination(alias !== undefined && items.some(item => item.target === alias) ? alias : screen, items);
  function closeNavigation() {
    cancelFocus();
    setNavOpen(false);
    if (navOpen) toggle.current?.focus();
    else {
      setHoverDismissed(true);
      main.current?.focus({ preventScroll: true });
    }
  }
  function navigateFromDrawer() {
    if (!navOpen) return;
    setNavOpen(false);
    scheduleFocus(() => {
      main.current?.focus({ preventScroll: true });
      if (window.scrollY) window.scrollTo({ top: 0, behavior: 'instant' });
    });
  }
  function toggleNavigation() {
    cancelFocus();
    setNavOpen(!navOpen);
    if (!navOpen) scheduleFocus(() => {
      if (toggle.current?.getAttribute("aria-expanded") === "true") {
        const nav = masthead.current;
        const active = nav?.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
        (active ?? nav?.querySelector<HTMLAnchorElement>('a'))?.focus();
      }
    });
  }
  return <div className={showNavigation ? "booking-studio" : "booking-studio portal-entry"}>
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      cancelFocus();
      main.current?.focus();
    }}>Skip to content</a>
    <div className="portal-frame" data-pinned={pinned}>
      {showNavigation && <header ref={masthead} className="portal-masthead"
        data-hover-dismissed={hoverDismissed} onPointerLeave={() => setHoverDismissed(false)}
        onKeyDown={event => { if (event.key === 'Escape') closeNavigation(); }}>
        <div className="portal-brand"><LuminMark /> <span>Booking Lumin<sup>®</sup></span></div>
        <button ref={toggle} type="button" className="nav-toggle" aria-expanded={navOpen}
          aria-label="Menu" aria-controls="portal-nav" onClick={toggleNavigation}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d={navOpen ? "M6 6l12 12M6 18L18 6" : "M4 6h16M4 12h16M4 18h16"} />
          </svg>
        </button>
        <nav id="portal-nav" className={navOpen ? "portal-primary open" : "portal-primary"}
          aria-label="Portal sections">
          <button type="button" className="nav-close" onClick={closeNavigation}>Close menu <span aria-hidden="true">×</span></button>
          <ul>{items.flatMap((item, i) => {
            const group = item.group !== items[i - 1]?.group ? item.group : undefined;
            const active = item.target === current;
            const link = <li key={item.to}><Link to={item.target} aria-current={active ? "page" : undefined}
            onClick={navigateFromDrawer} title={item.label}
            className={active ? "nav-link active" : "nav-link"}>
            <PortalIcon name={item.glyph}/><span>{item.label}</span>
          </Link></li>;
            return group ? [<li key={"g-" + group} className="nav-group" aria-hidden="true">{group}</li>, link] : [link];
          })}</ul>
        </nav>
        <button type="button" className="portal-pin" aria-label="Pin sidebar" aria-pressed={pinned}
          title={pinned ? 'Unpin sidebar' : 'Pin sidebar'} onClick={togglePin}>
          <PortalIcon name="pin" /><span>{pinned ? 'Unpin sidebar' : 'Pin sidebar'}</span>
        </button>
        <div className="portal-account">
          <span className="portal-account-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/></svg></span>
          <span className="portal-account-label"><strong title={tenantName}>{tenantName}</strong><small>{roleLabel ?? "Signed out"}</small></span>
        </div>
      </header>}
      <main ref={main} id="main-content" className="content" tabIndex={-1} data-route={path}>
        {showNavigation && !(mode === "connected" && sessionBar) && <div className="workspace-context">
          <span className="workspace-mode">{mode === "demo" ? "Demo" : "Connected workspace"}</span>
          {mode === "demo" && <p className="workspace-notice" role="note">Demo workspace  -  sample data stays in this app and is not synchronized.</p>}
        </div>}
        <BreadcrumbDestinations.Provider value={showNavigation ? items : []}>
          {children}
        </BreadcrumbDestinations.Provider>
      </main>
    </div>
  </div>;
}

export function Layout({children}:{children:ReactNode}){const {ctx,store}=usePortal();const tenant=getTenant(ctx,store);return <PortalShell tenantName={tenant.name} roleLabel={ctx.role==='BUSINESS_OWNER'?'Owner':'Staff'} mode="demo">{children}</PortalShell>;}
