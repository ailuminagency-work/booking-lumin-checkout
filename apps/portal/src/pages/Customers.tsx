import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMemo, useState } from "react";
import type { BookingRecord } from "@lumin/contracts";
import type { CustomerRecord } from "../data/mockTenant";
import { usePortal } from "../components/PortalProvider";
import { StateBadge } from "../components/ui";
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
import { LxAvatar, LxHeader, LxTable, LxToolbar } from "./platform/shared";
import "./platform/platform.css";

/** Customer directory: real workspace records only, no invented activity. */
export function CustomersPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const { customerId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const selectedId = customerId ?? params.get("customerId");
  const close = () => navigate("/customers", {replace:true});
  // Counts openings; the drawer is keyed by it (see below).
  const [opening, setOpening] = useState(0);
  const open = (customerId: string) => {
    navigate("/customers?customerId=" + encodeURIComponent(customerId), {replace:!!selectedId});
    setOpening((count) => count + 1);
  };
  const [query, setQuery] = useState("");
  // "Latest" is the booking with the latest slot, upcoming ones included.
  const [sort, setSort] = useState<"latest" | "name">("latest");
  const customers = listCustomers(ctx, store);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = customers.filter(
      (c) =>
        !needle ||
        c.details.name.toLowerCase().includes(needle) ||
        c.details.email.toLowerCase().includes(needle) ||
        (c.details.phone ?? "").toLowerCase().includes(needle),
    );
    const lastSlot = (c: CustomerRecord) =>
      listCustomerBookings(ctx, c.id, store).reduce(
        (latest, b) => Math.max(latest, Date.parse(b.slotEnd)),
        0,
      );
    return [...filtered].sort((a, b) =>
      sort === "name"
        ? a.details.name.localeCompare(b.details.name)
        : lastSlot(b) - lastSlot(a),
    );
  }, [ctx, store, customers, query, sort]);

  const selected = selectedId ? getCustomer(ctx, selectedId, store) : null;

  return (
    <div className={selected ? "with-drawer" : ""}>
      <div className="page-main">
        <LxHeader
          title="Customers"
          subtitle={`${customers.length} customer ${customers.length === 1 ? "record" : "records"} for this business. Customers appear after their first checkout.`}
        />

        {selectedId && !selected && <p role="alert">This customer is unavailable in this business. <button className="link-button" type="button" onClick={close}>Dismiss</button></p>}
        {customers.length === 0 ? (
          <section className="lx-panel" aria-label="Customer directory">
            <div className="lx-panel-head">
              <h2>No customers yet</h2>
            </div>
            <p className="lx-muted">Customers appear after their first checkout.</p>
          </section>
        ) : (
          <>
            <LxToolbar>
              <label className="lx-search">
                <span className="visually-hidden">Search customers</span>
                <input
                  type="search"
                  placeholder="Search by name, email or phone…"
                  aria-label="Search customers"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <label className="lx-sort">
                Sort by
                <select
                  aria-label="Sort customers"
                  value={sort}
                  onChange={(e) => setSort(e.target.value === "name" ? "name" : "latest")}
                >
                  <option value="latest">Latest booking</option>
                  <option value="name">Name</option>
                </select>
              </label>
            </LxToolbar>

            <p className="lx-muted" role="status">
              {rows.length === customers.length
                ? `${rows.length} of ${customers.length} customers.`
                : `${rows.length} of ${customers.length} customers match this search.`}
            </p>

            {rows.length === 0 ? (
              <p className="lx-muted">No customer matches this search.</p>
            ) : (
              <LxTable
                columns={[
                  "Customer",
                  "Email",
                  "Phone",
                  "Bookings",
                  "Latest booking",
                  "Lifetime value",
                  "",
                ]}
              >
                {rows.map((c) => {
                  const bookings = listCustomerBookings(ctx, c.id, store);
                  const latestBooking = bookings.reduce<BookingRecord | null>(
                    (latest, b) =>
                      !latest || Date.parse(b.slotEnd) > Date.parse(latest.slotEnd) ? b : latest,
                    null,
                  );
                  return (
                    <tr key={c.id} className={selectedId === c.id ? "row-selected" : ""}>
                      <td>
                        <span className="lx-cell-main">
                          <LxAvatar name={c.details.name} />
                          <span>
                            <strong>{c.details.name}</strong>
                          </span>
                        </span>
                      </td>
                      <td>{c.details.email}</td>
                      <td>{c.details.phone ?? "—"}</td>
                      <td className="num">{bookings.length}</td>
                      <td>
                        {latestBooking ? (
                          <time dateTime={latestBooking.slotEnd}>
                            {fmtSlot(tenant, latestBooking.slotStart, latestBooking.slotEnd)}
                          </time>
                        ) : (
                          <span className="lx-muted">No bookings yet.</span>
                        )}
                      </td>
                      <td className="num">
                        {fmtMoney(tenant, customerLifetimeValue(ctx, c.id, store))}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => open(c.id)}
                          aria-label={`Open customer ${c.details.name}`}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </LxTable>
            )}
          </>
        )}
      </div>

      {/* Keyed by opening: every opening, of another customer or of the one already showing,
          mounts a fresh drawer and moves focus into it, so Escape then closes it. */}
      {selected ? (
        <CustomerDrawer key={`${selected.id}:${opening}`} customer={selected} onClose={close} />
      ) : null}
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
        <div>
          <dt>Bookings</dt>
          <dd>{bookings.length}</dd>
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
                  <Link className="upcoming-ref" to={`/bookings/${encodeURIComponent(b.id)}`}>{b.reference}</Link>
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
