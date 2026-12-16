import { Component, useState, useRef, useEffect, type ErrorInfo, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { CommandIcon } from "./components/CommandIcon";
import { ConnectedCommandCenter } from "./connected/ConnectedCommandCenter";
import { NavLink, Route, Routes } from "react-router-dom";
import Audit from "./pages/Audit";
import Bookings from "./pages/Bookings";
import Businesses from "./pages/Businesses";
import BusinessDetail from "./pages/BusinessDetail";
import Economics from "./pages/Economics";
import Health from "./pages/Health";
import Integrations from "./pages/Integrations";
import Overview from "./pages/Overview";
import Permissions from "./pages/Permissions";
import Release from "./pages/Release";
import Subscriptions from "./pages/Subscriptions";
import Support from "./pages/Support";
import Usage from "./pages/Usage";
import { readPublicRuntimeConfig } from "@lumin/runtime-client";

interface ErrorBoundaryState {
  error: Error | null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Aggregate-level logging only; never log tenant or customer payloads.
    console.error("Command Center render error", error.message, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="error-boundary" role="alert">
          <h1>Something went wrong</h1>
          <p>The Command Center hit an unexpected rendering error.</p>
          <button type="button" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const NAV_GROUPS = [
  {
    label: "Platform",
    items: [
      { to: "/", label: "Overview", end: true },
      { to: "/businesses", label: "Businesses", end: false },
      { to: "/bookings", label: "Bookings", end: false },
      { to: "/economics", label: "Economics", end: false },
      { to: "/subscriptions", label: "Subscriptions", end: false },
      { to: "/usage", label: "Usage & limits", end: false },
    ],
  },
  {
    label: "Operations",
    items: [
      { to: "/health", label: "System health", end: false },
      { to: "/integrations", label: "Integrations", end: false },
      { to: "/support", label: "Support", end: false },
      { to: "/audit", label: "Audit & incidents", end: false },
      { to: "/permissions", label: "Permissions", end: false },
      { to: "/release", label: "Release", end: false },
    ],
  },
];

export default function App() {
  let runtime: ReturnType<typeof readPublicRuntimeConfig> | null = null;
  try {
    runtime = readPublicRuntimeConfig(import.meta.env);
  } catch {
    // A bad hosted configuration must never fall back to sample aggregates.
  }
  if (runtime?.mode === "supabase") {
    return <ErrorBoundary><ConnectedCommandCenter config={{
      url: runtime.supabaseUrl,
      publishableKey: runtime.supabasePublishableKey,
      tenantId: "",
      allowMembershipDiscovery: true,
    }} /></ErrorBoundary>;
  }
  const explicitDemo = runtime?.environment === "demo" && runtime.mode === "demo"
    && import.meta.env.VITE_RUNTIME_ENV === "demo"
    && import.meta.env.VITE_RUNTIME_MODE === "demo";
  if (!explicitDemo) {
    return <main className="content" role="alert">
      <h1>Command Center unavailable</h1>
      <p>Connected staging configuration is missing or invalid. No platform activity is shown.</p>
    </main>;
  }
  return <ErrorBoundary><DemoWorkspace /></ErrorBoundary>;
}

function DemoWorkspace() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setOpen(false);
    main.current?.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
  }, [pathname]);
  // The sticky sample-data banner wraps to a different height at each width and
  // text size. Its measured height goes on the page content as --demo-bar-h, so
  // focus and in-page links inside the content stop below the banner
  // (journey.css, .demo-content).
  useEffect(() => {
    const bar = banner.current;
    const content = main.current;
    if (!bar || !content) return;
    const update = () =>
      content.style.setProperty("--demo-bar-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    update();
    // Not available in every environment (jsdom under test, for example).
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  return (
      <div className="shell" onKeyDown={event => {
        if (event.key === 'Escape' && open) { setOpen(false); toggle.current?.focus(); }
      }}>
        <aside className="sidebar">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 32 32" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round"><path d="M8 6v18h17M15 6v11h10M22 6v4h3" /></svg>
            </span>
            <div>
              <span className="brand-name">LUMIN</span>
              <span className="brand-sub">Command Center</span>
            </div>
            <button type="button" ref={toggle} className="menu-toggle" aria-expanded={open} aria-controls="staff-nav" aria-label="Navigation menu" onClick={() => setOpen(!open)}><CommandIcon name={open ? 'close' : 'menu'} /></button>
          </div>
          <nav id="staff-nav" className={open ? 'expanded' : ''} aria-label="Primary">
            {NAV_GROUPS.map((group) => (
              <div className="nav-group" key={group.label}>
                <p className="nav-group-label">{group.label}</p>
                <ul className="nav-list">
                  {group.items.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.end}
                        className={({ isActive }) => `nav-link ${isActive ? "is-active" : ""}`}
                        onClick={() => {
                          // Closing the phone menu hides the link that holds focus. When the
                          // path does not change (the current page, or only its query), the
                          // route effect below never runs, so move focus to the page here.
                          if (open) main.current?.focus({ preventScroll: true });
                          setOpen(false);
                        }}
                      >
                        <CommandIcon name={item.to} />{item.label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <footer className="sidebar-footer">
            <span className="pill pill-muted">DEMO · SAMPLE DATA</span>
            <p>These figures are examples, not business activity.</p>
          </footer>
        </aside>
        <main className="content demo-content" tabIndex={-1} ref={main}>
          <div className="scope-bar demo-scope-bar" ref={banner}><span><CommandIcon name="/permissions" /> Platform administration</span><span role="status">DEMO · SAMPLE DATA — not connected to business records.</span></div>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/businesses" element={<Businesses />} />
            <Route path="/businesses/:businessId" element={<BusinessDetail />} />
            <Route path="/bookings" element={<Bookings />} />
            <Route path="/economics" element={<Economics />} />
            <Route path="/subscriptions" element={<Subscriptions />} />
            <Route path="/usage" element={<Usage />} />
            <Route path="/health" element={<Health />} />
            <Route path="/integrations" element={<Integrations />} />
            <Route path="/support" element={<Support />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="/permissions" element={<Permissions />} />
            <Route path="/release" element={<Release />} />
            <Route
              path="*"
              element={
                <section className="page-header">
                  <h1>Not found</h1>
                  <p className="page-subtitle">That page does not exist in the Command Center.</p>
                </section>
              }
            />
          </Routes>
        </main>
      </div>
  );
}
