import { Link, useSearchParams } from "react-router-dom";
import { usePortal } from "../components/PortalProvider";
import { EmptyState, PageHeader, WEEKDAY_NAMES, minuteLabel } from "../components/ui";
import {
  getService,
  getSchedulingPolicy,
  getTenant,
  listServices,
  serviceAvailablePerDay,
  listAvailabilityOverrides,
  listAvailabilityRules,
} from "../data/api";

/** The visualized day spans 7:00–20:00; blocks are positioned by minute. */
const GRID_START = 420;
const GRID_END = 1200;
const GRID_SPAN = GRID_END - GRID_START;

export function AvailabilitySchedule({ serviceId }: { serviceId?: string }) {
  const { ctx, store } = usePortal();
  const listedRules = listAvailabilityRules(ctx, store).filter(rule => !rule.serviceId || getService(ctx, rule.serviceId, store));
  const serviceWeekdays = new Set(
    listedRules.filter((rule) => serviceId && rule.serviceId === serviceId).map((rule) => rule.weekday),
  );
  const rules = listedRules.filter((rule) => {
    if (!serviceId) return true;
    if (rule.serviceId === serviceId) return true;
    return !rule.serviceId && !serviceWeekdays.has(rule.weekday);
  });
  const listedOverrides = listAvailabilityOverrides(ctx, store).filter(row => !row.serviceId || getService(ctx, row.serviceId, store));
  const serviceDates = new Set(
    listedOverrides.filter((override) => serviceId && override.serviceId === serviceId).map((override) => override.date),
  );
  const overrides = listedOverrides.filter((override) => {
    if (!serviceId) return true;
    if (override.serviceId === serviceId) return true;
    return !override.serviceId && !serviceDates.has(override.date);
  });
  const policy = getSchedulingPolicy(ctx, store);

  return (
    <div>
      <section className="panel" aria-label="Scheduling policy">
        <div className="panel-header">
          <h2>Policy</h2>
        </div>
        <dl className="policy-grid">
          <div>
            <dt>Lead time</dt>
            <dd>{policy.leadTimeMinutes} minutes</dd>
          </div>
          <div>
            <dt>Booking horizon</dt>
            <dd>{policy.horizonDays} days</dd>
          </div>
          <div>
            <dt>Slot interval</dt>
            <dd>{policy.slotIntervalMinutes} minutes</dd>
          </div>
        </dl>
      </section>

      <section className="panel" aria-label="Weekly availability grid">
        <div className="panel-header">
          <h2>Weekly windows</h2>
        </div>
        {rules.length === 0 ? (
          <EmptyState title="No availability rules" hint="Without rules, no slots are offered (fail closed)." />
        ) : (
          <div className="table-wrap">
            <div className="week-grid" role="list" aria-label="Weekly availability windows by day">
              {WEEKDAY_NAMES.map((name, weekday) => {
                const dayRules = rules.filter((r) => r.weekday === weekday);
                const summary =
                  dayRules.length === 0
                    ? "no windows"
                    : dayRules
                        .map((r) => {
                          const serviceName = r.serviceId ? getService(ctx, r.serviceId, store)?.name : null;
                          return `${minuteLabel(r.startMinute)}–${minuteLabel(r.endMinute)}, capacity ${r.capacity}${
                            serviceName ? `, ${serviceName}` : ""
                          }`;
                        })
                        .join("; ");
                return (
                  <div key={name} className="week-day" role="listitem" aria-label={`${name}: ${summary}`}>
                    <div className="week-day-name" aria-hidden="true">
                      {name.slice(0, 3)}
                    </div>
                    <div className="week-day-track" aria-hidden="true">
                      {dayRules.map((r) => {
                        const top = ((Math.max(r.startMinute, GRID_START) - GRID_START) / GRID_SPAN) * 100;
                        const height =
                          ((Math.min(r.endMinute, GRID_END) - Math.max(r.startMinute, GRID_START)) / GRID_SPAN) * 100;
                        const serviceName = r.serviceId ? getService(ctx, r.serviceId, store)?.name : null;
                        return (
                          <div
                            key={r.id}
                            className={`window-block ${r.serviceId ? "window-service" : ""}`}
                            style={{ top: `${top}%`, height: `${height}%` }}
                            title={`${minuteLabel(r.startMinute)}–${minuteLabel(r.endMinute)} · capacity ${r.capacity}`}
                          >
                            <span className="window-time">
                              {minuteLabel(r.startMinute)}–{minuteLabel(r.endMinute)}
                            </span>
                            <span className="window-cap">cap {r.capacity}</span>
                            {serviceName ? <span className="window-svc">{serviceName}</span> : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section className="panel" aria-label="Date overrides">
        <div className="panel-header">
          <h2>Date overrides</h2>
        </div>
        {overrides.length === 0 ? (
          <EmptyState title="No overrides" hint="Closed days and special hours appear here." />
        ) : (
          <div className="table-wrap availability-overrides">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Window</th>
                  <th scope="col">Service</th>
                  <th scope="col" className="num">
                    Capacity
                  </th>
                </tr>
              </thead>
              <tbody>
                {overrides.map((o) => (
                  <tr key={o.id}>
                    <td data-label="Date"><Link to={"/calendar?date=" + encodeURIComponent(o.date)}>{o.date}</Link></td>
                    <td data-label="Kind">
                      <span className={`badge override-${o.kind}`}>{o.kind === "closed" ? "Closed" : "Special hours"}</span>
                    </td>
                    <td data-label="Window">
                      {o.kind === "open" && o.startMinute !== undefined && o.endMinute !== undefined
                        ? `${minuteLabel(o.startMinute)}–${minuteLabel(o.endMinute)}`
                        : "—"}
                    </td>
                    <td data-label="Service">{o.serviceId ? getService(ctx, o.serviceId, store)?.name ?? "This service" : "Business"}</td>
                    <td className="num" data-label="Capacity">{o.capacity ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function AvailabilityPage() {
  const {ctx, store} = usePortal();
  const [params, setParams] = useSearchParams();
  const requested = params.get("serviceId");
  const services = listServices(ctx, store);
  const service = services.find(row => row.id === requested);
  const dailyLimit = service ? serviceAvailablePerDay(ctx, service.id, store) : null;
  function choose(id: string) {
    const next = new URLSearchParams(params);
    if (id) next.set("serviceId", id);
    else next.delete("serviceId");
    setParams(next);
  }
  return <div>
    <PageHeader title="Availability" subtitle={"Weekly booking windows and date exceptions in " + getTenant(ctx, store).timezone + "."}>
      <Link className="btn btn-secondary" to="/calendar?view=week">View calendar</Link>
    </PageHeader>
    <section className="panel" aria-label="Service availability">
      <label className="field">Filter by service
        <select value={service?.id ?? ""} onChange={e => choose(e.target.value)}>
          <option value="">All services</option>
          {services.map(s => <option value={s.id} key={s.id}>{s.name}{s.active ? "" : " (inactive)"}</option>)}
        </select>
      </label>
      {requested && !service ? <p role="alert">Service not found in this workspace.
        {" "}<button type="button" className="link-button" onClick={() => choose("")}>Show all services</button>
      </p> : service ? <>
        <p>{service.durationMinutes} minutes · {dailyLimit === null ? "No daily limit set" : dailyLimit + " per day"}
          {!service.active && " · Inactive"}</p>
        <p>Service rules replace business hours on matching weekdays and dates.</p>
        <p className="owner-shortcuts">
          <Link to={"/services/" + encodeURIComponent(service.id) + "?section=scheduling#service-scheduling"}>Edit daily availability</Link>
          <Link to={"/services/resources?serviceId=" + encodeURIComponent(service.id)}>Manage resources</Link>
        </p>
      </> : <p>Choose a service to see its schedule and manage its daily limit. <Link to="/services">View services</Link></p>}
    </section>
    {(!requested || service) && <AvailabilitySchedule serviceId={service?.id} />}
  </div>;
}
