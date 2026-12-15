import { Link, useLocation } from "react-router-dom";
import { formatMoney } from "@lumin/contracts";
import { PortalIcon } from "../../components/icons";
import type { PaymentRow } from "./PaymentRegister";
import { describePayment, paymentProviderLabel } from "./PaymentRegister";
import { LxHeader, LxPill } from "./shared";
import "./records.css";

export type PaymentDetailRow = PaymentRow & { bookingHref?: string };

export function PaymentDetail({ paymentId, row, loading, status, refresh, scope }: {
  paymentId: string; row?: PaymentDetailRow; loading?: boolean; status?: string;
  refresh?: () => void; scope: string;
}) {
  const { search } = useLocation();
  const [label, tone] = describePayment(row?.state);
  return <div className="owner-records owner-payments">
    <LxHeader title="Payment details" subtitle={scope} eyebrow="Management / Payments / Detail">
      <Link className="payments-open" to={`/payments${search}`}>← Back to payments</Link>
      {refresh && <button type="button" onClick={refresh} disabled={loading}>Refresh status</button>}
    </LxHeader>
    {!row ? <section className="lx-panel"><div className="record-empty" role={status && !loading ? "alert" : "status"}>{status ?? "This payment was not found in the current workspace records."}</div></section> :
      <div className="owner-record-grid">
        <div>
          <section className="lx-panel" aria-labelledby="payment-record-heading">
            <header className="record-heading"><span className="record-icon"><PortalIcon name="payments" size={20} /></span><div>
              <h2 id="payment-record-heading">Payment record</h2><code>{paymentId}</code>
            </div><LxPill tone={tone}>{label}</LxPill></header>
            <dl className="record-pairs">
              <div><dt>Reservation</dt><dd>{row.bookingReference}</dd></div>
              <div><dt>Recorded amount</dt><dd>{row.amount ? formatMoney(row.amount, "en-US", "code") : "Unavailable"}</dd></div>
              <div><dt>Currency</dt><dd>{row.amount?.currency ?? "Unavailable"}</dd></div>
              <div><dt>Provider</dt><dd>{paymentProviderLabel(row.provider) ?? "Unavailable"}</dd></div>
            </dl>
          </section>
          <section className="lx-panel" aria-labelledby="payment-observations-heading">
            <header className="record-heading"><div><h2 id="payment-observations-heading">Provider observations</h2><p>Only the recorded booking-linked state is available here.</p></div></header>
            <div className="record-empty"><strong>Recorded state: {label}</strong><p>A provider event timeline and receipt identifiers aren’t included in this record.</p></div>
            {label === "Unknown" && <p className="record-note">Refresh the recorded status before taking any further action; do not start another charge to resolve an unknown result.</p>}
          </section>
        </div>
        <div>
          <section className="lx-panel"><header className="record-heading"><div><h2>Related booking</h2><p>{row.bookingReference}</p></div></header>
            {row.bookingHref && <Link className="payments-open" to={row.bookingHref}>Open related booking</Link>}
          </section>
          <section className="lx-panel"><header className="record-heading"><div><h2>Reconciliation</h2><p>Refunds cannot be initiated here. External reconciliation history is unavailable in this view.</p></div></header></section>
        </div>
      </div>}
  </div>;
}
