import { useState } from "react";
import { Link } from "react-router-dom";
import { LxHeader, LxPill } from "./shared";
import "./platform.css";

/** Front-end layout for the Booking Journey Composer (design preview, no persistence yet). */

interface JourneyStep {
  id: string;
  title: string;
  hint: string;
  glyph: string;
}

const STEPS: JourneyStep[] = [
  { id: "service", title: "1. Select service", hint: "Choose a service or package", glyph: "box" },
  { id: "configuration", title: "2. Configuration", hint: "Service options, add-ons and service details", glyph: "sliders" },
  { id: "availability", title: "3. Availability", hint: "Select date, time and resource", glyph: "calendar" },
  { id: "quotation", title: "4. Quotation", hint: "Review pricing and summary", glyph: "receipt" },
  { id: "customer", title: "5. Customer information", hint: "Contact details and requirements", glyph: "user" },
  { id: "payment", title: "6. Payment", hint: "Secure payment and confirmation", glyph: "card" },
  { id: "confirmed", title: "7. Confirmed reservation", hint: "Reservation complete and next steps", glyph: "check" },
];

const GLYPHS: Record<string, string> = {
  box: "M12 3 3 7.5l9 4.5 9-4.5L12 3Z M3 12l9 4.5 9-4.5",
  sliders: "M4 7h10 M18 7h2 M4 17h4 M12 17h8 M16 4v6 M8 14v6",
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M7 3v4 M17 3v4 M3 11h18",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2V3Z M9 8h6 M9 12h6",
  user: "M16 20a4 4 0 0 0-8 0 M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
  card: "M3 6h18v12H3z M3 10h18 M7 15h4",
  check: "M20 6 9 17l-5-5",
  pin: "M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  garage: "M3 21V8l9-5 9 5v13 M8 21v-8h8v8",
};

function Glyph({ name }: { name: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPHS[name] ?? GLYPHS.box} />
    </svg>
  );
}

function Node({ title, hint, tone, active, glyph }: { title: string; hint: string; tone?: "start" | "end"; active?: boolean; glyph: string }) {
  return (
    <div className="lx-node" data-tone={tone} data-active={active ? "true" : undefined}>
      <span className="lx-step-icon" aria-hidden="true"><Glyph name={glyph} /></span>
      <span className="lx-node-main">
        <strong>{title}</strong>
        <small>{hint}</small>
      </span>
      <span className="lx-step-grip" aria-hidden="true">⋮</span>
    </div>
  );
}

const SUB_TABS = ["Conditions", "Validation", "Pricing effects", "Resources"] as const;

export function BookingJourneyComposerPage() {
  const [activeId, setActiveId] = useState("configuration");
  const [tab, setTab] = useState<"builder" | "library" | "settings" | "history">("builder");
  const [subTab, setSubTab] = useState<(typeof SUB_TABS)[number]>("Conditions");
  const [conditions, setConditions] = useState([
    { id: "c1", field: "Service type", op: "is", value: "Auto Detailing" },
    { id: "c2", field: "Package", op: "is not", value: "Express Wash" },
  ]);
  const active = STEPS.find(step => step.id === activeId) ?? STEPS[1]!;
  const index = STEPS.findIndex(step => step.id === active.id);

  return (
    <div className="lx-composer-page">
      <LxHeader
        eyebrow="Business › Booking Journey"
        title="Booking Journey Composer"
        subtitle="Design and configure your customer reservation flow with conditional steps, pricing, and resource logic."
      >
        <span className="lx-saved">All changes saved</span>
        <button type="button">Preview</button>
        <button type="button">Test Journey</button>
        <button type="button" className="lx-primary">Publish</button>
      </LxHeader>

      <div className="lx-tabs" role="tablist" aria-label="Booking journey views">
        {([
          ["builder", "Journey Builder"],
          ["library", "Step Library"],
          ["settings", "Settings"],
          ["history", "Version History"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" className="lx-tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab !== "builder" ? (
        <div className="lx-empty-tab" role="tabpanel">
          <strong>{tab === "library" ? "Step Library" : tab === "settings" ? "Journey Settings" : "Version History"}</strong>
          <span>This view is part of the design catalog and will be connected to your booking engine later.</span>
        </div>
      ) : (
        <div className="lx-journey">
          {/* Steps */}
          <section className="lx-panel" aria-label="Journey steps">
            <div className="lx-panel-head">
              <h2>Booking Journey</h2>
              <button type="button" className="lx-primary">+ Add step</button>
            </div>
            <p className="lx-settings-hint">Manage the steps, order and logic of your customer booking experience.</p>
            <ol className="lx-step-list">
              {STEPS.map(step => (
                <li key={step.id}>
                  <button type="button" className="lx-step" aria-current={step.id === active.id} onClick={() => setActiveId(step.id)}>
                    <span className="lx-step-icon" aria-hidden="true"><Glyph name={step.glyph} /></span>
                    <span className="lx-step-main"><strong>{step.title}</strong><small>{step.hint}</small></span>
                    <span className="lx-step-grip" aria-hidden="true">⋮⋮</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>

          {/* Flow */}
          <section className="lx-flow" aria-label="Booking flow diagram">
            <div className="lx-flow-head">
              <strong>Booking flow</strong>
              <span className="lx-row-meta">
                <LxPill tone="green">● Active draft</LxPill>
                <span className="lx-zoom"><button type="button" aria-label="Zoom out">−</button><span>100%</span><button type="button" aria-label="Zoom in">+</button></span>
                <button type="button" aria-label="Fit to screen">⤢</button>
              </span>
            </div>
            <div className="lx-canvas">
              <Node title="Select your service" hint="Service or package selection" tone="start" glyph="box" />
              <span className="lx-connector" />
              <Node title="Configuration" hint="Options, add-ons and service details" active glyph="sliders" />
              <span className="lx-connector" />
              <span className="lx-diamond">◇ Service type?</span>
              <div className="lx-branches">
                <div className="lx-branch">
                  <span className="lx-branch-label">Mobile service</span>
                  <Node title="Address & service area" hint="Postcode and travel zone" glyph="pin" />
                </div>
                <div className="lx-branch">
                  <span className="lx-branch-label">In-shop service</span>
                  <Node title="Bay availability" hint="Shop bay and time window" glyph="garage" />
                </div>
              </div>
              <span className="lx-connector" />
              <Node title="Availability" hint="Select date, time and resource" glyph="calendar" />
              <span className="lx-connector" />
              <Node title="Quotation" hint="Review pricing and summary" glyph="receipt" />
              <span className="lx-connector" />
              <Node title="Customer information" hint="Contact details and requirements" glyph="user" />
              <span className="lx-connector" />
              <Node title="Payment" hint="Secure payment and confirmation" glyph="card" />
              <span className="lx-connector" />
              <Node title="Confirmed reservation" hint="Reservation complete and next steps" tone="end" glyph="check" />
            </div>
          </section>

          {/* Settings */}
          <section className="lx-settings" aria-label="Step settings">
            <div className="lx-settings-head">
              <h2>Step settings</h2>
              <span className="lx-row-meta">
                <LxPill tone="violet">Step {index + 1} of {STEPS.length}</LxPill>
                <span className="lx-zoom">
                  <button type="button" aria-label="Previous step" onClick={() => setActiveId(STEPS[Math.max(0, index - 1)]!.id)}>‹</button>
                  <button type="button" aria-label="Next step" onClick={() => setActiveId(STEPS[Math.min(STEPS.length - 1, index + 1)]!.id)}>›</button>
                </span>
              </span>
            </div>
            <p className="lx-settings-hint">Configure the selected step in your booking journey.</p>

            <div className="lx-config">
              <span className="lx-step-icon" aria-hidden="true"><Glyph name={active.glyph} /></span>
              <span>
                <strong>{active.title.replace(/^\d+\.\s*/, "")}</strong>
                <small>{active.hint}</small>
              </span>
            </div>

            <div className="lx-subtabs" role="tablist" aria-label="Step settings sections">
              {SUB_TABS.map(label => (
                <button key={label} type="button" role="tab" className="lx-subtab" aria-selected={subTab === label} onClick={() => setSubTab(label)}>{label}</button>
              ))}
            </div>

            {subTab === "Conditions" ? (
              <div className="lx-cond">
                <p className="lx-settings-hint">Display conditions <span aria-hidden="true">ⓘ</span><br />Control when this step is shown to the customer.</p>
                {conditions.map(condition => (
                  <div className="lx-cond-row" key={condition.id}>
                    <select aria-label="Condition field" defaultValue={condition.field}><option>{condition.field}</option><option>Service</option><option>Location</option></select>
                    <select aria-label="Condition operator" defaultValue={condition.op}><option>{condition.op}</option><option>is</option><option>is not</option></select>
                    <select aria-label="Condition value" defaultValue={condition.value}><option>{condition.value}</option><option>Premium Detail</option><option>Interior Reset</option></select>
                    <button type="button" aria-label={`Remove condition ${condition.field}`} onClick={() => setConditions(list => list.filter(item => item.id !== condition.id))}>✕</button>
                  </div>
                ))}
                <button type="button" onClick={() => setConditions(list => [...list, { id: `c${list.length + 1}-${Date.now()}`, field: "Service type", op: "is", value: "Auto Detailing" }])}>+ Add condition</button>
              </div>
            ) : (
              <p className="lx-settings-hint">{subTab} rules for this step are part of the design catalog and will connect to your booking engine later.</p>
            )}

            <details className="lx-accordion">
              <summary><span className="lx-step-icon" aria-hidden="true"><Glyph name="check" /></span><span>Validation<small>Required fields, formats and business rules</small></span></summary>
              <div className="lx-accordion-body">Required customer fields, input formats and booking rules are enforced before this step advances.</div>
            </details>
            <details className="lx-accordion">
              <summary><span className="lx-step-icon" aria-hidden="true"><Glyph name="receipt" /></span><span>Pricing effects<small>How this step can change the total price</small></span></summary>
              <div className="lx-accordion-body">Add-ons, surcharges and discounts attached to the selected options are added to the quotation.</div>
            </details>
            <details className="lx-accordion">
              <summary><span className="lx-step-icon" aria-hidden="true"><Glyph name="garage" /></span><span>Resource requirements<small>Resources, capacity and availability rules</small></span></summary>
              <div className="lx-accordion-body">Bays, equipment and team members required to deliver the selected service.</div>
            </details>

            <div className="lx-settings-actions">
              <button type="button" className="lx-primary">✓ Save changes</button>
              <button type="button">Discard</button>
            </div>
            <p className="lx-settings-hint">Editing <Link to="/embed">website integration</Link> options? They stay separate from the journey.</p>
          </section>
        </div>
      )}
    </div>
  );
}
