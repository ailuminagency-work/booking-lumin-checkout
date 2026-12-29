import { useEffect, useMemo, useRef, useState } from "react";
import type { OwnerOperations } from "@lumin/contracts";
import { SettingsError } from "@lumin/runtime-client";
import {
  AnalyticsHeader, AnalyticsView, STANDING_RULES,
  type AnalyticsBooking, type AnalyticsOffering, type AnalyticsOpen, type AnalyticsWording,
} from "../pages/platform/AnalyticsView";
import { instantLabel } from "./calendar-time";

/**
 * Owner 24 — Analytics on real records. Reads the owner operations snapshot (a GET, nothing is
 * ever written) and hands its bookings and catalog to the same view the demo page uses. The demo
 * store is never read here. A record behind a figure opens on its booking page.
 *
 * What the snapshot holds (supabase/migrations/0171_owner_operations.sql, apps/api/src/owner-operations.ts):
 * every booking of the business that has a website allocation, which is written when a website
 * booking is confirmed. Their state is confirmed, completed, cancelled or refunded: drafts, bookings
 * awaiting payment and failed payments never appear. There is no date window and no row limit.
 * Bookings made outside the website booking journey are not in it.
 */

type Reader = { readOwnerOperations(tenantId: string): Promise<OwnerOperations> };
type Request = { client: Reader; tenantId: string; attempt: number };
/** The outcome of one read, kept with the request it answers so nothing is shown out of its context. */
type Settled = { request: Request } & ({ snapshot: OwnerOperations; asOf: string } | { problem: string });

const OPEN: AnalyticsOpen = { kind: "link", href: bookingId => `/bookings/${encodeURIComponent(bookingId)}` };

const WORDING: AnalyticsWording = {
  scope: "Computed in this browser from the bookings in the current operations snapshot. The snapshot lists every booking made "
    + "through your published website booking journey that is confirmed, completed, cancelled or refunded, with no date window "
    + "and no row limit; earlier bookings made outside that journey are not in it. Booked value counts confirmed and completed "
    + "bookings only. This is not a financial report.",
  snapshot: "Operations snapshot",
  snapshotName: "operations snapshot",
  bookedHint: "priced totals of confirmed and completed bookings in scope",
  booked: "Priced totals of confirmed and completed bookings whose slot falls in scope; cancelled and refunded bookings are "
    + "excluded. Booked value is not collected money.",
  excluded: "Cancelled and refunded bookings",
  states: "Every booking in scope: confirmed, completed, cancelled or refunded",
  records: "Every booking in the snapshot whose slot falls in the period and offering filter, whatever its state.",
  contribution: "Booked value less direct cost. Unavailable: the snapshot has no cost or margin records.",
  collected: {
    hint: "no verified net-of-refunds total in the snapshot",
    unsupported: "The snapshot carries each booking's original payment amount and recorded payment state, but no verified "
      + "net-of-refunds total, so captured money is not added up here.",
    definition: "Money captured by a payment provider, net of refunds. Unavailable: the snapshot carries each booking's "
      + "original payment amount and recorded payment state, but no verified net-of-refunds total, so those amounts are "
      + "not added up here.",
  },
  utilization: {
    hint: "resource capacity is not in the snapshot",
    unsupported: "The snapshot has booked slots but no resource capacity or opening hours to measure them against, so "
      + "occupancy cannot be computed.",
    definition: "Booked time as a share of resource capacity. Unavailable: the snapshot has booked slots but no resource "
      + "capacity or opening hours to measure them against.",
  },
  source: "Figures come from one operations snapshot and change only when Refresh analytics reads it again.",
};

function problemOf(error: unknown) {
  const kind = error instanceof SettingsError ? error.kind : undefined;
  return kind === "session" || kind === "forbidden" ? "An active business owner session is required to read the operations snapshot."
    : kind === "unsupported" ? "The operations snapshot is unavailable in this workspace."
    : "The operations snapshot could not be read, or it did not match this business.";
}

function factsOf(snapshot: OwnerOperations): { bookings: AnalyticsBooking[]; catalog: AnalyticsOffering[] } {
  // One label per offering: its current catalog name, else the name recorded on the first booking listed for it.
  const names = new Map(snapshot.services.map(service => [service.id, service.name]));
  for (const booking of snapshot.bookings) if (!names.has(booking.serviceId)) names.set(booking.serviceId, booking.serviceName);
  return {
    bookings: snapshot.bookings.map(booking => ({
      id: booking.id,
      reference: booking.reference,
      start: booking.start,
      state: booking.state,
      serviceId: booking.serviceId,
      serviceName: names.get(booking.serviceId) ?? booking.serviceName,
      total: booking.pricing.total,
    })),
    catalog: snapshot.services.map(({ id, name, active }) => ({ id, name, active })),
  };
}

export function ConnectedAnalytics({ client, tenantId }: {
  client: { readOwnerOperations(tenantId: string): Promise<OwnerOperations> };
  tenantId: string;
}) {
  const [attempt, setAttempt] = useState(0);
  // One object per read: another business, another client, a refresh or a retry each start a new one.
  const request = useMemo<Request>(() => ({ client, tenantId, attempt }), [client, tenantId, attempt]);
  const [settled, setSettled] = useState<Settled>();
  useEffect(() => {
    let current = true;
    new Promise<OwnerOperations>(resolve => resolve(request.client.readOwnerOperations(request.tenantId))).then(snapshot => {
      if (!current) return;
      // Only the snapshot that was asked for is verified; another business's is a failed read.
      if (snapshot.tenantId.toLowerCase() !== request.tenantId.toLowerCase()) throw new SettingsError("dependency");
      // Writing out its time also proves the business timezone can be used. An unknown zone is a failed read, not a crash.
      setSettled({ request, snapshot, asOf: instantLabel(snapshot.now, snapshot.timezone) });
    }).catch((error: unknown) => {
      if (current) setSettled({ request, problem: problemOf(error) });
    });
    // A response that arrives after the business changed or a newer read started is ignored.
    return () => { current = false; };
  }, [request]);

  const pending = settled?.request !== request;
  const mine = settled && settled.request.client === client && settled.request.tenantId === tenantId ? settled : undefined;
  // The last verified snapshot of this business stays on screen while a newer read is in flight, and is withdrawn if that read fails.
  const verified = mine && "snapshot" in mine ? mine : undefined;
  const problem = mine && "problem" in mine && !pending ? mine.problem : undefined;
  const facts = useMemo(() => verified ? factsOf(verified.snapshot) : undefined, [verified]);

  // Retry leaves with its alert, and a failed refresh takes Refresh analytics with the figures. Once the read the
  // owner asked for has settled, a keyboard that was left on nothing continues from the control that is there now.
  const askedAgain = useRef(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const read = () => { askedAgain.current = true; setAttempt(value => value + 1); };
  useEffect(() => {
    if (pending || !askedAgain.current) return;
    askedAgain.current = false;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    (retryButton.current ?? refreshButton.current)?.focus();
  }, [pending]);

  if (verified && facts) return <AnalyticsView bookings={facts.bookings} catalog={facts.catalog}
    timezone={verified.snapshot.timezone} now={verified.snapshot.now} rules={STANDING_RULES} wording={WORDING} open={OPEN}
    headerActions={<>
      {/* The figures always carry the time of the snapshot they come from. */}
      <span className="lx-muted" role="status">
        {`${pending ? "Refreshing analytics… Still showing the snapshot" : "Snapshot"} as of ${verified.asOf}`}
      </span>
      {/* Marked rather than disabled while it reads, so the keyboard stays on it instead of dropping to the page body. */}
      <button ref={refreshButton} type="button" className="owp-button" aria-disabled={pending} onClick={pending ? undefined : read}>
        Refresh analytics
      </button>
    </>} />;
  return <div className="owp owp-analytics">
    <AnalyticsHeader />
    {problem === undefined
      ? <div className="owp-empty" role="status"><strong>Loading analytics…</strong><p>Reading the current operations snapshot. No figures are shown until it is verified.</p></div>
      : <>
        <div className="owp-empty" role="alert"><strong>Analytics could not be verified</strong><p>{problem} No figures are shown.</p></div>
        <p className="owp-note"><button ref={retryButton} type="button" className="owp-button" onClick={read}>Retry</button></p>
      </>}
  </div>;
}
