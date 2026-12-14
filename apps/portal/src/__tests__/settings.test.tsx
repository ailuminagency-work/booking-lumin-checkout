import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { SettingsPage } from "../pages/Settings";
import { createStore, demoContext, type PortalStore } from "../data/mockTenant";

afterEach(cleanup);

function renderSettings(store = createStore()) {
  render(
    <PortalProvider ctx={demoContext} store={store}>
      <SettingsPage />
    </PortalProvider>,
  );
  return store;
}

const settingsEvents = (store: PortalStore) => store.events.filter((e) => e.name === "tenant.settings_updated");
const tenantName = (store: PortalStore) => store.tenants.find((t) => t.id === demoContext.tenantId)!.name;

describe("Business settings", () => {
  it("records one change per committed edit, not one per keystroke", () => {
    const store = renderSettings();
    const before = settingsEvents(store).length;
    const input = screen.getByLabelText("Business name");

    for (const value of ["Demo Services Co A", "Demo Services Co AB", "Demo Services Co ABC"]) {
      fireEvent.change(input, { target: { value } });
    }

    // Typing alone changes nothing and records nothing.
    expect(tenantName(store)).toBe("Demo Services Co");
    expect(settingsEvents(store)).toHaveLength(before);

    fireEvent.blur(input);

    expect(tenantName(store)).toBe("Demo Services Co ABC");
    expect(settingsEvents(store)).toHaveLength(before + 1);
  });

  it("saves once through the Save button and then disables it", () => {
    const store = renderSettings();
    const before = settingsEvents(store).length;
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Saved Studio" } });
    const save = screen.getByRole("button", { name: "Save name" });
    expect(save).toBeEnabled();

    fireEvent.click(save);

    expect(tenantName(store)).toBe("Saved Studio");
    expect(settingsEvents(store)).toHaveLength(before + 1);
    expect(screen.getByRole("button", { name: "Save name" })).toBeDisabled();
  });

  it("commits on Enter and keeps the previous name when the field is emptied", () => {
    const store = renderSettings();
    const before = settingsEvents(store).length;
    const input = screen.getByLabelText("Business name");

    fireEvent.change(input, { target: { value: "Renamed Studio" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(tenantName(store)).toBe("Renamed Studio");
    expect(settingsEvents(store)).toHaveLength(before + 1);

    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.blur(input);

    expect(tenantName(store)).toBe("Renamed Studio");
    expect(input).toHaveValue("Renamed Studio");
    expect(settingsEvents(store)).toHaveLength(before + 1);
  });
});
