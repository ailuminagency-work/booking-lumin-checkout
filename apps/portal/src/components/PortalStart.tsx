import { useEffect, useState } from "react";
import "../portal-start.css";

export const portalWaitLimit = 20_000;

export function LuminMark({ loading = false }: { loading?: boolean }) {
  return <span aria-hidden="true" className={loading ? "lumin-mark is-loading" : "lumin-mark"}><i /></span>;
}

/** This deadline only exposes recovery. It never repeats or cancels an auth operation. */
export function useSlowStart(pending: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) {
      setSlow(false);
      return;
    }
    const timeout = window.setTimeout(() => setSlow(true), portalWaitLimit);
    return () => window.clearTimeout(timeout);
  }, [pending]);
  return pending && slow;
}

export function PortalStart({ label }: { label: string }) {
  const slow = useSlowStart(true);
  return (
    <div className="lumin-start">
      <LuminMark loading={!slow} />
      <strong>Booking Lumin</strong>
      <span role="status" aria-live="polite">{slow ? "Opening the portal is taking longer than expected." : label}</span>
      {slow && <button type="button" onClick={() => window.location.reload()}>Reload portal</button>}
    </div>
  );
}
