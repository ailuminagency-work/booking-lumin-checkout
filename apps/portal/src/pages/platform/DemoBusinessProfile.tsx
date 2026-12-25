import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Tenant } from "@lumin/contracts";
import { usePortal } from "../../components/PortalProvider";
import { updateTenantSettings } from "../../data/api";
import { DEMO_TENANT_ID } from "../../data/mockTenant";
import { demoProfileSaved, saveDemoPortalServices } from "../../demo-onboarding/demoPortalPersist";
import { syncEmbedCatalogFromStore } from "../../demo-embed/catalog";
import { KitCard, KitPill } from "./kit";

const TIMEZONES = ["UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Mexico_City", "America/Sao_Paulo", "Europe/London", "Europe/Amsterdam", "Europe/Berlin", "Asia/Tokyo", "Australia/Sydney", ...Intl.supportedValuesOf?.("timeZone") ?? []];
const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "MXN", "BRL", "JPY"];
type Profile = Pick<Tenant, "name" | "timezone" | "currency">;

export function DemoBusinessProfile({ tenant }: { tenant: Tenant }) {
  const { ctx, store } = usePortal();
  const [draft, setDraft] = useState<Profile>(() => ({ name: tenant.name, timezone: tenant.timezone, currency: tenant.currency }));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [storagePending, setStoragePending] = useState(false);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const announce = useRef(false);
  const editable = ctx.role === "BUSINESS_OWNER";
  // Save stores the trimmed name, so a name that differs only by surrounding spaces is not a change.
  const dirty = draft.name.trim() !== tenant.name || draft.timezone !== tenant.timezone || draft.currency !== tenant.currency;
  const options = (values: string[], saved: string) => [...new Set([...values, saved])];
  useEffect(() => {
    // Save and Cancel disable themselves once nothing is left to save, which would drop keyboard focus
    // to the page. Focus moves to the message that says what happened instead.
    if (!announce.current || !notice) return;
    announce.current = false;
    noticeRef.current?.focus();
  }, [notice]);
  function change(values: Partial<Profile>) {
    setDraft(current => ({ ...current, ...values }));
    setNotice("");
    setError("");
  }
  function verifyStorage() {
    announce.current = true;
    if (tenant.id !== DEMO_TENANT_ID) {
      setNotice("Changes applied for this session only.");
      return;
    }
    const saved = demoProfileSaved(tenant);
    setStoragePending(!saved);
    if (!saved) {
      setNotice("Changes are active in this session. Browser storage could not be verified. Free space and retry before reloading.");
      return;
    }
    try {
      syncEmbedCatalogFromStore(ctx, store);
      setNotice("Changes saved in this browser.");
    } catch {
      setNotice("Profile saved in this browser. Open Booking Form to check the preview before sharing it.");
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || !dirty) return;
    const name = draft.name.trim();
    if (!name || name.length > 200) {
      setError("Enter a business name of 1–200 characters.");
      (event.currentTarget.elements.namedItem("businessName") as HTMLInputElement | null)?.focus();
      return;
    }
    const patch: Partial<Profile> = {};
    if (name !== tenant.name) patch.name = name;
    if (draft.timezone !== tenant.timezone) patch.timezone = draft.timezone;
    if (draft.currency !== tenant.currency) patch.currency = draft.currency;
    if (Object.keys(patch).length) {
      updateTenantSettings(ctx, patch, store);
      verifyStorage();
    }
    setDraft(current => ({ ...current, name }));
  }
  function cancel() {
    setDraft({ name: tenant.name, timezone: tenant.timezone, currency: tenant.currency });
    setError("");
    announce.current = true;
    setNotice("Unsaved changes discarded.");
  }

  return <KitCard id="profile" icon="building" title="Business profile" description="Manage identity, timezone and pricing defaults for this demo." actions={<KitPill>Local demo</KitPill>}>
    {!editable && <p className="owp-note">Only an owner can edit this demo profile.</p>}
    <form noValidate onSubmit={save} style={{ display: "grid", gap: 14 }}>
      <fieldset className="owp-filters" disabled={!editable} style={{ margin: 0 }}>
        <legend>Identity and locale</legend>
        <label>Business name<input name="businessName" required maxLength={200} value={draft.name}
          aria-invalid={!!error} aria-describedby={error ? "demo-business-name-error" : undefined}
          onChange={e => change({ name: e.target.value })} /></label>
        <label>Timezone<select value={draft.timezone} onChange={e => change({ timezone: e.target.value })}>
          {options(TIMEZONES, tenant.timezone).map(zone => <option key={zone}>{zone}</option>)}
        </select></label>
        <label>Currency<select value={draft.currency} onChange={e => change({ currency: e.target.value })}>
          {options(CURRENCIES, tenant.currency).map(code => <option key={code}>{code}</option>)}
        </select></label>
      </fieldset>
      {error && <p role="alert" id="demo-business-name-error" style={{ margin: 0 }}>{error}</p>}
      {/* What the demo store really does with these values (data/api.ts): every booking time is formatted in the
          tenant timezone, template services take the tenant currency, and the revenue and lifetime value sums
          add booking amounts and label the sum with the tenant currency. */}
      <p className="kit-hint">Changing the timezone changes how every booking time is displayed, existing bookings included.
        {" "}Changing the currency sets it for services added from templates and relabels the dashboard revenue and customer
        {" "}lifetime value totals without converting them. Each stored booking and service keeps its original currency.
        {" "}The demo booking form uses the new currency. Review prices before sharing it.</p>
      {editable && <div className="kit-page-actions" role="group" aria-label="Profile actions">
        <button type="submit" className="btn btn-primary" disabled={!dirty}>Save changes</button>
        <button type="button" className="btn btn-secondary" disabled={!dirty} onClick={cancel}>Cancel</button>
      </div>}
      {notice && <p role="status" tabIndex={-1} ref={noticeRef} style={{ margin: 0 }}>{notice}</p>}
      {storagePending && editable && !dirty && <button type="button" className="kit-btn" onClick={() => {
        saveDemoPortalServices(store);
        verifyStorage();
      }}>Retry browser save</button>}
    </form>
  </KitCard>;
}
