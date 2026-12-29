import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { effectiveCapacity, Resource, resourceAvailability, resolveServiceRequirements } from "@lumin/resources";
import { usePortal } from "../components/PortalProvider";
import { PageHeader, formatSlot } from "../components/ui";
import { listServices } from "../data/api";
import {
  SAMPLE_NOW, SAMPLE_SLOT, portalReservations, resourceRegister, saveDemoResource, type DemoResource,
} from "../data/resources";
import { KitCard, KitPill } from "./platform/kit";
import "./platform/owner-pages.css";
import "./asset-register.css";

const kinds: Record<Resource["kind"], string> = {
  vehicle: "Vehicle", crew: "Crew", technician: "Technician", trailer: "Trailer",
  equipment: "Equipment", room: "Room", generic: "Generic",
};

export function ResourcesPage() {
  const { ctx } = usePortal();
  const [params] = useSearchParams();
  return <ResourceRegister key={ctx.tenantId + params.toString()}
    serviceId={params.get("serviceId")} resourceId={params.get("resourceId")} />;
}

function ResourceRegister({ serviceId, resourceId }: {serviceId: string | null; resourceId: string | null}) {
  const { ctx, store } = usePortal();
  const services = listServices(ctx, store);
  const selected = services.find(s => s.id === serviceId);
  const reservations = portalReservations.filter(r => r.tenantId === ctx.tenantId);
  const [rows, setRows] = useState(() => {
    try { return resourceRegister(ctx.tenantId); } catch { return null; }
  });
  const [editing, setEditing] = useState<DemoResource | "new">();
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Resource["mode"]>("exclusive");
  const owner = ctx.role === "BUSINESS_OWNER";
  const item = editing && editing !== "new" ? editing : undefined;

  function edit(value?: DemoResource | "new") {
    setError("");
    setMessage("");
    setEditing(value);
    setMode(value && value !== "new" ? value.resource.mode : "exclusive");
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!owner || !rows || !editing) return;
    const fields = new FormData(event.currentTarget);
    const parsed = Resource.safeParse({
      id: item?.resource.id ?? crypto.randomUUID(), tenantId: ctx.tenantId,
      name: String(fields.get("name") ?? "").trim(), kind: fields.get("kind"), mode,
      capacity: mode === "exclusive" ? 1 : Number(fields.get("capacity")), active: fields.has("active"),
    });
    if (!parsed.success) { setError("Enter a name and a positive whole number for capacity."); return; }
    const resource = parsed.data;
    const serviceIds = services.filter(s => fields.getAll("service").includes(s.id)).map(s => s.id);
    try {
      setRows(saveDemoResource(ctx.tenantId, rows, {resource, serviceIds}));
      edit();
      setQuery("");
      setMessage(resource.name + " saved in this browser.");
    } catch {
      setError("Could not save this resource. Check browser storage or reload to review changes from another tab.");
    }
  }

  const visible = (rows ?? []).filter(({resource}) => (!resourceId || resource.id === resourceId) &&
    [resource.name, kinds[resource.kind]].some(v => v.toLowerCase().includes(query.trim().toLowerCase())));
  const requirements = (rows ?? []).filter(row => selected && row.serviceIds.includes(selected.id))
    .map(({resource}) => ({resourceId: resource.id, serviceId: selected!.id, quantityRequired: 1}));
  const preview = resolveServiceRequirements(requirements, new Map(rows?.map(({resource}) => [resource.id, resource])),
    reservations, SAMPLE_SLOT, SAMPLE_NOW);

  return <div className="owp asset-register">
    <PageHeader title="Resources" subtitle="Manage equipment, people and shared capacity for your services.">
      {owner && rows && !editing && !resourceId && <button className="kit-btn kit-btn-primary" onClick={() => edit("new")}>Add resource</button>}
    </PageHeader>
    <p className="owp-scope" role="note">Local demo · Assignments use one unit per service in this preview. Changes stay in this browser and do not reserve time.</p>
    {(serviceId || resourceId) && <p><Link to="/services/resources">All resources</Link>
      {selected && <> · <Link to={"/services/" + selected.id}>Back to {selected.name}</Link></>}</p>}
    {message && <p role="status">{message}</p>}
    {!rows ? <p role="alert">Could not read this workspace’s resources. Check browser storage and reload.</p>
      : editing ? <KitCard icon="resources" title={item ? "Edit resource" : "New resource"}>
        <form onSubmit={save}>
          <fieldset className="owp-filters">
            <label>Resource name<input name="name" maxLength={100} required autoFocus defaultValue={item?.resource.name} /></label>
            <label>Resource type<select name="kind" defaultValue={item?.resource.kind ?? "equipment"}>
              {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Capacity model<select value={mode} onChange={e => setMode(e.target.value as Resource["mode"])}>
              <option value="exclusive">Exclusive · 1 unit</option><option value="pooled">Shared capacity</option>
            </select></label>
            {mode === "pooled" && <label>Capacity<input name="capacity" type="number" min={1} max={100000} step={1}
              defaultValue={item?.resource.capacity ?? 2} required /></label>}
          </fieldset>
          <label className="register-check"><input type="checkbox" name="active" defaultChecked={item?.resource.active ?? true} />Active</label>
          <fieldset className="owp-filters"><legend>Linked services</legend>
            {services.map(s => <label className="register-check" key={s.id}>
              <input type="checkbox" name="service" value={s.id}
                defaultChecked={item ? item.serviceIds.includes(s.id) : selected?.id === s.id} />
              {s.name}{!s.active && " (inactive)"}
            </label>)}
            {!services.length && <p>No services in this workspace yet.</p>}
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <div className="register-actions">
            <button className="kit-btn kit-btn-primary">Save resource</button>
            <button type="button" className="kit-btn" onClick={() => edit()}>Cancel</button>
          </div>
        </form>
      </KitCard> : <>
        {serviceId && (selected ? <KitCard icon="services" title={selected.name} description="Edit any resource to add or remove this service.">
          {!requirements.length ? "No resources linked." : preview.satisfiable ? "All linked resources have capacity in the sample slot."
            : "Unavailable in the sample slot · " + preview.shortfalls.map(r => rows.find(row => row.resource.id === r.resourceId)?.resource.name).join(", ")}
        </KitCard> : <p role="alert">Service not found in this workspace.</p>)}
        <KitCard icon="resources" title={resourceId ? "Resource details" : "Bookable units"}
          description={"Sample availability · " + formatSlot(SAMPLE_SLOT.start, SAMPLE_SLOT.end) + " UTC"}>
          {!resourceId && <fieldset className="owp-filters">
            <label>Find resources<input type="search" value={query} placeholder="Name or type" onChange={event => setQuery(event.target.value)} /></label>
          </fieldset>}
          {!visible.length && <p role="status">{resourceId ? "Resource not found in this workspace." : query ? "No matching resources." : "No resources yet."}</p>}
          <div className="owp-media-grid">
            {visible.map(({resource: r, serviceIds}) => {
              const remaining = resourceAvailability(r, reservations, SAMPLE_SLOT, SAMPLE_NOW);
              const linked = services.filter(s => serviceIds.includes(s.id));
              return <article className="owp-asset" key={r.id} data-testid={"resource-" + r.id}>
                <KitPill tone={r.active ? "green" : "grey"}>{r.active ? "Active" : "Inactive"}</KitPill>
                <h3>{r.name}</h3>
                <p>{kinds[r.kind]} · {r.mode === "exclusive" ? "Exclusive" : "Pooled"}</p>
                <p><strong data-testid={"avail-" + r.id}>{remaining}/{effectiveCapacity(r)}</strong> units available</p>
                <div><strong>Linked services</strong>
                  {linked.length ? <ul>{linked.map(s => <li key={s.id}><Link to={"/services/" + s.id}>{s.name}</Link></li>)}</ul> : <p>None</p>}
                </div>
                <div className="register-actions">
                  {owner && <button className="kit-btn" onClick={() => edit({resource: r, serviceIds})}>Edit resource</button>}
                  {!resourceId && <Link className="owp-open" to={"?resourceId=" + encodeURIComponent(r.id)}>Details</Link>}
                </div>
                {resourceId && <div><strong>Reservations in the sample slot</strong>
                  {reservations.some(v => v.resourceId === r.id)
                    ? reservations.filter(v => v.resourceId === r.id).map(v => <p key={v.id}>{v.status === "held" ? "Held" : "Confirmed"} · {v.quantity ?? 1} unit</p>)
                    : <p>None</p>}</div>}
              </article>;
            })}
          </div>
        </KitCard>
      </>}
  </div>;
}
