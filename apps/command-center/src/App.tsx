import { Component, type ErrorInfo, type ReactNode } from "react";
import { ConnectedCommandCenter } from "./connected/ConnectedCommandCenter";
import { CommandBar } from "./components/CommandBar";
import { NavLink, Route, Routes } from "react-router-dom";
import Bookings from "./pages/Bookings";
import Businesses from "./pages/Businesses";
import Economics from "./pages/Economics";
import Health from "./pages/Health";
import Overview from "./pages/Overview";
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

const NAV_ITEMS = [
  { to: "/", label: "Overview", end: true },
  { to: "/businesses", label: "Businesses", end: false },
  { to: "/bookings", label: "Bookings", end: false },
  { to: "/economics", label: "Economics", end: false },
  { to: "/health", label: "Health", end: false },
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
    return <div className="shell"><CommandBar /><main className="gate-panel" role="alert">
      <h1>Command Center unavailable</h1>
      <p>Connected staging configuration is missing or invalid. No platform activity is shown.</p>
    </main></div>;
  }
  return (
    <ErrorBoundary>
      <div className="shell">
        <a className="skip-link" href="#main-content">Skip to content</a>
        <CommandBar navigation={
          <nav aria-label="Primary">
            <ul className="nav-list">
              {NAV_ITEMS.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => `nav-link ${isActive ? "is-active" : ""}`}
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        } status={<span className="environment" role="status">DEMO · SAMPLE DATA<span className="sr-only"> — not connected to business records.</span></span>} />
        <main className="content" id="main-content" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/businesses" element={<Businesses />} />
            <Route path="/bookings" element={<Bookings />} />
            <Route path="/economics" element={<Economics />} />
            <Route path="/health" element={<Health />} />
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
    </ErrorBoundary>
  );
}
