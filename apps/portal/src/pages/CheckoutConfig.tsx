import { useEffect, useState } from "react";
import { createWorkflowEngine } from "@lumin/workflow";
import { usePortal } from "../components/PortalProvider";
import { PageHeader } from "../components/ui";
import {
  getCheckoutSettings,
  getService,
  getTenant,
  updateCheckoutSettings,
} from "../data/api";
import { PREVIEW_QUESTION_ID, PREVIEW_SERVICE_ID, previewFlow } from "../data/workflows";
import { latestSavedEmbedService, localDay, syncEmbedCatalogFromStore } from "../demo-embed/catalog";
import { BookingEmbedCard, BookingEmbedFrame } from "../demo-embed/BookingEmbedCard";
import { demoTourWorkspace } from "../demo-onboarding/choice";
import "../demo-embed/booking-embed.css";

const workflowEngine = createWorkflowEngine();

export function CheckoutConfigPage() {
  const { ctx, store } = usePortal();
  const settings = getCheckoutSettings(ctx, store);
  const tenant = getTenant(ctx, store);
  const [previewTick, setPreviewTick] = useState(0);
  useEffect(() => {
    syncEmbedCatalogFromStore(ctx, store);
    setPreviewTick((tick) => tick + 1);
  }, [ctx, store]);
  const saved = latestSavedEmbedService();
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
  const embedPath = typeof window !== "undefined" ? new URL(bookPath, window.location.origin).href : bookPath;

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
        subtitle="Preview the customer embed for the service on Services, including daily availability. Demo bookings stay in this browser."
      />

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
          <div data-testid="checkout-preview">
            {saved ? (
              <div className="be-stage">
                <BookingEmbedFrame step={1}>
                  <BookingEmbedCard
                    service={saved}
                    date={previewDate}
                    interactive={false}
                    actionLabel="Book now"
                    beforeAction={
                      demoTourWorkspace() ? (
                        <label className="be-field be-section">
                          Pickup hotel
                          <input disabled autoComplete="street-address" />
                        </label>
                      ) : null
                    }
                  />
                </BookingEmbedFrame>
              </div>
            ) : (
              <p className="muted">Create a service in Services to preview the customer embed.</p>
            )}
          </div>
        </section>
      </div>

      <section className="panel" aria-label="Question flow preview">
        <div className="panel-header">
          <h2>Question flow preview</h2>
        </div>
        <p className="muted">
          Preview the questions a customer sees for{" "}
          <strong>{previewService?.name ?? "this service"}</strong>. Pick a sample answer to see
          conditional recommendations and warnings.
        </p>
        {previewQuestion ? (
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
        ) : (
          <p className="muted">No configurable service available to preview.</p>
        )}
      </section>

      <section className="panel" aria-label="Installation status">
        <h2>Customer embed</h2>
        <p>Open the customer embed to book the saved service. This demo stays in the browser and does not change a live website.</p>
        <p>
          <a href={embedPath}>Open customer embed</a>
        </p>
        {saved ? (
          <iframe
            title="Customer booking embed"
            src={embedPath}
            style={{ width: "100%", minHeight: 1080, border: "1px solid #e3e5f2", borderRadius: 18, background: "#f4efff" }}
          />
        ) : null}
      </section>
    </div>
  );
}
