import { PortalIcon } from "../../components/icons";
import { LxHeader, LxPill } from "./shared";
import "./platform.css";
import "./owner-pages.css";

/**
 * Owner 23 — Policies & Agreements. Versioned customer terms, explicit
 * publication and acceptance requirements. Honest state: no policy register is
 * connected, so the library, its filters, the editor and every publish or
 * draft write are unavailable. Nothing on this page changes customer terms.
 */
export function PoliciesPage() {
  return <div className="owp">
    <LxHeader title="Policies & Agreements" subtitle="Versioned customer terms, publication and acceptance requirements." eyebrow="Management / Policies" />
    <p className="owp-scope" role="note">Local demo · no policy register is connected. Nothing on this page changes customer terms.</p>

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
        </section>
      </div>
    </div>
  </div>;
}
