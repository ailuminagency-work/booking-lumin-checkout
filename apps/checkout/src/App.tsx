import { HostedFlow } from "./flows/HostedFlow";
import { useStagingInstallEscape } from "./staging-install-escape";
import { Component, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { STEP_LABELS, visibleStepsFor, WizardControls } from "./components/WizardControls";
import { branding, getService } from "./config/demoTenant";
import { CheckoutProvider, useCheckout } from "./state/checkout";
import { readPublicRuntimeConfig } from "@lumin/runtime-client";
import { Configurator } from "./steps/Configurator";
import { Confirmation } from "./steps/Confirmation";
import { CustomerForm } from "./steps/CustomerForm";
import { Payment } from "./steps/Payment";
import { ServicePicker } from "./steps/ServicePicker";
import { SlotPicker } from "./steps/SlotPicker";
import { Summary } from "./steps/Summary";
import { adoptSharedEmbedCatalog, loadSharedEmbedCatalog } from "../../portal/src/demo-embed/catalog";
import { CustomerEmbedFlow } from "../../portal/src/demo-embed/CustomerEmbedFlow";

const HostedOwnerJourney = lazy(() => import("./flows/HostedOwnerJourney"));
const HostedDetailingFlow = lazy(() => import("./flows/HostedDetailingFlow").then(module => ({ default: module.HostedDetailingFlow })));
const HostedDetailingFulfillmentFlow = lazy(() => import("./flows/HostedDetailingFulfillmentFlow").then(module => ({ default: module.HostedDetailingFulfillmentFlow })));
const HostedRentalHoldReference = lazy(() => import("./flows/HostedRentalHoldReference").then(module => ({ default: module.HostedRentalHoldReference })));
const HostedJourneyCustomerFieldFlow = lazy(() => import("./flows/HostedJourneyCustomerFieldFlow").then(module => ({ default: module.HostedJourneyCustomerFieldFlow })));
const HostedJourneyFlow = lazy(() => import("./flows/HostedJourneyFlow").then(module => ({ default: module.HostedJourneyFlow })));
const ConnectedCheckout = lazy(() => import("./connected/ConnectedCheckout").then(module => ({ default: module.ConnectedCheckout })));
// Keep malformed paths within the published-link error boundary.
const publishedRoutePrefix = /^\/*(?:flow|journey\/+flow|journey-fields|detailing|rental)(?:\/|$)/;

// A missing route chunk says nothing about an earlier booking or payment attempt.
class RouteLoadingBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render(): ReactNode {
    if (this.state.failed) return <main className="checkout-card" role="alert">
      <h1>Checkout could not be loaded</h1>
      <p>Booking and payment status have not been checked. If you already submitted a request, contact the business with your booking reference before starting another booking.</p>
    </main>;
    return this.props.children;
  }
}

function RouteLoading() {
  return <main className="checkout-card" aria-busy="true"><p role="status">Loading checkout…</p></main>;
}

function StepBody() {
  const { state } = useCheckout();
  switch (state.step) {
    case "service":
      return <ServicePicker />;
    case "configure":
      return <Configurator />;
    case "summary":
      return <Summary />;
    case "slot":
      return <SlotPicker />;
    case "customer":
      return <CustomerForm />;
    case "payment":
      return <Payment />;
    case "confirmation":
      return <Confirmation />;
    default:
      return null;
  }
}

function Shell() {
  const { state } = useCheckout();
  const service = getService(state.selection?.serviceId);
  const steps = visibleStepsFor(service);
  const activeIndex = steps.indexOf(state.step);
  const shell = useRef<HTMLElement>(null);
  const previousStep = useRef(state.step);

  useEffect(() => {
    if (previousStep.current === state.step) return;
    previousStep.current = state.step;
    const heading = shell.current?.querySelector<HTMLElement>("h2");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    shell.current?.scrollIntoView?.({ block: "start" });
  }, [state.step]);

  return (
    <main className="checkout-card checkout-shell demo-wizard" ref={shell}>
      <header className="checkout-header">
        <span className="logo" aria-hidden="true">
          {branding.logoText}
        </span>
        <div className="customer-brand-copy">
          <p>Online reservations</p>
          <h1>{branding.businessName}</h1>
        </div>
        <span className="customer-preview-label">Demo checkout</span>
      </header>

      <nav aria-label="Checkout progress">
        <ol className="progress">
          {steps.map((step, i) => (
            <li
              key={step}
              aria-current={step === state.step ? "step" : undefined}
              className={i < activeIndex ? "done" : ""}
            >
              {STEP_LABELS[step]}
            </li>
          ))}
        </ol>
      </nav>

      {state.stepMessage && state.stepMessage.step === state.step && (
        <p className="step-message" role="alert">
          {state.stepMessage.text}
        </p>
      )}

      <StepBody />
      <WizardControls />
    </main>
  );
}

export function HostedInstallationFlow(props:{installationId:string;apiUrl:string;localHarness?:boolean}) {
  useStagingInstallEscape();
  const [detailing,setDetailing]=useState(false);
  const unsupported=useCallback(()=>setDetailing(true),[]);
  return detailing ? <RouteLoadingBoundary><Suspense fallback={<RouteLoading />}><HostedDetailingFlow {...props}/></Suspense></RouteLoadingBoundary> : <HostedFlow {...props} onUnsupportedConfig={unsupported}/>;
}

// The return tab has no booking identity. Never infer a payment outcome from
// provider query parameters or mount a checkout session at this address.
function PayPalReturn() {
  const [manual, setManual] = useState(false);
  useLayoutEffect(() => {
    try { window.history.replaceState(null, "", "/journey-paypal/return"); }
    catch { /* A restricted browser still gets the same inert return screen. */ }
  }, []);
  return <main className="checkout-card">
    <h1>Return to your booking</h1>
    <p>Close this tab and select <strong>Check status</strong> in your original booking tab.</p>
    <p>To leave before confirming payment, select <strong>Change selection</strong> there.</p>
    <button type="button" className="btn primary" onClick={() => {
      setManual(true);
      try { window.close(); } catch { /* Show the manual close instructions. */ }
    }}>Close this tab</button>
    {manual && <p role="status">If this tab stays open, close it using your browser.</p>}
  </main>;
}

export default function App() {
  if (/^\/journey-paypal(?:\/|$)/.test(location.pathname)) return <PayPalReturn />;
  let runtime: ReturnType<typeof readPublicRuntimeConfig>;
  try { runtime = readPublicRuntimeConfig(import.meta.env); }
  catch { return <main className="checkout-card" role="alert"><h1>Checkout unavailable</h1><p>Booking configuration is invalid. Ask the business for its current booking link.</p></main>; }
  const { pathname } = location;
  const base = import.meta.env.BASE_URL;
  const checkoutAlias = pathname.replace(/^\/checkout\//, "");
  const basePath = pathname.startsWith(base) ? pathname.slice(base.length) : pathname.replace(/^\//, "");
  const relativePath = checkoutAlias !== pathname && publishedRoutePrefix.test(checkoutAlias)
    ? checkoutAlias
    : basePath;
  const hostedMatch = /^flow\/([^/]+)\/?$/.exec(relativePath);
  if(relativePath==='journey/installation'||relativePath.startsWith('journey/installation/')){
    const installation=/^journey\/installation\/([0-9a-f-]{36})\/?$/.exec(relativePath)?.[1];
    if(!installation||runtime.environment!=='staging'||runtime.mode!=='supabase'||!runtime.flowApiOrigin||
       import.meta.env.VITE_OWNER_JOURNEY_STAGING!=='true')
      return <main className="checkout-card" role="alert"><h1>Booking form unavailable</h1></main>;
    return <ErrorBoundary><RouteLoadingBoundary><Suspense fallback={<RouteLoading/>}>
      <HostedOwnerJourney key={installation} installationId={installation} apiOrigin={runtime.flowApiOrigin}/>
    </Suspense></RouteLoadingBoundary></ErrorBoundary>;
  }
  const journeyMatch = /^journey\/flow\/([^/]+)\/?$/.exec(relativePath);
  const customerFieldsMatch = /^journey-fields\/flow\/([^/]+)\/?$/.exec(relativePath);
  const detailingMatch = /^detailing\/flow\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/.exec(relativePath);
  const rentalMatch = /^rental\/flow\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/.exec(relativePath);
  if (rentalMatch && runtime.environment === "staging" && runtime.mode === "supabase")
    return <ErrorBoundary><RouteLoadingBoundary><Suspense fallback={<RouteLoading />}><HostedRentalHoldReference key={rentalMatch[1]!+runtime.flowApiOrigin}
      installationId={rentalMatch[1]!} apiOrigin={runtime.flowApiOrigin ?? ""}/></Suspense></RouteLoadingBoundary></ErrorBoundary>;
  if (detailingMatch) return <ErrorBoundary><RouteLoadingBoundary><Suspense fallback={<RouteLoading />}><HostedDetailingFulfillmentFlow installationId={detailingMatch[1]!} apiUrl={runtime.flowApiOrigin ?? ""} localHarness={import.meta.env.VITE_FLOW_LOCAL_HARNESS === "true"} /></Suspense></RouteLoadingBoundary></ErrorBoundary>;
  if (customerFieldsMatch) return <ErrorBoundary><RouteLoadingBoundary><Suspense fallback={<RouteLoading />}><HostedJourneyCustomerFieldFlow key={customerFieldsMatch[1]!+runtime.flowApiOrigin} installationId={customerFieldsMatch[1]!} config={runtime} /></Suspense></RouteLoadingBoundary></ErrorBoundary>;
  if (relativePath === "journey-fields" || relativePath.startsWith("journey-fields/")) return <main className="checkout-card" role="alert"><h1>Published form preview unavailable</h1><p>This staging presentation URL is invalid. Booking and payment status have not been checked.</p></main>;
  if (journeyMatch) return <ErrorBoundary><RouteLoadingBoundary><Suspense fallback={<RouteLoading />}><HostedJourneyFlow key={journeyMatch[1]!+runtime.flowApiOrigin} installationId={journeyMatch[1]!} config={runtime} /></Suspense></RouteLoadingBoundary></ErrorBoundary>;
  if (hostedMatch) return <ErrorBoundary><HostedInstallationFlow key={hostedMatch[1]!+runtime.flowApiOrigin} installationId={hostedMatch[1]!} apiUrl={runtime.flowApiOrigin ?? ""} localHarness={import.meta.env.VITE_FLOW_LOCAL_HARNESS === "true"} /></ErrorBoundary>;
  if (publishedRoutePrefix.test(relativePath)) return <main className="checkout-card">
    <div role="alert">
      <h1>Booking link unavailable</h1>
      <p>This booking link is invalid. Ask the business for its current booking link.</p>
    </div>
  </main>;
  if (runtime.mode === "supabase") {
    return <ErrorBoundary><RouteLoadingBoundary><Suspense fallback={<RouteLoading />}><ConnectedCheckout config={{
      url: runtime.supabaseUrl,
      publishableKey: runtime.supabasePublishableKey,
      tenantId: runtime.tenantId,
    }} /></Suspense></RouteLoadingBoundary></ErrorBoundary>;
  }
  const explicitDemo = runtime.environment === "demo" && runtime.mode === "demo"
    && import.meta.env.VITE_RUNTIME_ENV === "demo" && import.meta.env.VITE_RUNTIME_MODE === "demo";
  if (!explicitDemo) return <main className="checkout-card" role="alert"><h1>Checkout unavailable</h1><p>Connected booking configuration is missing. Ask the business for its current booking link.</p></main>;
  // A saved Services & Pricing catalog is shared from the portal. Without it,
  // the existing demo wizard stays available.
  return <DemoCheckoutEntry />;
}

function DemoCheckoutEntry() {
  const remoteShare = import.meta.env.MODE !== "test";
  const [ready, setReady] = useState(!remoteShare);
  const [saved, setSaved] = useState(() => (remoteShare ? false : adoptSharedEmbedCatalog()));

  useEffect(() => {
    if (!remoteShare) return;
    let cancelled = false;
    void loadSharedEmbedCatalog().then((hasCatalog) => {
      if (cancelled) return;
      setSaved(hasCatalog);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [remoteShare]);

  if (!ready) {
    return (
      <main className="checkout-card">
        <p>Loading booking…</p>
      </main>
    );
  }
  if (saved) {
    const serviceId = new URLSearchParams(location.search).get("service") ?? undefined;
    return (
      <ErrorBoundary>
        <CustomerEmbedFlow serviceId={serviceId} />
      </ErrorBoundary>
    );
  }
  // White-label: branding flows in via CSS custom properties, so swapping
  // the tenant config restyles the whole checkout.
  const brandStyle = { "--accent": branding.accentColor } as CSSProperties;
  return (
    <ErrorBoundary>
      <CheckoutProvider>
        <div className="checkout-root" style={brandStyle}>
          <Shell />
        </div>
      </CheckoutProvider>
    </ErrorBoundary>
  );
}
