import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { addMoney, formatMoney, type Money, type PriceBreakdown } from "@lumin/contracts";
import { PortalIcon } from "../../components/icons";
import type { PaymentRow } from "./PaymentRegister";
import { describePayment, paymentProviderLabel } from "./PaymentRegister";
import { LxHeader, LxPill } from "./shared";
import "./records.css";
import "./payments.css";

export type PaymentDetailRow = PaymentRow & {
  bookingHref?: string;
  /**
   * The booking's total and deposit in their own currencies, where the screen's source passes them separately.
   * The recorded amount is then compared against them; a match is not evidence of settlement or refund.
   */
  bookingTotal?: Money;
  deposit?: Money;
  /**
   * The booking's price from the same snapshot as the payment, where the screen's source passes it. The owner
   * operations snapshot lists a payment only when its recorded amount is this total plus deposit, in the total's
   * currency (apps/api/src/owner-operations.ts), whatever the payment's state.
   */
  pricing?: Pick<PriceBreakdown, "total" | "deposit">;
};

const BY_CONSTRUCTION = "This snapshot only lists a payment whose recorded amount is its booking's total plus deposit, "
  + "whatever the payment's state, so this is a breakdown of that amount, not a separate check.";

/**
 * How the recorded payment amount is made up from the booking's price in the same snapshot. The snapshot guarantees
 * that the two agree, so this is shown as a breakdown, never as a comparison that could pass or fail; it also says
 * nothing about whether money was collected. Amounts are only added within one currency.
 */
function againstBookingTotal({ amount, pricing }: PaymentDetailRow) {
  if (!pricing) return "Unavailable; the booking total is not part of this record.";
  if (!amount) return "Unavailable; no amount is recorded for this payment.";
  const { total, deposit } = pricing;
  const totalOther = total.currency !== amount.currency, depositOther = deposit.currency !== amount.currency;
  if (totalOther || depositOther) {
    const parts = !depositOther ? `the booking total is recorded in ${total.currency}`
      : !totalOther ? `the deposit is recorded in ${deposit.currency}`
      : total.currency === deposit.currency ? `the booking total and deposit are recorded in ${total.currency}`
      : `the booking total is recorded in ${total.currency}, the deposit in ${deposit.currency}`;
    return `Unavailable; ${parts} and the payment in ${amount.currency}.`;
  }
  // Not reachable from the snapshot, which only lists amounts that add up. A breakdown that does not add up is not shown.
  if (addMoney(total, deposit).amount !== amount.amount) {
    return "Unavailable; the booking total and deposit in this record do not make up the recorded amount.";
  }
  return deposit.amount
    ? `The booking total of ${formatMoney(total, "en-US", "code")} plus the deposit of ${formatMoney(deposit, "en-US", "code")}. ${BY_CONSTRUCTION}`
    : `The booking total, with no deposit. ${BY_CONSTRUCTION}`;
}

// Only the recorded booking-linked state is available, so each state explains
// the one supported next step instead of implying provider recovery actions.
const guidance: Record<string, string> = {
  Unknown: "Refresh the recorded status before taking any further action; do not start another charge to resolve an unknown result.",
  Processing: "A processing result is not final. Refresh the recorded status instead of starting another charge.",
  Failed: "A failed state does not authorize another charge from this screen; the business owner decides the next step with the provider.",
  Refunded: "Refund amounts and receipts are not included in this record, and no refund can be initiated here.",
  "Partially refunded": "Refund amounts and receipts are not included in this record, and no refund can be initiated here.",
  Unavailable: "No provider state is recorded for this payment in this snapshot.",
};

// A successful numerical comparison is not evidence of capture, settlement or refund.
// The existing owner-operations authority checks payment amount against total + deposit.
function amountComparison(row: PaymentDetailRow) {
  const { amount, bookingTotal, deposit } = row;
  if (!bookingTotal || !deposit || !amount) return "Unavailable; the booking total or deposit is not part of this record.";
  if (amount.currency !== bookingTotal.currency || amount.currency !== deposit.currency) return "Unavailable; recorded currencies differ.";
  const expected = bookingTotal.amount + deposit.amount;
  if (!Number.isSafeInteger(expected)) return "Unavailable; the recorded sum exceeds the supported range.";
  return (amount.amount === expected ? "Matches recorded booking total plus deposit." : "Recorded amount differs from booking total plus deposit. Review with the provider.") + " This does not establish settlement or refund status.";
}

/** The summary says what activating it does next; the marker beside it (payments.css) shows the same state. */
function ObservationDetail({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="payment-observation-detail" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{expanded ? "Hide observation detail" : "Show observation detail"}</summary>
    {children}
  </details>;
}

export function PaymentDetail({ paymentId, row, loading, status, refresh, scope }: {
  paymentId: string; row?: PaymentDetailRow; loading?: boolean; status?: string;
  refresh?: () => void; scope: string;
}) {
  const { search } = useLocation();
  const [label, tone] = describePayment(row?.state);
  const provider = paymentProviderLabel(row?.provider);
  const note = label === undefined ? undefined : guidance[label];
  const refunded = label === "Refunded" || label === "Partially refunded";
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
              <div><dt>Provider</dt><dd>{provider ?? "Unavailable"}</dd></div>
              <div><dt>State</dt><dd>{label}</dd></div>
              <div><dt>Refund authority</dt><dd>Not supported on this screen</dd></div>
            </dl>
            {note && <p className="record-note">{note}</p>}
          </section>
          <section className="lx-panel" aria-labelledby="payment-observations-heading">
            <header className="record-heading"><div><h2 id="payment-observations-heading">Provider observations</h2><p>Immutable provider facts are not part of this booking-linked record; only the recorded state is shown.</p></div></header>
            <ol className="payment-timeline">
              <li className="payment-observation">
                <span className="payment-observation-dot" aria-hidden="true" />
                <div className="payment-observation-body">
                  <strong>Recorded state: {label}</strong>
                  <small>Source: {scope}</small>
                  <ObservationDetail>
                    <dl>
                      <div><dt>Payment reference</dt><dd><code>{paymentId}</code></dd></div>
                      <div><dt>Reservation</dt><dd>{row.bookingReference}</dd></div>
                      <div><dt>Provider</dt><dd>{provider ?? "Unavailable"}</dd></div>
                      <div><dt>Provider receipt identifier</dt><dd>Not included in this record</dd></div>
                      <div><dt>Provider event timestamps</dt><dd>Not included in this record</dd></div>
                      <div><dt>Card or provider secret data</dt><dd>Never shown on this screen</dd></div>
                    </dl>
                  </ObservationDetail>
                </div>
              </li>
            </ol>
          </section>
        </div>
        <div>
          <section className="lx-panel" aria-labelledby="payment-booking-heading">
            <header className="record-heading"><div><h2 id="payment-booking-heading">Related booking</h2><p>{row.bookingReference}</p></div></header>
            {row.bookingHref
              ? <Link className="payments-open" to={row.bookingHref}>Open related booking</Link>
              : <p className="record-note">No booking destination is available for this reference in this workspace.</p>}
          </section>
          <section className="lx-panel" aria-labelledby="payment-reconciliation-heading">
            <header className="record-heading"><div><h2 id="payment-reconciliation-heading">Reconciliation</h2><p>Recorded provider facts only. This view cannot refund, retry a charge or resolve a provider dispute.</p></div></header>
            <dl className="record-pairs payment-checks">
              <div><dt>External refund observation</dt><dd>{refunded ? "Recorded provider state only; amount and receipt are not included." : "None included in this record."}</dd></div>
              {row.bookingTotal && <div><dt>Booking total</dt><dd>{formatMoney(row.bookingTotal, "en-US", "code")}</dd></div>}
              {row.deposit && <div><dt>Deposit</dt><dd>{formatMoney(row.deposit, "en-US", "code")}</dd></div>}
              {/* Separate booking totals are compared against the recorded amount; without them the same
                  snapshot's pricing is broken down instead, never presented as a check that could pass. */}
              <div><dt>Amount against booking total</dt><dd>{row.bookingTotal !== undefined || row.deposit !== undefined ? amountComparison(row) : againstBookingTotal(row)}</dd></div>
              <div><dt>Duplicate receipt check</dt><dd>Unavailable; receipt identifiers are not part of this record.</dd></div>
              <div><dt>Provider timeout</dt><dd>Unavailable; no provider event timeline is part of this record.</dd></div>
              <div><dt>Source</dt><dd>{scope}</dd></div>
            </dl>
          </section>
        </div>
      </div>}
  </div>;
}
