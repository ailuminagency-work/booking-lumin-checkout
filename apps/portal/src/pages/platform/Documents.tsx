import { Link } from "react-router-dom";
import { PortalIcon } from "../../components/icons";
import { LxHeader, LxPill } from "./shared";
import "./platform.css";
import "./records.css";

export function DocumentsPage({ connected = false }: { connected?: boolean }) {
  return <div className="owner-records">
    <LxHeader title="Invoices & documents" subtitle="Review saved booking documents and their delivery evidence." eyebrow="Management / Documents" />
    <div className="owner-record-grid owner-record-grid-docs">
      <section className="lx-panel" aria-labelledby="document-register-heading">
        <header className="record-heading">
          <span className="record-icon"><PortalIcon name="documents" size={20} /></span>
          <div><h2 id="document-register-heading">Document register</h2><p>Invoices, receipts and agreements</p></div>
          <LxPill>Unavailable</LxPill>
        </header>
        <div className="record-empty" role="status"><strong>No document source connected</strong><p>This workspace does not have a document register. Issuance and delivery aren’t available here.</p></div>
        {connected && <p className="record-note">Where available, a saved booking may show its own test invoice. <Link to="/bookings">Go to bookings</Link></p>}
      </section>
      <section className="lx-panel" aria-labelledby="document-preview-heading">
        <header className="record-heading"><div><h2 id="document-preview-heading">Document preview</h2><p>Saved content and delivery history</p></div></header>
        <div className="record-empty record-paper"><PortalIcon name="documents" size={30} /><strong>No document to preview</strong><p>A saved document is required to show its version, linked booking and delivery evidence.</p></div>
      </section>
    </div>
  </div>;
}
