import { useEffect, useState } from "react";
import type { OwnerOperations } from "@lumin/contracts";
import { SettingsError, type RuntimeClient } from "@lumin/runtime-client";
import { useLocation, useParams } from "react-router-dom";
import { PaymentRegister } from "../pages/platform/PaymentRegister";
import { PaymentDetail, type PaymentDetailRow } from "../pages/platform/PaymentDetail";
import { ConnectedPaymentAttention, type PaymentAttentionClient } from "./ConnectedPaymentAttention";
import { instantLabel } from "./calendar-time";
import { PaymentWorkspace, type WorkspaceClient } from "./PaymentWorkspace";

export type PaymentsClient = PaymentAttentionClient & WorkspaceClient & { settings: Pick<RuntimeClient["settings"], "readOwnerOperations"> };
export function ConnectedPayments({ client, tenantId, role, recordsEnabled, attentionEnabled, acknowledgmentEnabled, providerSettings = false, savedOnly = false, productionOwner = false,
  assistantAvailable, canPreviewBookingForm, canOpenServices }: {
  client: PaymentsClient; tenantId: string; role?: string; recordsEnabled: boolean;
  attentionEnabled: boolean; acknowledgmentEnabled: boolean; providerSettings?: boolean; savedOnly?: boolean; productionOwner?:boolean;
  assistantAvailable?:boolean; canPreviewBookingForm?:boolean; canOpenServices?:boolean;
}) {
  const { paymentId } = useParams();
  const { search } = useLocation();
  const auth = client.authContextRevision();
  const canRead = recordsEnabled && role === "BUSINESS_OWNER";
  const canReview = attentionEnabled && (role === "BUSINESS_OWNER" || role === "BUSINESS_STAFF");
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<{
    client: PaymentsClient; tenantId: string; auth: number; attempt: number; data?: OwnerOperations; error?: string;
  }>();
  useEffect(() => {
    if (!canRead) return;
    let active = true;
    const context = { client, tenantId, auth, attempt };
    void client.settings.readOwnerOperations(tenantId).then(data => {
      if (!active || auth !== client.authContextRevision()) return;
      if (data.tenantId !== tenantId.toLowerCase()) throw new SettingsError("dependency");
      setView({ ...context, data });
    }).catch(error => {
      if (!active || auth !== client.authContextRevision()) return;
      const message = error instanceof SettingsError && (error.kind === "session" || error.kind === "forbidden")
        ? "An active business owner session is required to read payment records."
        : error instanceof SettingsError && error.kind === "unsupported" ? "Booking-linked payment records are unavailable in this workspace."
        : "Payment records could not be verified. Refresh records to try again.";
      setView({ ...context, error: message });
    });
    return () => { active = false; };
  }, [client, tenantId, auth, canRead, attempt]);
  const current = canRead && view?.client === client && view.tenantId === tenantId && view.auth === auth && view.attempt === attempt ? view : undefined;
  const data = current?.data;
  const loading = canRead && !current;
  const customers = new Set(data?.customers.map(customer => customer.id));
  const rows: PaymentDetailRow[] | undefined = data?.bookings.map(row => ({
    id: row.paymentId, bookingReference: row.reference, start: row.start,
    href: `/payments/${encodeURIComponent(row.paymentId)}${search}`, bookingHref: `/bookings/${row.id}#payment`,
    customerHref: customers.has(row.customerId) ? `/customers/${row.customerId}` : undefined, serviceName: row.serviceName,
    amount: { amount: row.paid, currency: row.pricing.total.currency }, provider: row.provider, state: row.paymentState,
    // The detail compares the recorded amount with the booking's total plus deposit from the same snapshot, and
    // also carries the booking's pricing, which the detail breaks the amount down into when no separate totals
    // are given. The snapshot lists a payment only when the recorded amount is that total plus deposit.
    bookingTotal: row.pricing.total, deposit: row.pricing.deposit, pricing: row.pricing,
  }));
  const scope = !data ? "Booking-linked records only, not a complete payment ledger."
    : productionOwner ? `Website booking payments only. Snapshot taken ${instantLabel(data.now, data.timezone)}.`
    : `Staging · booking-linked website records only (not a complete ledger). Snapshot: ${instantLabel(data.now, data.timezone)}.`;
  const status = !canRead ? "Booking-linked payment records are unavailable in this workspace." : loading ? "Loading payment records…" : current?.error;
  const refresh = canRead ? () => setAttempt(value => value + 1) : undefined;
  const matches = rows?.filter(row => row.id === paymentId) ?? [];
  return <PaymentWorkspace client={client} tenantId={tenantId} role={role} enabled={providerSettings} savedOnly={savedOnly}
    canReadRecords={canRead} snapshotAt={data?.now} hasAttention={canReview}
    assistantAvailable={assistantAvailable} canPreviewBookingForm={canPreviewBookingForm} canOpenServices={canOpenServices}>
    {paymentId ? <PaymentDetail embedded paymentId={paymentId} row={matches.length === 1 ? matches[0] : undefined} scope={scope} timezone={data?.timezone}
      status={status ?? (matches.length > 1 ? "The payment could not be matched to a single booking." : undefined)} loading={loading} refresh={refresh} />
    : <PaymentRegister embedded rows={rows} timezone={data?.timezone}
      scope={scope} status={status} refresh={refresh} loading={loading} canReview={canReview} providerSettings={providerSettings && role==="BUSINESS_OWNER"}
      attention={canReview ? <ConnectedPaymentAttention client={client} tenantId={tenantId} role={role} acknowledgmentEnabled={acknowledgmentEnabled} /> : undefined} />}
  </PaymentWorkspace>;
}
