/// <reference types="vite/client" />
import { Component, lazy, Suspense } from "react";
const FlowPortal = lazy(() => import("./flows/FlowPortal").then(module => ({ default: module.FlowPortal })));
const ModeOwnerPortal = lazy(() => import("./flows/ModeOwnerPortal").then(module => ({ default: module.ModeOwnerPortal })));
const ConnectedPortal = lazy(() => import("./connected/ConnectedPortal").then(module => ({ default: module.ConnectedPortal })));
import type { ReactNode } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { CustomerEmbedPage } from "./pages/CustomerEmbed";
import { LegacyRedirects } from "./components/LegacyRedirects";
import { DemoPortal } from "./demo-onboarding/DemoPortal";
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
const EditorPreview = import.meta.env.DEV ? lazy(() => import("./EditorPreview")) : null;

// A separate, explicit sandbox path keeps the owner's browser drafts and
// the sample-data Portal apart. Never select a demo for a configured runtime.
function isEditorDemo() {
  return import.meta.env.DEV && !import.meta.env.VITE_RUNTIME_ENV && !import.meta.env.VITE_RUNTIME_MODE
    && import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS !== "true" && import.meta.env.VITE_FLOW_LOCAL_HARNESS !== "true"
    && window.location.hostname.endsWith(".imported.base44-preview.app")
    && /^\/portal-preview(?:\/|$)/.test(window.location.pathname);
}

/** Shared route context; mode determines data access, never a fallback to demo. */
export function PortalApplication() {
  let runtime: ReturnType<typeof readPublicRuntimeConfig>;
  try { runtime = readPublicRuntimeConfig(import.meta.env); }
  catch { return <main className="error-screen" role="alert"><h1>Portal unavailable</h1><p>Connected configuration is invalid. No business activity is shown.</p></main>; }
  const explicitDemo = runtime.environment === "demo" && runtime.mode === "demo"
    && import.meta.env.VITE_RUNTIME_ENV === "demo" && import.meta.env.VITE_RUNTIME_MODE === "demo";
  if (!explicitDemo && runtime.mode !== "supabase" && import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS !== "true" && import.meta.env.VITE_FLOW_LOCAL_HARNESS !== "true") {
    if (isEditorDemo()) return <><LegacyRedirects /><DemoWorkspace preview /></>;
    if (import.meta.env.DEV && EditorPreview && window.location.hostname.endsWith(".imported.base44-preview.app"))
      return <EditorPreview />;
    return <main className="error-screen" role="alert"><h1>Portal unavailable</h1><p>Connected configuration is missing. No business activity is shown.</p></main>;
  }
  return <><LegacyRedirects />{import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS === "true" ? <ModeOwnerPortal ownerApiUrl={import.meta.env.VITE_MODE_OWNER_API_URL ?? ""} draftApiUrl={import.meta.env.VITE_MODE_OWNER_DRAFT_API_URL ?? ""} /> : import.meta.env.VITE_FLOW_LOCAL_HARNESS === "true" ? <FlowPortal apiUrl={runtime.flowApiOrigin ?? ""} /> : runtime.mode === "supabase" ?
    <ConnectedPortal config={{
      url: runtime.supabaseUrl,
      publishableKey: runtime.supabasePublishableKey,
      tenantId: runtime.tenantId,
      bookingApiOrigin: runtime.flowApiOrigin,
    }} staging={runtime.environment === 'staging'} /> : <DemoWorkspace />}</>;
}

function DemoWorkspace({ preview = false }: { preview?: boolean }) {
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
  return <DemoPortal preview={preview} />;
}

export function App() {
  return <ErrorBoundary><BrowserRouter basename={isEditorDemo() ? "/portal-preview" : import.meta.env.BASE_URL}><PortalModeLoading><PortalApplication /></PortalModeLoading></BrowserRouter></ErrorBoundary>;
}
