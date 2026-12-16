import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { SettingsPage } from "../pages/Settings";
import { createStore, demoContext, type PortalStore } from "../data/mockTenant";

afterEach(cleanup);

function renderSettings(ctx = demoContext, store = createStore()) {
  render(<MemoryRouter><PortalProvider ctx={ctx} store={store}><SettingsPage /></PortalProvider></MemoryRouter>);
  return store;
}
const events = (store: PortalStore) => store.events.filter(e => e.name === "tenant.settings_updated");
const tenant = (store: PortalStore) => store.tenants.find(t => t.id === demoContext.tenantId)!;
const save = () => screen.getByRole("button", { name: "Save changes" });

describe("Business settings", () => {
  it("saves the exact changed demo fields once and reads back the saved profile on remount", () => {
    const store = renderSettings();
    const before = events(store).length;
    const name = screen.getByLabelText("Business name");
    fireEvent.change(name, { target: { value: "Saved Studio" } });
    fireEvent.blur(name);
    fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "Europe/London" } });
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "EUR" } });
    expect(tenant(store).name).toBe("Demo Services Co");
    expect(events(store)).toHaveLength(before);
    fireEvent.click(save());
    expect(tenant(store)).toMatchObject({ name: "Saved Studio", timezone: "Europe/London", currency: "EUR" });
    expect(events(store)).toHaveLength(before + 1);
    expect(events(store).at(-1)?.data).toEqual({ fields: ["name", "timezone", "currency"] });
    expect(save()).toBeDisabled();
    cleanup();
    renderSettings(demoContext, store);
    expect(screen.getByLabelText("Business name")).toHaveValue("Saved Studio");
  });

  it("validates before saving and cancels back to saved values", () => {
    const store = renderSettings();
    const before = events(store).length;
    const name = screen.getByLabelText("Business name");
    fireEvent.change(name, { target: { value: "   " } });
    fireEvent.click(save());
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a business name");
    expect(name).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(name).toHaveValue("Demo Services Co");
    expect(events(store)).toHaveLength(before);
  });

  it("does not present writable fields or simulated notification toggles to staff", () => {
    renderSettings({ ...demoContext, role: "BUSINESS_STAFF" });
    expect(screen.getByLabelText("Business name")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
