import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { minorUnitFactor } from "@lumin/contracts";
import { usePortal } from "../components/PortalProvider";
import { EmptyState, PageHeader } from "../components/ui";
import { createDemoBooking, getService, getTenant, listServices, serviceAvailablePerDay, serviceBookingsOnDay, serviceCustomerSetsPrice, serviceCustomerSuggestedPrice, serviceImage, serviceItemCustomerSetsPrice, serviceItemSubscriptionPeriod, serviceListPriceAmount, servicePriceFrom, serviceQuestionOrder, serviceSubscriptionPeriod, serviceWrittenQuestions, setServiceActive, setServiceAvailablePerDay, setServiceDuration, setServiceImage, setServiceListPrice } from "../data/api";
import { fmtMoney } from "../data/i18n";
import { LxHeader, LxPill, LxTable, LxToolbar } from "./platform/shared";
import { syncEmbedCatalogFromStore } from "../demo-embed/catalog";
import "./platform/platform.css";

function priceIsStartingAmount(service: { archetype: string; items: unknown[]; questions: { choices: unknown[] }[] }): boolean {
  return service.archetype === "cart" || service.archetype === "rental" || service.questions.some((question) => question.choices.length > 0);
}

function withPeriod(amount: string, period: "week" | "month" | "year" | undefined): string {
  return period ? `${amount}/${period}` : amount;
}

function sharedStartingPeriod(items: { id: string; unitPrice: number }[], amount: number): "week" | "month" | "year" | undefined {
  const tied = items.filter((item) => item.unitPrice === amount);
  if (tied.length === 0) return undefined;
  const periods = tied.map((item) => serviceItemSubscriptionPeriod(item.id));
  return periods.every((period) => period === periods[0]) ? periods[0] : undefined;
}

function priceLabel(tenant: ReturnType<typeof getTenant>, service: Parameters<typeof servicePriceFrom>[0]): string {
  if (serviceCustomerSetsPrice(service.id)) return "Customer sets price";
  const fixedItems = service.items.filter((item) => !serviceItemCustomerSetsPrice(item.id));
  const mixedCustomerPrice = service.items.length > 0 && fixedItems.length > 0 && fixedItems.length < service.items.length;
  const startingItems = mixedCustomerPrice ? fixedItems : service.items;
  const from = mixedCustomerPrice
    ? { amount: Math.min(...fixedItems.map((item) => item.unitPrice)), currency: service.currency }
    : servicePriceFrom(service);
  const period =
    service.archetype === "cart" && startingItems.length > 0
      ? sharedStartingPeriod(startingItems, from.amount)
      : serviceSubscriptionPeriod(service.id);
  const amount = withPeriod(fmtMoney(tenant, from), period);
  return priceIsStartingAmount(service) || mixedCustomerPrice ? `from ${amount}` : amount;
}

const ARCHETYPE_LABELS = {
  simple: "Simple",
  cart: "Cart",
  configurable: "Configurable",
  rental: "Rental",
} as const;

export function ServicesPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const services = listServices(ctx, store);
  syncEmbedCatalogFromStore(ctx, store);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return services.filter(
      (s) =>
        (status === "all" || s.active === (status === "active")) &&
        (!needle ||
          s.name.toLowerCase().includes(needle) ||
          (s.description ?? "").toLowerCase().includes(needle)),
    );
  }, [services, query, status]);

  return (
    <div className="services-pricing">
      <LxHeader
        title="Services & Pricing"
        subtitle="Services and prices customers can book. New services stay in this workspace and are not saved to a server."
      >
        <Link className="btn btn-primary" to="/services/new">
          Create a service
        </Link>
      </LxHeader>

      <p className="note-banner" role="note">
        Saved services stay in this workspace only. They are not saved to a server.
      </p>

      {services.length === 0 ? (
        <EmptyState title="No services configured" hint="Create a service to add it to this list." />
      ) : (
        <>
          <LxToolbar>
            <label className="lx-search">
              <span className="visually-hidden">Search offerings</span>
              <input
                type="search"
                placeholder="Search offerings by name or description…"
                aria-label="Search offerings"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <label className="lx-sort">
              Status
              <select
                aria-label="Filter offerings by status"
                value={status}
                onChange={(e) => setStatus(e.target.value === "active" ? "active" : e.target.value === "inactive" ? "inactive" : "all")}
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
            <div className="lx-chips" role="group" aria-label="Filter offerings by status">
              {(["all", "active", "inactive"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className="lx-chip"
                  aria-pressed={status === value}
                  onClick={() => setStatus(value)}
                >
                  {value === "all" ? "All statuses" : value === "active" ? "Active" : "Inactive"}
                </button>
              ))}
            </div>
          </LxToolbar>

          <p className="lx-muted" role="status">
            {rows.length === services.length
              ? `${rows.length} ${rows.length === 1 ? "offering" : "offerings"} in this catalog.`
              : `${rows.length} of ${services.length} offerings match these filters.`}
          </p>

          {rows.length === 0 ? (
            <p className="lx-muted">No offering matches these filters.</p>
          ) : (
            <LxTable columns={["Service", "Price", "Duration", "Availability", "Pricing model", "Status", ""]}>
              {rows.map((s) => (
                <tr key={s.id} className={s.active ? "" : "service-inactive"}>
                  <td>
                    <ServiceTitle ctx={ctx} store={store} service={s} />
                  </td>
                  <td className="num">
                    <ServicePriceField ctx={ctx} store={store} tenant={tenant} service={s} />
                  </td>
                  <td className="num">
                    <ServiceDurationField ctx={ctx} store={store} service={s} />
                  </td>
                  <td>
                    <ServiceAvailabilityField ctx={ctx} store={store} service={s} />
                  </td>
                  <td>{ARCHETYPE_LABELS[s.archetype]}</td>
                  <td>
                    <LxPill tone={s.active ? "green" : "grey"}>{s.active ? "Active" : "Inactive"}</LxPill>
                  </td>
                  <td>
                    <label className="toggle">
                      <input
                        type="checkbox"
                        checked={s.active}
                        onChange={(e) => setServiceActive(ctx, s.id, e.target.checked, store)}
                        aria-label={`${s.name} active`}
                      />
                      <span className="toggle-track" aria-hidden="true" />
                      <span className="toggle-label">{s.active ? "Active" : "Inactive"}</span>
                    </label>
                  </td>
                </tr>
              ))}
            </LxTable>
          )}
          <p className="lx-muted">
            Activation controls whether the offering appears for new bookings in this workspace. It
            does not change an existing reservation or its recorded price. Created services are kept
            in this workspace only and are not saved to a server.
          </p>
        </>
      )}
    </div>
  );
}

function ServiceTitle({
  ctx,
  store,
  service,
}: {
  ctx: ReturnType<typeof usePortal>["ctx"];
  store: ReturnType<typeof usePortal>["store"];
  service: ReturnType<typeof listServices>[number];
}) {
  const image = serviceImage(ctx, service.id, store);
  return (
    <span className="lx-cell-main">
      {image ? (
        <img className="lx-service-thumb" src={image} alt={`${service.name} image`} />
      ) : (
        <span className="lx-service-thumb lx-service-thumb-empty" aria-hidden="true">
          No image
        </span>
      )}
      <span>
        <strong>
          <Link to={`/services/${service.id}`}>{service.name}</Link>
        </strong>
        <small>
          <span className={`badge archetype-${service.archetype}`}>{ARCHETYPE_LABELS[service.archetype]}</span>
          {service.description ? ` ${service.description}` : " No description."}
        </small>
        <label className="lx-image-add">
          {image ? "Replace image" : "Add image"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label={`${service.name} image`}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") setServiceImage(ctx, service.id, reader.result, store);
              };
              reader.readAsDataURL(file);
            }}
          />
        </label>
      </span>
    </span>
  );
}

function ServicePriceField({
  ctx,
  store,
  tenant,
  service,
}: {
  ctx: ReturnType<typeof usePortal>["ctx"];
  store: ReturnType<typeof usePortal>["store"];
  tenant: ReturnType<typeof getTenant>;
  service: ReturnType<typeof listServices>[number];
}) {
  const label = priceLabel(tenant, service);
  if (serviceCustomerSetsPrice(service.id)) return <>{label}</>;
  const factor = minorUnitFactor(tenant.currency);
  const amount = serviceListPriceAmount(service) / factor;
  const period = label.includes("/") ? label.slice(label.indexOf("/")) : "";
  return (
    <label className="lx-inline-field">
      <span className="visually-hidden">{label}</span>
      {label.startsWith("from ") ? <span className="lx-inline-prefix">from</span> : null}
      <input
        inputMode="decimal"
        aria-label={`${service.name} price`}
        defaultValue={String(amount)}
        key={`${service.id}-${service.basePrice}-${amount}`}
        onBlur={(event) => {
          const text = event.target.value.trim();
          const next = Number(text);
          if (!text || !Number.isFinite(next) || next < 0) {
            event.target.value = String(amount);
            return;
          }
          setServiceListPrice(ctx, service.id, Math.round(next * factor), store);
        }}
      />
      {period ? <span className="lx-inline-prefix">{period}</span> : null}
    </label>
  );
}

function ServiceDurationField({
  ctx,
  store,
  service,
}: {
  ctx: ReturnType<typeof usePortal>["ctx"];
  store: ReturnType<typeof usePortal>["store"];
  service: ReturnType<typeof listServices>[number];
}) {
  return (
    <label className="lx-inline-field">
      <span className="visually-hidden">{service.name} duration</span>
      <input
        inputMode="numeric"
        aria-label={`${service.name} duration`}
        defaultValue={String(service.durationMinutes)}
        key={`${service.id}-${service.durationMinutes}`}
        onBlur={(event) => {
          const next = Number(event.target.value);
          if (!Number.isFinite(next) || next <= 0) {
            event.target.value = String(service.durationMinutes);
            return;
          }
          setServiceDuration(ctx, service.id, next, store);
        }}
      />
      <span className="lx-inline-prefix">min</span>
    </label>
  );
}

function ServiceAvailabilityField({
  ctx,
  store,
  service,
}: {
  ctx: ReturnType<typeof usePortal>["ctx"];
  store: ReturnType<typeof usePortal>["store"];
  service: ReturnType<typeof listServices>[number];
}) {
  const available = serviceAvailablePerDay(ctx, service.id, store);
  return (
    <label className="lx-inline-field">
      <span className="visually-hidden">{service.name} available per day</span>
      <input
        inputMode="numeric"
        aria-label={`${service.name} available per day`}
        defaultValue={available == null ? "" : String(available)}
        placeholder="Per day"
        key={`${service.id}-${available ?? "unset"}`}
        onBlur={(event) => {
          const text = event.target.value.trim();
          if (!text) {
            setServiceAvailablePerDay(ctx, service.id, null, store);
            return;
          }
          const next = Number(text);
          if (!Number.isInteger(next) || next < 0) {
            event.target.value = available == null ? "" : String(available);
            return;
          }
          setServiceAvailablePerDay(ctx, service.id, next, store);
        }}
      />
      <span className="lx-inline-prefix">per day</span>
    </label>
  );
}

export function TemplatesPage() {
  return <Navigate to="/services" replace />;
}

function DemoBookingPanel({
  ctx,
  store,
  service,
}: {
  ctx: ReturnType<typeof usePortal>["ctx"];
  store: ReturnType<typeof usePortal>["store"];
  service: ReturnType<typeof listServices>[number];
}) {
  const tenant = getTenant(ctx, store);
  const [day, setDay] = useState(() => {
    const next = new Date(Date.parse(store.now) + 86_400_000);
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tenant.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(next);
  });
  const [message, setMessage] = useState("");
  useEffect(() => {
    setMessage("");
  }, [service.id]);
  const limit = serviceAvailablePerDay(ctx, service.id, store);
  const booked = day ? serviceBookingsOnDay(ctx, service.id, day, store).length : 0;
  const full = limit != null && booked >= limit;
  return (
    <section className="panel" aria-label="Demo booking">
      <div className="panel-header">
        <h2>Demo booking</h2>
      </div>
      <p className="muted">
        {limit == null
          ? `${booked} booked on this day. No daily limit is set.`
          : `${booked} of ${limit} booked on this day.`}
      </p>
      <label className="field">
        <span>Booking day</span>
        <input
          type="date"
          aria-label="Booking day"
          value={day}
          onChange={(event) => {
            setDay(event.target.value);
            setMessage("");
          }}
        />
      </label>
      <button
        type="button"
        className="btn btn-primary"
        disabled={!service.active || full || !day}
        onClick={() => {
          const result = createDemoBooking(ctx, service.id, day, store);
          setMessage(result.ok ? `Booked ${result.booking.reference}.` : result.message);
        }}
      >
        Book this day
      </button>
      {full ? <p role="alert">This service is fully booked for that day.</p> : null}
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}

export function ServiceDetailPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const { serviceId } = useParams();
  const service = serviceId ? getService(ctx, serviceId, store) : null;

  if (!service) {
    return (
      <div>
        <PageHeader title="Service not found" />
        <p>
          <Link to="/services">← Back to services</Link>
        </p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title={service.name} subtitle={service.description || undefined}>
        <Link className="btn btn-secondary" to="/services">
          ← All services
        </Link>
      </PageHeader>

      <p className="note-banner" role="note">
        Read-only preview — service editing ships with the backend.
      </p>

      <DemoBookingPanel ctx={ctx} store={store} service={service} />

      <dl className="drawer-meta detail-meta">
        <div>
          <dt>Archetype</dt>
          <dd>
            <span className={`badge archetype-${service.archetype}`}>{ARCHETYPE_LABELS[service.archetype]}</span>
          </dd>
        </div>
        <div>
          <dt>Base price</dt>
          <dd>
            {serviceCustomerSetsPrice(service.id)
              ? `Customer sets price, suggested ${fmtMoney(tenant, { amount: serviceCustomerSuggestedPrice(service.id) ?? service.basePrice, currency: service.currency })}`
              : withPeriod(
                  fmtMoney(tenant, { amount: service.basePrice, currency: service.currency }),
                  serviceSubscriptionPeriod(service.id),
                )}
          </dd>
        </div>
        <div>
          <dt>Duration</dt>
          <dd>{service.durationMinutes} minutes</dd>
        </div>
        <div>
          <dt>Tax rate</dt>
          <dd>{`${(service.taxRateBp / 100).toFixed(2).replace(/\.?0+$/, "")}%`}</dd>
        </div>
      </dl>

      {service.items.length > 0 ? (
        <section className="panel" aria-label="Items">
          <div className="panel-header">
            <h2>Items</h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col" className="num">
                    Unit price
                  </th>
                  <th scope="col" className="num">
                    Qty range
                  </th>
                </tr>
              </thead>
              <tbody>
                {service.items.map((it) => (
                  <tr key={it.id}>
                    <td>{it.name}</td>
                    <td className="num">
                      {serviceItemCustomerSetsPrice(it.id)
                        ? `Customer sets price, suggested ${fmtMoney(tenant, { amount: it.unitPrice, currency: service.currency })}`
                        : withPeriod(
                            fmtMoney(tenant, { amount: it.unitPrice, currency: service.currency }),
                            serviceItemSubscriptionPeriod(it.id),
                          )}
                    </td>
                    <td className="num">
                      {it.minQty}–{it.maxQty}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {service.addons.length > 0 ? (
        <section className="panel" aria-label="Add-ons">
          <div className="panel-header">
            <h2>Add-ons</h2>
          </div>
          <ul className="plain-list">
            {service.addons.map((ad) => (
              <li key={ad.id}>
                {ad.name} — {fmtMoney(tenant, { amount: ad.price, currency: service.currency })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {service.questions.length > 0 || serviceWrittenQuestions(service.id).length > 0 ? (
        <section className="panel" aria-label="Questions">
          <div className="panel-header">
            <h2>Questions</h2>
          </div>
          <ul className="plain-list">
            {(serviceQuestionOrder(service.id).length > 0
              ? serviceQuestionOrder(service.id)
              : [
                  ...serviceWrittenQuestions(service.id).map((prompt) => ({ kind: "written" as const, prompt })),
                  ...service.questions.map((question) => ({ kind: "choice" as const, id: question.id })),
                ]
            ).map((entry) => {
              if (entry.kind === "written") {
                return (
                  <li key={`written-${entry.prompt}`}>
                    <strong>{entry.prompt}</strong> <span className="muted">(written answer)</span>
                  </li>
                );
              }
              const q = service.questions.find((question) => question.id === entry.id);
              if (!q) return null;
              return (
                <li key={q.id}>
                  <strong>{q.prompt}</strong> <span className="muted">({q.kind.replace("_", " ")}{q.required ? ", required" : ""})</span>
                  {q.choices.length > 0 ? (
                    <ul className="plain-list nested">
                      {q.choices.map((c) => (
                        <li key={c.id}>
                          {c.label}
                          {c.priceDelta !== 0
                            ? ` · +${fmtMoney(tenant, { amount: c.priceDelta, currency: service.currency })}`
                            : ""}
                          {c.priceMultiplierBp !== 10000 ? ` · ×${c.priceMultiplierBp} bp` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {q.kind === "quantity" && q.unitPrice !== undefined ? (
                    <span className="muted">
                      {" "}
                      {fmtMoney(tenant, { amount: q.unitPrice, currency: service.currency })} per unit
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {service.rental ? (
        <section className="panel" aria-label="Rental configuration">
          <div className="panel-header">
            <h2>Rental</h2>
          </div>
          <dl className="drawer-meta detail-meta">
            <div>
              <dt>Period</dt>
              <dd>{service.rental.periodMinutes} min</dd>
            </div>
            <div>
              <dt>Price / period</dt>
              <dd>{fmtMoney(tenant, { amount: service.rental.pricePerPeriod, currency: service.currency })}</dd>
            </div>
            <div>
              <dt>Periods</dt>
              <dd>
                {service.rental.minPeriods}–{service.rental.maxPeriods}
              </dd>
            </div>
            <div>
              <dt>Deposit</dt>
              <dd>{fmtMoney(tenant, { amount: service.rental.depositAmount, currency: service.currency })}</dd>
            </div>
          </dl>
        </section>
      ) : null}
    </div>
  );
}
