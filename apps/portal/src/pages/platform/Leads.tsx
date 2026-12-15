import { LxHeader } from "./shared";
import "./platform.css";

/**
 * Leads screen. The demo workspace has no lead records and no supported lead
 * capture, import or creation workflow. This screen therefore shows an honest
 * empty state instead of sample rows or invented pipeline metrics, and it
 * exposes no control that could imply a lead, customer or booking was created.
 */

export function LeadsPage() {
  return (
    <div>
      <LxHeader
        title="Leads"
        subtitle="Enquiries that have not become bookings yet."
      />

      <section className="lx-panel" aria-label="Lead pipeline">
        <div className="lx-panel-head">
          <h2>Lead pipeline</h2>
        </div>
        <p className="lx-muted">
          No lead records are kept in this workspace. Counts by stage cannot be
          shown, because an unknown or unrecorded pipeline is not the same as zero.
        </p>
        <div className="lx-empty-tab" role="status">
          <strong>No leads yet</strong>
          <span>
            Lead capture is not connected. When an enquiry source is supported,
            leads will appear here with their status and next action.
          </span>
        </div>
        <p className="lx-muted">
          This screen cannot create a lead, a customer or a booking. Customers
          appear in the customer directory after their first checkout, and every
          reservation is created by a supported booking workflow.
        </p>
      </section>
    </div>
  );
}
