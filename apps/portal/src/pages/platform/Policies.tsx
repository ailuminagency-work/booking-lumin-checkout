import { LxHeader, LxPill } from "./shared";
import "./platform.css";

/** Front-end layout for Policies & Agreements (design preview, sample records). */

const POLICIES = [
  { name: "Terms of Service", updated: "Nov 12, 2026", version: "v4.2", status: "Active", tone: "green", body: "Booking, cancellation and liability terms shown at checkout." },
  { name: "Privacy Policy", updated: "Oct 30, 2026", version: "v2.8", status: "Active", tone: "green", body: "How customer details are stored and used for bookings." },
  { name: "Cancellation Policy", updated: "Nov 04, 2026", version: "v1.9", status: "Active", tone: "green", body: "Free changes up to 24 hours before the appointment." },
  { name: "Refund Policy", updated: "Sep 18, 2026", version: "v1.3", status: "Active", tone: "green", body: "Deposits are refundable up to 48 hours before the slot." },
  { name: "Deposit Policy", updated: "Dec 08, 2026", version: "v1.0", status: "Draft", tone: "amber", body: "20% deposit required for bookings over $250." },
];

export function PoliciesPage() {
  return (
    <div>
      <LxHeader title="Policies & Agreements" subtitle="The terms customers accept when they book with your business.">
        <button type="button">Preview as customer</button>
        <button type="button" className="lx-primary">+ New policy</button>
      </LxHeader>

      <div className="lx-split">
        <section className="lx-panel">
          <div className="lx-panel-head"><h2>Published policies</h2><LxPill tone="green">4 active</LxPill></div>
          <ul className="lx-list">
            {POLICIES.map(policy => (
              <li className="lx-row" key={policy.name}>
                <span className="lx-doc-icon" aria-hidden="true">§</span>
                <span className="lx-row-main"><strong>{policy.name}</strong><small>{policy.body}</small></span>
                <span className="lx-row-meta">
                  <LxPill tone={policy.tone}>{policy.status}</LxPill>
                  <small className="lx-muted">{policy.version}</small>
                  <button type="button">Edit</button>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="lx-panel">
          <div className="lx-panel-head"><h2>Agreement settings</h2></div>
          <ul className="lx-list">
            <li className="lx-row"><span className="lx-row-main"><strong>Require acceptance at checkout</strong><small>Customers tick a box before paying</small></span><LxPill tone="green">On</LxPill></li>
            <li className="lx-row"><span className="lx-row-main"><strong>Email a signed copy</strong><small>Sent with the booking confirmation</small></span><LxPill tone="green">On</LxPill></li>
            <li className="lx-row"><span className="lx-row-main"><strong>Keep version history</strong><small>Every edit is stored with a timestamp</small></span><LxPill tone="green">On</LxPill></li>
          </ul>
          <p className="lx-muted" style={{ marginTop: 12 }}>Last reviewed by Ana Bulia · Dec 08, 2026</p>
        </section>
      </div>
    </div>
  );
}
