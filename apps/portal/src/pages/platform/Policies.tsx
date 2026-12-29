import { PolicyWorksheet } from "./DemoOwnerActions";
import { PortalIcon } from "../../components/icons";
import { LxHeader, LxPill } from "./shared";
import "./platform.css";
import "./owner-pages.css";
import "./policies.css";

/**
 * Owner 23 — Policies & Agreements. Versioned customer terms, explicit
 * publication and acceptance requirements.
 *
 * Honest state: no policy register is connected, so the library, its search,
 * scope and status filters, the editor's saved fields, publication and
 * acceptance records are unavailable. Nothing on this page changes customer
 * terms: no draft is saved, no version is published and no acceptance is
 * rewritten. The publish preconditions and the unsupported actions are listed
 * with their exact requirement so a missing dependency is never mistaken for a
 * completed legal guarantee.
 */

const EDITOR_FIELDS = [
  { label: "Policy title", hint: "The customer-facing name of the policy." },
  { label: "Version", hint: "The published revision an acceptance is tied to." },
  { label: "Acceptance", hint: "Whether accepting this version is required before booking." },
  { label: "Policy text", hint: "The exact wording the customer is shown." },
] as const;

const PUBLISH_READINESS = [
  {
    name: "Explicit version approval",
    requirement: "Publication needs a named approver and the exact revision being published.",
    status: "Not available",
  },
  {
    name: "Effective scope and date",
    requirement: "The publish step must show the applicable scope and the effective date before it is confirmed.",
    status: "Not available",
  },
  {
    name: "Acceptance bound to the published version",
    requirement: "Each acceptance record stays tied to the published version it was given for, and is never rewritten retroactively.",
    status: "Not available",
  },
  {
    name: "Legal owner review",
    requirement: "Reviewing the wording is the owner's decision. No policy service is connected, so nothing here checks the wording.",
    status: "Not performed",
  },
] as const;

const NOT_OFFERED = [
  { action: "New policy", reason: "needs a supported policy type and a persisted draft store." },
  { action: "Save draft", reason: "needs a saved revision with field-level validation." },
  { action: "Publish", reason: "needs explicit version approval with a recorded scope and effective date." },
  { action: "View history", reason: "needs immutable published versions to read." },
  { action: "Preview as customer", reason: "needs the exact customer-facing text of a published version." },
] as const;

export function PoliciesPage({demo=false}:{demo?:boolean}) {
  return <div className="owp pol">
    <LxHeader title="Policies & Agreements" subtitle="Versioned customer terms, publication and acceptance requirements." eyebrow="Management / Policies" />
    <p className="owp-scope" role="note">Local demo · no policy register is connected. Nothing on this page changes customer terms.</p>

    {demo&&<PolicyWorksheet/>}
    <details className="demo-guide"><summary>Why are publishing and acceptance unavailable?</summary>
    <div className="owp-grid">
      <div>
        <section className="lx-panel" aria-labelledby="policy-library-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="documents" size={19} /></span>
            <div>
              <h2 id="policy-library-heading">Policy library</h2>
              <p>Policies, versions, scope and status</p>
            </div>
            <LxPill tone="grey">Unavailable</LxPill>
          </header>
          <div className="owp-empty" role="status">
            <strong>No policy source connected</strong>
            <p>Saved policies, versions, scope and acceptance status are not recorded in this workspace, so the search, scope and status filters are not available.</p>
          </div>
          <p className="owp-note">A connected library must return the exact revision, its applicable scope and its status, so that no version is inferred from a title.</p>
        </section>
        <section className="lx-panel" aria-labelledby="policy-acceptance-heading">
          <header className="owp-panel-head">
            <div>
              <h2 id="policy-acceptance-heading">Acceptance evidence</h2>
              <p>Which customer accepted which published version</p>
            </div>
          </header>
          <div className="owp-empty" role="status">
            <strong>No acceptance records</strong>
            <p>Acceptance evidence is bound to the published version it was given for. With no connected register, prior acceptance cannot be reviewed, and no version is rewritten retroactively.</p>
          </div>
        </section>
        <section className="lx-panel" aria-labelledby="policy-readiness-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="shield" size={19} /></span>
            <div>
              <h2 id="policy-readiness-heading">Publish readiness</h2>
              <p>Every precondition a publication must satisfy</p>
            </div>
            <LxPill tone="amber">Not ready</LxPill>
          </header>
          <ul className="pol-readiness">
            {PUBLISH_READINESS.map(item => <li key={item.name}>
              <strong>{item.name}</strong>
              <span>{item.requirement}</span>
              <LxPill tone="grey">{item.status}</LxPill>
            </li>)}
          </ul>
          <p className="owp-note">A policy is never published as a side effect of editing, and no acceptance is created on a customer's behalf.</p>
        </section>
      </div>
      <div>
        <section className="lx-panel" aria-labelledby="policy-editor-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="form" size={19} /></span>
            <div>
              <h2 id="policy-editor-heading">Policy editor</h2>
              <p>Policy title, version, acceptance and text</p>
            </div>
            <LxPill tone="grey">Unavailable</LxPill>
          </header>
          <div className="owp-empty center" role="status">
            <PortalIcon name="documents" size={28} />
            <strong>No policy selected</strong>
            <p>Drafting a revision, saving a draft and publishing a version need a connected policy service with explicit version-bound approval. None is available in this workspace.</p>
          </div>
          <dl className="pol-fields">
            {EDITOR_FIELDS.map(field => <div key={field.label}>
              <dt>{field.label}</dt>
              <dd>Unavailable<span>{field.hint}</span></dd>
            </div>)}
          </dl>
          <p className="pol-paper">Policy text is shown here as a readable document once a published version exists. This workspace has no policy text, so no wording is displayed.</p>
        </section>
        <section className="lx-panel" aria-labelledby="policy-actions-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="lock" size={19} /></span>
            <div>
              <h2 id="policy-actions-heading">Not offered here</h2>
              <p>Each policy action and the authority it needs</p>
            </div>
          </header>
          <ul className="pol-unsupported">
            {NOT_OFFERED.map(item => <li key={item.action}>
              <span><strong>{item.action}</strong>{item.reason}</span>
              <LxPill tone="grey">Not offered</LxPill>
            </li>)}
          </ul>
          <p className="owp-note">Unsupported policy publication is hidden rather than simulated. System validation on this screen is not legal advice, and none runs: no policy service is connected.</p>
        </section>
      </div>
    </div>
    </details>
  </div>;
}
