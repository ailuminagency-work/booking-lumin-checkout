/// <reference types="vite/client" />
import { Component, lazy, Suspense } from "react";
const FlowPortal = lazy(() => import("./flows/FlowPortal").then(module => ({ default: module.FlowPortal })));
const ModeOwnerPortal = lazy(() => import("./flows/ModeOwnerPortal").then(module => ({ default: module.ModeOwnerPortal })));
const ConnectedPortal = lazy(() => import("./connected/ConnectedPortal").then(module => ({ default: module.ConnectedPortal })));
import type { ReactNode } from "react";
import { BrowserRouter, Link, useLocation } from "react-router-dom";
import { Layout } from "./components/Layout";
import { PortalProvider } from "./components/PortalProvider";
import { LegacyRedirects } from "./components/LegacyRedirects";
import { PortalRoutes } from "./components/PortalRoutes";
import { readPublicRuntimeConfig } from "@lumin/runtime-client";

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
  return <Suspense fallback={<p role="status" aria-live="polite">Loading portal…</p>}>{children}</Suspense>;
}

// Explicit preview inside the development editor. Never start PortalProvider,
// a guest session or a merchant client from an unconfigured environment.
const JourneyDesignPreview = lazy(() => import("./pages/platform/BookingJourneyComposer")
  .then(module => ({ default: module.BookingJourneyComposerPage })));

function EditorJourneyEntry() {
  const { pathname } = useLocation();
  if (pathname === "/booking-journey" || pathname === "/booking-journey/") {
    return <div className="booking-studio"><main className="content" id="main-content"
      style={{width:"100%",minWidth:0,maxWidth:1500,margin:"0 auto",boxSizing:"border-box",padding:"clamp(8px,2vw,32px)"}}>
      <JourneyDesignPreview />
    </main></div>;
  }
  return <main className="booking-studio" style={{minHeight:"100vh",padding:"clamp(16px,5vw,72px)"}}>
    <section style={{maxWidth:620,margin:"0 auto",padding:"clamp(20px,4vw,42px)",background:"white",borderRadius:20}}>
      <p style={{color:"#5030c5",fontWeight:650}}>Booking Lumin · Local preview</p>
      <h1>Booking Journey</h1>
      <p>Try the workflow map, add photos and preview three calendar layouts.</p>
      <Link to="/booking-journey" style={{display:"inline-flex",alignItems:"center",minHeight:46,padding:"0 18px",
        background:"#5b3df5",color:"white",borderRadius:12,fontWeight:600,textDecoration:"none",marginBlock:"10px"}}>
        Open Booking Journey
      </Link>
      <p>Business data is disconnected. This preview cannot reserve a time, take payments or publish changes.</p>
    </section>
  </main>;
}

/** Shared route context; mode determines data access, never a fallback to demo. */
export function PortalApplication() {
  let runtime: ReturnType<typeof readPublicRuntimeConfig>;
  try { runtime = readPublicRuntimeConfig(import.meta.env); }
  catch { return <main className="error-screen" role="alert"><h1>Portal unavailable</h1><p>Connected configuration is invalid. No business activity is shown.</p></main>; }
  const explicitDemo = runtime.environment === "demo" && runtime.mode === "demo"
    && import.meta.env.VITE_RUNTIME_ENV === "demo" && import.meta.env.VITE_RUNTIME_MODE === "demo";
  if (!explicitDemo && runtime.mode !== "supabase" && import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS !== "true" && import.meta.env.VITE_FLOW_LOCAL_HARNESS !== "true") {
    if (import.meta.env.DEV && window.location.hostname.endsWith(".imported.base44-preview.app"))
      return <EditorJourneyEntry />;
    return <main className="error-screen" role="alert"><h1>Portal unavailable</h1><p>Connected configuration is missing. No business activity is shown.</p></main>;
  }
  return <><LegacyRedirects />{import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS === "true" ? <ModeOwnerPortal ownerApiUrl={import.meta.env.VITE_MODE_OWNER_API_URL ?? ""} draftApiUrl={import.meta.env.VITE_MODE_OWNER_DRAFT_API_URL ?? ""} /> : import.meta.env.VITE_FLOW_LOCAL_HARNESS === "true" ? <FlowPortal apiUrl={runtime.flowApiOrigin ?? ""} /> : runtime.mode === "supabase" ?
    <ConnectedPortal config={{
      url: runtime.supabaseUrl,
      publishableKey: runtime.supabasePublishableKey,
      tenantId: runtime.tenantId,
      bookingApiOrigin: runtime.flowApiOrigin,
    }} staging={runtime.environment === 'staging'} /> : <PortalProvider><Layout><PortalRoutes mode="demo" /></Layout></PortalProvider>}</>;
}

export function App() {
  return <ErrorBoundary><BrowserRouter basename={import.meta.env.BASE_URL}><PortalModeLoading><PortalApplication /></PortalModeLoading></BrowserRouter></ErrorBoundary>;
}
