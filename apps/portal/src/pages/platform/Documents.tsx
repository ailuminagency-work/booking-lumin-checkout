import { LxHeader, LxPill } from "./shared";
import "./platform.css";

/** Front-end layout for Documents (design preview, sample records). */

const DOCUMENTS = [
  { name: "Service agreement template.pdf", type: "PDF", updated: "Dec 10, 2026", size: "184 KB", status: "Active", tone: "green" },
  { name: "Insurance certificate 2026.pdf", type: "PDF", updated: "Nov 28, 2026", size: "96 KB", status: "Active", tone: "green" },
  { name: "Vehicle intake checklist.docx", type: "DOC", updated: "Nov 19, 2026", size: "42 KB", status: "Active", tone: "green" },
  { name: "Deposit policy v3.pdf", type: "PDF", updated: "Nov 02, 2026", size: "58 KB", status: "Draft", tone: "amber" },
  { name: "Brand assets.zip", type: "ZIP", updated: "Oct 21, 2026", size: "8.4 MB", status: "Archived", tone: "grey" },
];

export function DocumentsPage() {
  return (
    <div>
      <LxHeader title="Documents" subtitle="Contracts, certificates and policies your business shares with customers.">
        <button type="button">New folder</button>
        <button type="button" className="lx-primary">Upload document</button>
      </LxHeader>

      <div className="lx-split">
        <section className="lx-panel">
          <div className="lx-panel-head"><h2>Folders</h2><LxPill tone="grey">4</LxPill></div>
          <ul className="lx-list">
            {["Customer agreements", "Compliance", "Templates", "Brand assets"].map(name => (
              <li className="lx-row" key={name}>
                <span className="lx-doc-icon" aria-hidden="true">DIR</span>
                <span className="lx-row-main"><strong>{name}</strong><small>{name === "Compliance" ? "3 documents" : "2 documents"}</small></span>
                <button type="button">Open</button>
              </li>
            ))}
          </ul>
        </section>

        <section className="lx-panel">
          <div className="lx-panel-head"><h2>All documents</h2><LxPill tone="violet">5 files</LxPill></div>
          <ul className="lx-list">
            {DOCUMENTS.map(doc => (
              <li className="lx-doc" key={doc.name}>
                <span className="lx-doc-icon" aria-hidden="true">{doc.type}</span>
                <span className="lx-row-main"><strong>{doc.name}</strong><small>Updated {doc.updated} · {doc.size}</small></span>
                <span className="lx-row-meta">
                  <LxPill tone={doc.tone}>{doc.status}</LxPill>
                  <button type="button">Download</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
