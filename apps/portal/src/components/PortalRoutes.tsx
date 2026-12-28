import { lazy, Suspense, type ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { LuminMark, useSlowStart } from "./PortalStart";
import { PortalBreadcrumbs } from "./PortalBreadcrumbs";
const AvailabilityPage = lazy(() => import("../pages/Availability").then(module => ({ default: module.AvailabilityPage })));
const BookingsPage = lazy(() => import("../pages/Bookings").then(module => ({ default: module.BookingsPage })));
const DemoCalendarPage = lazy(() => import("../pages/platform/DemoCalendar").then(module => ({ default: module.DemoCalendarPage })));
const CheckoutConfigPage = lazy(() => import("../pages/CheckoutConfig").then(module => ({ default: module.CheckoutConfigPage })));
const CustomersPage = lazy(() => import("../pages/Customers").then(module => ({ default: module.CustomersPage })));
const DashboardPage = lazy(() => import("../pages/Dashboard").then(module => ({ default: module.DashboardPage })));
const IntegrationsPage = lazy(() => import("../pages/Integrations").then(module => ({ default: module.IntegrationsPage })));
const MediaLibraryPage = lazy(() => import("../pages/MediaLibrary").then(module => ({ default: module.MediaLibraryPage })));
const ResourcesPage = lazy(() => import("../pages/Resources").then(module => ({ default: module.ResourcesPage })));
const ServiceDetailPage = lazy(() => import("../pages/Services").then(module => ({ default: module.ServiceDetailPage })));
const ServicesPage = lazy(() => import("../pages/Services").then(module => ({ default: module.ServicesPage })));
const ServiceBuilderPage = lazy(() => import("../pages/ServiceBuilder").then(module => ({ default: module.ServiceBuilderPage })));
const SettingsPage = lazy(() => import("../pages/Settings").then(module => ({ default: module.SettingsPage })));
const LeadsPage = lazy(() => import("../pages/platform/Leads").then(module => ({ default: module.LeadsPage })));
const PaymentsPage = lazy(() => import("../pages/platform/Payments").then(module => ({ default: module.PaymentsPage })));
const DocumentsPage = lazy(() => import("../pages/platform/Documents").then(module => ({ default: module.DocumentsPage })));
const CommunicationsPage = lazy(() => import("../pages/platform/Communications").then(module => ({ default: module.CommunicationsPage })));
const PoliciesPage = lazy(() => import("../pages/platform/Policies").then(module => ({ default: module.PoliciesPage })));
const OperatorPage = lazy(() => import("../pages/platform/Operator").then(module => ({ default: module.OperatorPage })));
const AnalyticsPage = lazy(() => import("../pages/platform/Analytics").then(module => ({ default: module.AnalyticsPage })));
const WorkforcePage = lazy(() => import("../pages/platform/Workforce").then(module => ({ default: module.WorkforcePage })));
const DemoBookingJourneyPage = lazy(() => import("../pages/platform/DemoBookingJourneyPage").then(module => ({ default: module.DemoBookingJourneyPage })));

export function UnavailablePage({ title, children }: { title: string; children?: ReactNode }) {
  return <section><h1>{title}</h1><p role="status">This section is not available yet.</p><p>No changes can be made here. Existing bookings and settings are unchanged.</p>{children}</section>;
}

function RouteWait() {
  const slow = useSlowStart(true);
  const home = useLocation().pathname === "/";
  return <>
    <p role="status" className="lumin-route-wait" aria-live="polite">
      <LuminMark loading={!slow} />
      {slow ? "This page is taking longer than expected." : "Loading page…"}
    </p>
    {slow && <Link to={home ? "/bookings" : "/"}>{home ? "Open bookings" : "Return home"}</Link>}
  </>;
}

export function PortalRoutes({ mode, operations, calendar, journey, bookings, bookingDetail, payments, analytics, operator, services, inventory, embed, workers, settings, dashboard, connectedIntegrations, media, canSwitchResources = false }: { mode: "demo" | "connected"; operations?: ReactNode; calendar?: ReactNode; journey?: ReactNode; bookings?: ReactNode; bookingDetail?: ReactNode; payments?: ReactNode; analytics?: ReactNode; operator?: ReactNode; services?: ReactNode; inventory?: ReactNode; embed?: ReactNode; workers?: ReactNode; settings?: ReactNode; dashboard?:ReactNode; connectedIntegrations?:boolean; media?: ReactNode; canSwitchResources?: boolean }) {
  const demo = mode === "demo";
  const location=useLocation();
  const page = (title: string, content: ReactNode) => demo ? content : <UnavailablePage title={title} />;
  const current = location.pathname.replace(/\/+$/, "");
  const resourceSection = current === "/services/resources" || current.startsWith("/services/resources/");
  const switchResources = (demo || Boolean(canSwitchResources && inventory && media)) && (resourceSection || current === "/media");
  return <>
    <PortalBreadcrumbs />
    <Suspense fallback={<RouteWait key={location.pathname} />}>
    {switchResources && <nav className="resource-sections" aria-label="Resource sections">
      <Link aria-current={resourceSection ? "page" : undefined} to="/services/resources">Equipment &amp; inventory</Link>
      <Link aria-current={current === "/media" ? "page" : undefined} to="/media">Media library</Link>
    </nav>}
    <Routes>
    <Route index element={demo ? <DashboardPage /> : dashboard ?? <section><h1>Dashboard</h1><p>Use Bookings to review bookings and requests or Services to manage the connected simple-service catalog. Dashboard metrics are not available yet.</p><p><Link to="/bookings">View bookings</Link> · <Link to="/services">View services</Link></p></section>} />
    <Route path="bookings" element={demo ? <BookingsPage /> : operations ?? bookings} />
    {operations&&<Route path="bookings/legacy" element={bookings}/>}
    <Route path="bookings/:bookingId" element={demo ? <BookingsPage /> : operations ?? (bookingDetail?bookingDetail:<UnavailablePage title="Booking detail" />)} />
    <Route path="calendar" element={calendar??page("Calendar", <DemoCalendarPage />)} />
    <Route path="calendar/availability" element={calendar??page("Availability settings", <AvailabilityPage />)} />
    {calendar&&<Route path="settings/availability" element={calendar} />}
    <Route path="calendar/*" element={<UnavailablePage title="Calendar" />} />
    <Route path="workers" element={workers ?? page("Workforce", <WorkforcePage />)} />
    <Route path="workers/*" element={workers ?? <UnavailablePage title="Workers" />} />
    <Route path="leads" element={operations ?? page("Leads", <LeadsPage />)} />
    <Route path="payments" element={payments ?? page("Payments", <PaymentsPage />)} />
    <Route path="payments/:paymentId" element={payments ?? page("Payment details", <PaymentsPage />)} />
    <Route path="documents" element={<DocumentsPage demo={demo} connected={!demo} />} />
    <Route path="communications" element={page("Communications", <CommunicationsPage />)} />
    <Route path="policies" element={page("Policies & Agreements", <PoliciesPage demo={demo} />)} />
    <Route path="operator" element={operator ?? page("Booking Lumin Operator AI", <OperatorPage />)} />
    <Route path="analytics" element={analytics ?? page("Analytics", <AnalyticsPage />)} />
    <Route path="booking-journey" element={demo?<DemoBookingJourneyPage/>:journey??<UnavailablePage title="Booking Journey"><p>The connected journey editor requires an enabled owner journey service, inventory and calendar. The local example cannot save to this business.</p>{embed&&<Link to="/embed">Open existing booking forms</Link>}</UnavailablePage>} />
    <Route path="customers" element={operations ?? page("Customers", <CustomersPage />)} />
    <Route path="customers/:customerId" element={demo ? <CustomersPage /> : operations ?? <UnavailablePage title="Customer detail" />} />
    <Route path="leads/:leadId" element={demo ? <LeadsPage /> : operations ?? <UnavailablePage title="Lead detail" />} />
    {!demo && inventory ? <Route path="services/*" element={inventory} /> : <>
    <Route path="services" element={demo ? <ServicesPage /> : services} />
    {/* Static destinations must not be mistaken for a service identifier. */}
    <Route path="services/resources" element={page("Resources", <ResourcesPage />)} />
    <Route path="services/templates" element={page("Templates", <Navigate replace to="/services" />)} />
    <Route path="services/new" element={demo ? <ServiceBuilderPage /> : <UnavailablePage title="Create service" />} />
    <Route path="services/:serviceId/edit" element={demo ? <ServiceBuilderPage /> : <UnavailablePage title="Edit service" />} />
    <Route path="services/:serviceId" element={page("Service detail", <ServiceDetailPage />)} />
    </>}
    <Route path="pricing/*" element={demo ? <Navigate replace to="/services/new" /> : <UnavailablePage title="Pricing" />} />
    <Route path="invoices/*" element={<UnavailablePage title="Invoices"><Link to="/documents">Go to documents</Link></UnavailablePage>} />
    <Route path="embed" element={demo ? <CheckoutConfigPage /> : embed ?? <UnavailablePage title="Embed Builder" />} />
    <Route path="embed/legacy" element={<Navigate replace to={{pathname:"/embed",search:location.search||(demo?'':'?view=legacy'),hash:location.hash}} />} />
    <Route path="embed/*" element={<UnavailablePage title="Embed Builder" />} />
    <Route path="media" element={demo?<MediaLibraryPage/>:media??<UnavailablePage title="Media library"><p>Connected file storage, uploads and asset usage are not supported by the current runtime contract.</p></UnavailablePage>} />
    <Route path="integrations" element={!demo&&connectedIntegrations?<Navigate replace to={{pathname:"/settings/integrations",search:location.search,hash:location.hash}}/>:page("Integrations", <IntegrationsPage />)} />
    <Route path="integrations/*" element={<UnavailablePage title="Integrations" />} />
    <Route path="settings" element={demo?<SettingsPage />:settings??<UnavailablePage title="Settings" />} />
    <Route path="settings/business" element={demo?<SettingsPage />:settings??<UnavailablePage title="Business settings" />} />
    <Route path="settings/*" element={!demo&&settings?settings:<UnavailablePage title="Settings" />} />
    <Route path="*" element={<section><h1>Page not found</h1><Link to="/">Return to Dashboard</Link></section>} />
  </Routes></Suspense></>;
}
