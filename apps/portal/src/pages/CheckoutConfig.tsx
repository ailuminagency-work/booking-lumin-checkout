import { Link, useSearchParams } from "react-router-dom";
import { useEffect, useState } from "react";
import { createWorkflowEngine } from "@lumin/workflow";
import { usePortal } from "../components/PortalProvider";
import { PageHeader } from "../components/ui";
import {
  getCheckoutSettings,
  getService,
  getTenant,
  listServices,
  updateCheckoutSettings,
} from "../data/api";
import { PREVIEW_QUESTION_ID, PREVIEW_SERVICE_ID, previewFlow } from "../data/workflows";
import { getSavedEmbedService, localDay, syncEmbedCatalogFromStore } from "../demo-embed/catalog";
import { BookingEmbedCard, BookingEmbedFrame } from "../demo-embed/BookingEmbedCard";
import "../demo-embed/booking-embed.css";

const workflowEngine = createWorkflowEngine();

export function CheckoutConfigPage() {
  const { ctx, store } = usePortal();
  const settings = getCheckoutSettings(ctx, store);
  const tenant = getTenant(ctx, store);
  const [params, setParams] = useSearchParams();
  const requested = params.get("service") ?? "";
  const active = listServices(ctx, store).filter(service => service.active);
  const [previewTick, setPreviewTick] = useState(0);
  useEffect(() => {
    syncEmbedCatalogFromStore(ctx, store);
    setPreviewTick((tick) => tick + 1);
  }, [ctx, store]);
  const candidate = getSavedEmbedService(requested || undefined);
  const saved = candidate && active.some(service => service.id === candidate.id) ? candidate : null;
  function chooseService(id: string) {
    const next = new URLSearchParams(params);
    if (id) next.set("service", id);
    else next.delete("service");
    setParams(next);
  }
  const previewDate = localDay(saved?.timezone ?? tenant.timezone);
  useEffect(() => {
    const refresh = () => setPreviewTick((tick) => tick + 1);
    const timer = window.setInterval(refresh, 1000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  void previewTick;
  const basePath = import.meta.env.BASE_URL || "/";
  const bookPath = `${basePath.endsWith("/") ? basePath : `${basePath}/`}book`;
  const baseUrl = typeof window !== "undefined" ? new URL(bookPath, window.location.origin).href : bookPath;
  const formUrl = saved ? baseUrl + "/" + encodeURIComponent(saved.id) : "";
  const embedPath = requested ? formUrl : baseUrl;

  // Workflow preview: the conditional question flow a customer would see.
  const previewService = getService(ctx, PREVIEW_SERVICE_ID, store);
  const previewQuestion = previewService?.questions.find((q) => q.id === PREVIEW_QUESTION_ID) ?? null;
  const [sampleChoice, setSampleChoice] = useState<string | null>(null);
  const previewAnswers = sampleChoice ? { [PREVIEW_QUESTION_ID]: sampleChoice } : {};
  const flowState = workflowEngine.nextState(previewFlow, previewAnswers);

  return (
    <div>
      <PageHeader
        title="Embed Builder"
        subtitle="Preview a service and open its booking form. Demo bookings stay in this browser."
      >
        {saved && <a className="btn btn-primary" href={formUrl}>Open booking form</a>}
      </PageHeader>
      <section className="panel" aria-label="Choose a booking form">
        {active.length > 0 && <label className="field">Booking service
          <select value={saved?.id ?? ""} onChange={e => chooseService(e.target.value)}>
            {!saved && <option value="">Choose an active service</option>}
            {active.map(service => <option value={service.id} key={service.id}>{service.name}</option>)}
          </select>
        </label>}
        {saved ? <p className="owner-shortcuts">
          <Link to={"/services/" + saved.id + "/edit"}>Edit service</Link>
          <Link to={"/booking-journey?service=" + saved.id}>Edit booking journey</Link>
          <Link to={"/calendar/availability?serviceId=" + saved.id}>Review availability</Link>
        </p> : <>
          {requested && <p role="alert">This service is unavailable in the active catalog.</p>}
          <Link to="/services">Review services</Link> · <Link to="/services/new">Create a service</Link>
        </>}
      </section>

      <div className="checkout-config-grid">
        <section className="panel" aria-label="Branding">
          <div className="panel-header">
            <h2>Branding</h2>
          </div>
          <div className="form-stack">
            <label className="field">
              <span>Business name</span>
              <input
                type="text"
                value={settings.businessName}
                onChange={(e) => updateCheckoutSettings(ctx, { businessName: e.target.value }, store)}
              />
            </label>
            <label className="field">
              <span>Logo text</span>
              <input
                type="text"
                maxLength={3}
                value={settings.logoText}
                onChange={(e) => updateCheckoutSettings(ctx, { logoText: e.target.value.toUpperCase() }, store)}
              />
            </label>
            <label className="field">
              <span>Accent color</span>
              <span className="color-row">
                <input
                  type="color"
                  value={settings.accentColor}
                  onChange={(e) => updateCheckoutSettings(ctx, { accentColor: e.target.value }, store)}
                  aria-label="Accent color"
                />
                <code>{settings.accentColor}</code>
              </span>
            </label>
          </div>
        </section>

        <section className="panel" aria-label="Checkout preview">
          <div className="panel-header">
            <h2>Live preview</h2>
          </div>
          <p className="muted">Read-only card. Open the booking form to choose options and schedule a time.</p>
          <div data-testid="checkout-preview">
            {saved ? (
              <div className="be-stage">
                <BookingEmbedFrame step={1}>
                  <BookingEmbedCard key={saved.id} service={saved} date={previewDate} interactive={false} actionLabel="Book now" />
                </BookingEmbedFrame>
              </div>
            ) : (
              <p className="muted">Select an active service to preview the customer form.</p>
            )}
          </div>
        </section>
      </div>

      <section className="panel" aria-label="Question flow preview">
        <div className="panel-header">
          <h2>Question flow preview</h2>
        </div>
        {previewQuestion ? <>
          <p className="muted">Sample workflow for <strong>{previewService?.name}</strong>. Pick an answer to see conditional recommendations and warnings.</p>
          <div className="flow-preview" data-testid="flow-preview">
            <div className="tabs" role="group" aria-label="Sample answer">
              <button
                type="button"
                className={`tab ${sampleChoice === null ? "tab-active" : ""}`}
                onClick={() => setSampleChoice(null)}
              >
                No answer
              </button>
              {previewQuestion.choices.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`tab ${sampleChoice === c.id ? "tab-active" : ""}`}
                  onClick={() => setSampleChoice(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <ul className="plain-list">
              <li data-testid="flow-visible-count">
                Visible steps: {flowState.visibleSteps.length}
              </li>
              <li data-testid="flow-required">
                Awaiting required answer: {flowState.requiredUnanswered.length > 0 ? "yes" : "no"}
              </li>
              {flowState.warnings.map((w) => (
                <li key={w.stepKey} className="flow-warning" data-testid="flow-warning">
                  {w.message}
                </li>
              ))}
              {flowState.recommendations.map((r) => (
                <li key={r.stepKey} className="flow-reco" data-testid="flow-reco">
                  {r.text}
                </li>
              ))}
            </ul>
          </div>
        </> : (
          <p className="muted">No sample workflow in this workspace.</p>
        )}
      </section>

      <section className="panel" aria-label="Installation status">
        <h2>Customer embed</h2>
        <p>Open the customer embed to book the saved service. This demo stays in the browser and does not change a live website.</p>
        {saved ? <>
          <p><a href={embedPath}>Open customer embed</a></p>
          <iframe
            title="Customer booking embed"
            src={embedPath}
            style={{ width: "100%", minHeight: 1080, border: "1px solid #e3e5f2", borderRadius: 18, background: "#f4efff" }}
          />
        </> : <p>Select an active service to open the embed.</p>}
      </section>
    </div>
  );
}
