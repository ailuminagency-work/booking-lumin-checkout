import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { portalMediaLibrary } from "../data/media";
import { listServices, serviceImage } from "../data/api";
import { createStore, demoContext, otherContext } from "../data/mockTenant";
import { restoreDemoPortalServices } from "../demo-onboarding/demoPortalPersist";
import { MediaLibraryPage } from "./MediaLibrary";

afterEach(() => { cleanup(); localStorage.clear(); });

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const image = (name: string) => new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], name, {type:"image/png"});
function show(store = createStore(), ctx = demoContext) {
  return render(<MemoryRouter><PortalProvider store={store} ctx={ctx}><MediaLibraryPage /></PortalProvider></MemoryRouter>);
}
function upload(file: File) {
  fireEvent.change(screen.getByLabelText("Upload image"), {target:{files:[file]}});
  fireEvent.submit(screen.getByText("Add asset").closest("form")!);
}

describe("Demo media library", () => {
  it("explains where demo data lives and exposes no invented URLs for any sample", () => {
    show();
    expect(screen.getByRole("note")).toHaveTextContent("Images stay in this browser");
    for (const entry of portalMediaLibrary) {
      const row = within(screen.getByTestId("asset-" + entry.asset.id));
      expect(row.getByTestId("variants-" + entry.asset.id)).toHaveTextContent(entry.variantCount + " planned");
      expect(row.queryByRole("link")).toBeNull();
    }
  });

  it("uploads and copies a real image to a service, persists both, and keeps an independent copy on delete", async () => {
    const store = createStore();
    const service = listServices(demoContext, store)[0]!;
    const view = show(store);
    fireEvent.change(screen.getByLabelText("Alt text"), {target:{value:"Exterior"}});
    upload(image("photo.png"));
    const row = within((await screen.findByAltText("Exterior")).closest("article")!);
    expect(row.getByRole("link", {name:"Download"})).toHaveAttribute("href", "data:image/png;base64," + png);
    fireEvent.click(row.getByText("Manage"));
    fireEvent.change(row.getByLabelText("Service"), {target:{value:service.id}});
    fireEvent.click(row.getByText("Use as cover"));
    await screen.findByText("Cover saved for " + service.name + " in this browser.");
    view.unmount();
    const restored = createStore();
    restoreDemoPortalServices(restored);
    const second = show(restored);
    const copy = within(screen.getByAltText("Exterior").closest("article")!);
    fireEvent.click(copy.getByText("View metadata"));
    expect(copy.getByRole("link", {name:service.name})).toHaveAttribute("href", "/services/" + service.id);
    fireEvent.click(copy.getByText("Manage"));
    fireEvent.click(copy.getByText("Delete"));
    expect(screen.getByAltText("Exterior")).toBeVisible();
    fireEvent.click(copy.getByText("Confirm delete"));
    await screen.findByText("Asset removed from this browser.");
    expect(screen.queryByAltText("Exterior")).toBeNull();
    expect(serviceImage(demoContext, service.id, restored)).toBe("data:image/png;base64," + png);
    second.unmount();
    show();
    expect(screen.queryByAltText("Exterior")).toBeNull();
  });

  it("rejects invalid data and replaces a sample for just this tenant", async () => {
    const view = show();
    upload(new File(["wrong"], "bad.png", {type:"image/png"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a valid");
    const item = portalMediaLibrary[0]!;
    const row = within(screen.getByTestId("asset-" + item.asset.id));
    fireEvent.click(row.getByText("Manage"));
    fireEvent.change(row.getByLabelText("Replace " + item.label), {target:{files:[image("van.png")]}});
    fireEvent.submit(row.getByText("Replace image").closest("form")!);
    expect(await row.findByAltText("van.png")).toBeVisible();
    view.unmount();
    show(createStore(), otherContext);
    expect(screen.queryByText("van.png")).toBeNull();
    expect(screen.queryByText(item.label)).toBeNull();
  });
});
