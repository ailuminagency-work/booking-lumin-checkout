/// <reference types="vite/client" />
import { Component, lazy, Suspense, useEffect } from "react";
const FlowPortal = lazy(() => import("./flows/FlowPortal").then(module => ({ default: module.FlowPortal })));
const ModeOwnerPortal = lazy(() => import("./flows/ModeOwnerPortal").then(module => ({ default: module.ModeOwnerPortal })));
const ConnectedPortal = lazy(() => import("./connected/ConnectedPortal").then(module => ({ default: module.ConnectedPortal })));
import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { PortalStart } from "./components/PortalStart";
import { CustomerEmbedPage } from "./pages/CustomerEmbed";
import { LegacyRedirects } from "./components/LegacyRedirects";
import { DemoPortal } from "./demo-onboarding/DemoPortal";
import { readPublicRuntimeConfig } from "@lumin/runtime-client";
import { isBase44Staging, needsPortalHandoff, portalDestination } from "./base44-staging";

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(): void {
    // Boundary-owned code only: errors and component stacks may contain private data.
    console.error("PORTAL_RENDER_ERROR");
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="error-screen" role="alert">
          <h1>Something went wrong</h1>
          <p>The portal could not display this page. This does not tell us whether your last action was saved.</p>
          <p>Reload the portal, then open the selected booking and check its current details before retrying any action. Reloading does not cancel or repeat your last action.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload portal
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function PortalModeLoading({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PortalStart label="Loading portal…" />}>{children}</Suspense>;
}

// Opt-in only: this standalone development entry never handles connected sessions.
function VisualPreviewLink() {
  if (!import.meta.env.DEV || import.meta.env.VITE_RUNTIME_ENV || import.meta.env.VITE_RUNTIME_MODE) return null;
  return <a className="visual-preview-link" href={`${import.meta.env.BASE_URL}visual.html`}>Explore visual preview · sample data</a>;
}

// An embedded editor cannot initiate Google login or frame the private portal.
// A top-level alias replaces itself so Back never bounces between two logins.
function OwnerPortalEntry({path}: {path: string}) {
  const destination = portalDestination(path);
  useEffect(() => {
    if (window.top === window.self) window.location.replace(destination);
  }, [destination]);
  return <main className="lumin-start"><strong>Booking Lumin</strong>
    <a className="btn btn-primary" href={destination} target="_blank" rel="noopener noreferrer">Open business portal ↗</a>
    <VisualPreviewLink />
  </main>;
}

/** Shared route context; mode determines data access, never a fallback to demo. */
export function PortalApplication() {
  const location = useLocation();
  const preview = import.meta.env.DEV && isBase44Staging(window.location.origin);
  if (preview) return <OwnerPortalEntry path={location.pathname} />;
  let runtime: ReturnType<typeof readPublicRuntimeConfig>;
  try { runtime = readPublicRuntimeConfig(import.meta.env); }
  catch { return <main className="error-screen" role="alert"><h1>Portal unavailable</h1><p>Connected configuration is invalid. No business activity is shown.</p></main>; }
  const explicitDemo = runtime.environment === "demo" && runtime.mode === "demo"
    && import.meta.env.VITE_RUNTIME_ENV === "demo" && import.meta.env.VITE_RUNTIME_MODE === "demo";
  if (!explicitDemo && runtime.mode !== "supabase" && import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS !== "true" && import.meta.env.VITE_FLOW_LOCAL_HARNESS !== "true") {
    return <main className="error-screen" role="alert"><h1>Portal unavailable</h1><p>Connected configuration is missing. No business activity is shown.</p><VisualPreviewLink /></main>;
  }
  if (runtime.mode === 'supabase' && needsPortalHandoff(window.location.origin, runtime.environment, runtime.supabaseUrl)) {
    return <OwnerPortalEntry path={location.pathname} />;
  }
  return <><LegacyRedirects />{import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS === "true" ? <ModeOwnerPortal ownerApiUrl={import.meta.env.VITE_MODE_OWNER_API_URL ?? ""} draftApiUrl={import.meta.env.VITE_MODE_OWNER_DRAFT_API_URL ?? ""} /> : import.meta.env.VITE_FLOW_LOCAL_HARNESS === "true" ? <FlowPortal apiUrl={runtime.flowApiOrigin ?? ""} /> : runtime.mode === "supabase" ?
    <ConnectedPortal config={{
      url: runtime.supabaseUrl,
      publishableKey: runtime.supabasePublishableKey,
      tenantId: runtime.tenantId,
      bookingApiOrigin: runtime.flowApiOrigin,
    }} staging={runtime.environment === 'staging'} /> : <DemoWorkspace />}</>;
}

function DemoWorkspace() {
  const location = useLocation();
  const path = location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/book" || path.startsWith("/book/")) {
    return (
      <Routes>
        <Route path="/book" element={<CustomerEmbedPage />} />
        <Route path="/book/:serviceId" element={<CustomerEmbedPage />} />
      </Routes>
    );
  }
  return <DemoPortal />;
}

export function App() {
  return <ErrorBoundary><BrowserRouter basename={import.meta.env.BASE_URL}><PortalModeLoading><PortalApplication /></PortalModeLoading></BrowserRouter></ErrorBoundary>;
}
