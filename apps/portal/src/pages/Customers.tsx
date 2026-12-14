import { useState } from "react";
import type { CustomerRecord } from "../data/mockTenant";
import { usePortal } from "../components/PortalProvider";
import { EmptyState, PageHeader, StateBadge } from "../components/ui";
import { useDrawerFocus } from "../components/useDrawerFocus";
import {
  customerLifetimeValue,
  getCustomer,
  getService,
  getTenant,
  listCustomerBookings,
  listCustomers,
} from "../data/api";
import { fmtMoney, fmtSlot } from "../data/i18n";

export function CustomersPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const customers = listCustomers(ctx, store);
  const selected = selectedId ? getCustomer(ctx, selectedId, store) : null;

  return (
    <div className={selected ? "with-drawer" : ""}>
      <div className="page-main">
        <PageHeader title="Customers" subtitle={`${customers.length} customer records for this business.`} />

        {customers.length === 0 ? (
          <EmptyState title="No customers yet" hint="Customers appear after their first checkout." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Phone</th>
                  <th scope="col" className="num">
                    Bookings
                  </th>
                  <th scope="col" className="num">
                    Lifetime value
                  </th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => {
                  const bookingCount = listCustomerBookings(ctx, c.id, store).length;
                  return (
                    <tr key={c.id} className={selectedId === c.id ? "row-selected" : ""}>
                      <td>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => setSelectedId(c.id)}
                          aria-label={`Open customer ${c.details.name}`}
                        >
                          {c.details.name}
                        </button>
                      </td>
                      <td>{c.details.email}</td>
                      <td>{c.details.phone ?? "—"}</td>
                      <td className="num">{bookingCount}</td>
                      <td className="num">{fmtMoney(tenant, customerLifetimeValue(ctx, c.id, store))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected ? <CustomerDrawer customer={selected} onClose={() => setSelectedId(null)} /> : null}
    </div>
  );
}

function CustomerDrawer({ customer, onClose }: { customer: CustomerRecord; onClose: () => void }) {
  const { ctx, store } = usePortal();
  const drawerRef = useDrawerFocus(onClose);
  const tenant = getTenant(ctx, store);
  const bookings = listCustomerBookings(ctx, customer.id, store);

  return (
    <aside
      className="drawer"
      role="dialog"
      aria-modal="false"
      aria-label={`Customer ${customer.details.name}`}
      tabIndex={-1}
      ref={drawerRef}
    >
      <div className="drawer-header">
        <div>
          <h2 className="drawer-title">{customer.details.name}</h2>
          <span className="muted">{customer.details.email}</span>
        </div>
        <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close customer detail">
          ✕
        </button>
      </div>
      <dl className="drawer-meta">
        <div>
          <dt>Phone</dt>
          <dd>{customer.details.phone ?? "—"}</dd>
        </div>
        <div>
          <dt>Lifetime value</dt>
          <dd>{fmtMoney(tenant, customerLifetimeValue(ctx, customer.id, store))}</dd>
        </div>
      </dl>
      <section aria-label="Customer bookings">
        <h3>Bookings</h3>
        {bookings.length === 0 ? (
          <p className="muted">No bookings yet.</p>
        ) : (
          <ul className="upcoming-list">
            {bookings.map((b) => (
              <li key={b.id}>
                <div>
                  <span className="upcoming-ref">{b.reference}</span>
                  <div className="muted">
                    {getService(ctx, b.selection.serviceId, store)?.name ?? "—"} ·{" "}
                    {fmtSlot(tenant, b.slotStart, b.slotEnd)}
                  </div>
                </div>
                <div className="upcoming-right">
                  <StateBadge state={b.state} />
                  <span className="upcoming-total">{fmtMoney(tenant, b.pricing.total)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
