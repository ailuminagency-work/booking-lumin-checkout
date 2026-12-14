import { useState } from "react";
import { usePortal } from "../components/PortalProvider";
import { PageHeader } from "../components/ui";
import { getTenant, listMembers, updateTenantSettings } from "../data/api";

const TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Mexico_City",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Amsterdam",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Australia/Sydney",
] as const;

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "MXN", "BRL", "JPY"] as const;

export function SettingsPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const members = listMembers(ctx, store);
  // Typed text is committed once (blur or Enter) so one edit records one change.
  const [nameDraft, setNameDraft] = useState(tenant.name);

  function commitName() {
    const next = nameDraft.trim();
    if (!next) {
      setNameDraft(tenant.name);
      return;
    }
    if (next !== tenant.name) updateTenantSettings(ctx, { name: next }, store);
    setNameDraft(next);
  }

  return (
    <div>
      <PageHeader title="Business Settings" subtitle="Identity, locale, and team for this business." />

      <section className="panel" aria-label="Business identity">
        <div className="panel-header">
          <h2>Business</h2>
        </div>
        <div className="form-stack settings-form">
          <div className="name-row">
            <label className="field">
              <span id="business-name-label">Business name</span>
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitName();
                  }
                }}
                aria-labelledby="business-name-label"
                aria-describedby="business-name-hint"
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={commitName}
              disabled={nameDraft.trim() === tenant.name}
            >
              Save name
            </button>
          </div>
          <small className="field-hint" id="business-name-hint">
            Saves once when you press Save, leave the field, or press Enter.
          </small>
          <label className="field">
            <span>Timezone (IANA)</span>
            <select
              value={tenant.timezone}
              onChange={(e) => updateTenantSettings(ctx, { timezone: e.target.value }, store)}
            >
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
              {TIMEZONES.includes(tenant.timezone as (typeof TIMEZONES)[number]) ? null : (
                <option value={tenant.timezone}>{tenant.timezone}</option>
              )}
            </select>
          </label>
          <label className="field">
            <span>Currency (ISO 4217)</span>
            <select
              value={tenant.currency}
              onChange={(e) => updateTenantSettings(ctx, { currency: e.target.value }, store)}
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              {CURRENCIES.includes(tenant.currency as (typeof CURRENCIES)[number]) ? null : (
                <option value={tenant.currency}>{tenant.currency}</option>
              )}
            </select>
          </label>
          <div className="field">
            <span>Tenant ID</span>
            <output className="readonly-value" aria-label="Tenant ID (read-only)">
              <code>{tenant.id}</code>
            </output>
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Team members">
        <div className="panel-header">
          <h2>Members</h2>
          <span className="muted">Owners manage the business; staff can use the workspace.</span>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Role</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>{m.name}</td>
                  <td>{m.email}</td>
                  <td>
                    <span className={`badge role-${m.role.toLowerCase()}`}>
                      {m.role === "BUSINESS_OWNER" ? "Owner" : "Staff"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
