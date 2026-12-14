import { useEffect, useState } from "react";
import type { OwnerOperations } from "@lumin/contracts";
import { SettingsError, type RuntimeClient } from "@lumin/runtime-client";
import { PaymentRegister } from "../pages/platform/PaymentRegister";
import { ConnectedPaymentAttention, type PaymentAttentionClient } from "./ConnectedPaymentAttention";
import { instantLabel } from "./calendar-time";

export type PaymentsClient = PaymentAttentionClient & { settings: Pick<RuntimeClient["settings"], "readOwnerOperations"> };
export function ConnectedPayments({ client, tenantId, role, recordsEnabled, attentionEnabled, acknowledgmentEnabled, providerSettings = false }: {
  client: PaymentsClient; tenantId: string; role?: string; recordsEnabled: boolean;
  attentionEnabled: boolean; acknowledgmentEnabled: boolean; providerSettings?: boolean;
}) {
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
  return <PaymentRegister rows={data?.bookings.map(row => ({
    id: row.paymentId, bookingReference: row.reference, start: row.start, href: `/bookings/${row.id}#payment`,
    amount: { amount: row.paid, currency: row.pricing.total.currency }, provider: row.provider, state: row.paymentState,
  }))} timezone={data?.timezone}
    scope={data ? `Staging · booking-linked records only. Snapshot: ${instantLabel(data.now, data.timezone)}.` : "Booking-linked records only, not a complete payment ledger."}
    status={!canRead ? "Booking-linked payment records are unavailable in this workspace." : loading ? "Loading payment records…" : current?.error}
    refresh={canRead ? () => setAttempt(value => value + 1) : undefined} loading={loading} canReview={canReview} providerSettings={providerSettings}
    attention={canReview ? <ConnectedPaymentAttention client={client} tenantId={tenantId} role={role} acknowledgmentEnabled={acknowledgmentEnabled} /> : undefined} />;
}
