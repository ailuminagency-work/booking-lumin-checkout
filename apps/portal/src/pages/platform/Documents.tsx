import { BookingSummary } from "./DemoOwnerActions";
import { Link } from "react-router-dom";
import { PortalIcon } from "../../components/icons";
import { LxHeader, LxPill } from "./shared";
import "./platform.css";
import "./records.css";
import "./documents.css";

/**
 * Owner 21 — Invoices & documents. The page a document register would fill:
 * receipts, invoices and agreements. None is connected yet, so it explains
 * what is missing instead of offering to issue or manage anything.
 *
 * Honest state: this workspace has no tenant-scoped document collection, no
 * issuance operation, no PDF renderer and no delivery event log. Nothing here
 * invents a document number, tax, payment state or delivery attempt, and no
 * issue, send, download or void control is rendered because none is bound.
 * The required document states are listed with their exact meaning so the
 * screen reports "not reported" instead of a fabricated state.
 */

const DOCUMENT_STATES = [
  {
    name: "Draft",
    meaning: "A prepared document that has not been issued. A draft must be labelled as a draft and can never be presented as an issued document.",
  },
  {
    name: "Issue failed",
    meaning: "An issue attempt whose saved result could not be verified. The document is not issued, and the attempt must be read back before any retry.",
  },
  {
    name: "PDF unavailable",
    meaning: "An issued document whose rendered file is missing or inaccessible. Saved content is never re-rendered from live records in place of the issued version.",
  },
  {
    name: "Delivery failed",
    meaning: "A recorded delivery attempt that did not succeed. Delivery is separate from issuance, and a failed delivery does not void the document.",
  },
  {
    name: "Void rules",
    meaning: "Which issued versions may be voided, by whom, and what replaces them. Voiding never edits an issued version.",
  },
] as const;

const REGISTER_REQUIREMENTS = [
  "Tenant-scoped documents with a type, a status and the exact linked booking.",
  "Issued versions stored as immutable snapshots of the saved transaction, never rebuilt from live records.",
  "Recorded delivery attempts kept separate from issuance.",
  "A file reference that resolves to the saved version, with an explicit unavailable state when it does not.",
] as const;

const NOT_OFFERED = [
  { action: "New document", reason: "needs a supported template set and a persisted draft store." },
  { action: "Issue", reason: "needs an approved issuance operation that stores an immutable version from a verified transaction snapshot." },
  { action: "Send", reason: "needs a recipient preview and an approved send operation, kept separate from issuance." },
  { action: "Download", reason: "needs scoped file access to the saved version." },
  { action: "Void", reason: "needs explicit void rules per document type and a recorded reason." },
] as const;

export function DocumentsPage({ connected = false, demo = false }: { connected?: boolean; demo?: boolean }) {
  return <div className="owner-records">
    <LxHeader title="Invoices & documents" subtitle="Receipts, invoices and agreements. The document register is not available in this workspace." eyebrow="Management / Documents" />
    {demo&&!connected&&<BookingSummary/>}
    {connected&&<p className="lx-panel">Open a booking and expand Receipts and confirmations to check recorded sends or download an eligible test receipt. Earlier bookings may have a test invoice. <Link to="/bookings">Go to bookings</Link></p>}
    <details className="demo-guide"><summary>Which invoice features are unavailable?</summary>
    <p className="doc-scope" role="note">{!connected && "Local demo · "}No document register is connected. There is no issuance, delivery or voiding of financial records here.</p>
    <div className="owner-record-grid owner-record-grid-docs">
      <div>
        <section className="lx-panel" aria-labelledby="document-register-heading">
          <header className="record-heading">
            <span className="record-icon"><PortalIcon name="documents" size={20} /></span>
            <div><h2 id="document-register-heading">Document register</h2><p>Invoices, receipts and agreements with type, booking and status</p></div>
            <LxPill>Unavailable</LxPill>
          </header>
          <div className="record-empty" role="status">
            <strong>No document source connected</strong>
            <p>This workspace does not have a tenant-scoped document collection, so no document, type, linked booking or status can be listed.</p>
          </div>
          <div className="doc-requirements">
            <h3>What a connected register must provide</h3>
            <ul>{REGISTER_REQUIREMENTS.map(requirement => <li key={requirement}>{requirement}</li>)}</ul>
          </div>
          <p className="record-note">Search, type and status filters are not offered because there are no document records to filter.</p>
          {!connected&&<p className="record-note">This local demo has no booking-scoped document capability, so no test invoice or receipt exists here.</p>}
        </section>
        <section className="lx-panel" aria-labelledby="document-states-heading">
          <header className="record-heading">
            <span className="record-icon"><PortalIcon name="shield" size={20} /></span>
            <div><h2 id="document-states-heading">Document states</h2><p>What each required state means on this screen</p></div>
            <LxPill tone="grey">Not reported</LxPill>
          </header>
          <dl className="doc-states">
            {DOCUMENT_STATES.map(state => <div key={state.name}>
              <dt>{state.name}</dt>
              <dd>{state.meaning} <span className="doc-state-flag">Not reported in this workspace</span></dd>
            </div>)}
          </dl>
        </section>
      </div>
      <div>
        <section className="lx-panel" aria-labelledby="document-preview-heading">
          <header className="record-heading"><div><h2 id="document-preview-heading">Document preview</h2><p>Saved content and delivery history</p></div></header>
          <div className="record-empty record-paper"><PortalIcon name="documents" size={30} /><strong>No document to preview</strong><p>A saved document is required to show its version, linked booking and delivery evidence.</p></div>
          <dl className="record-pairs doc-preview-pairs">
            <div><dt>Service</dt><dd>Unavailable</dd></div>
            <div><dt>Total</dt><dd>Unavailable</dd></div>
            <div><dt>State</dt><dd>Unavailable</dd></div>
          </dl>
          <p className="record-note">PDF rendering and delivery history are unavailable: no document file and no delivery event is recorded. Issuance and delivery stay separate, and a missing file never falls back to live booking values.</p>
        </section>
        <section className="lx-panel" aria-labelledby="document-actions-heading">
          <header className="record-heading">
            <span className="record-icon"><PortalIcon name="lock" size={20} /></span>
            <div><h2 id="document-actions-heading">Not offered here</h2><p>Each document action and the authority it needs</p></div>
          </header>
          <ul className="doc-unsupported">
            {NOT_OFFERED.map(item => <li key={item.action}>
              <span><strong>{item.action}</strong>{item.reason}</span>
              <LxPill tone="grey">Not offered</LxPill>
            </li>)}
          </ul>
          <p className="record-note">Only actions with a verified binding are rendered. No decorative or inert document control is shown.</p>
        </section>
      </div>
    </div>
    </details>
  </div>;
}
