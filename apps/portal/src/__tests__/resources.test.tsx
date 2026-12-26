import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { createStore, demoContext, otherContext } from "../data/mockTenant";
import { readDemoResources } from "../data/resources";
import { ResourcesPage } from "../pages/Resources";

afterEach(() => { cleanup(); localStorage.clear(); });

function show(query = "", ctx = demoContext) {
  return render(<MemoryRouter initialEntries={["/services/resources" + query]}>
    <PortalProvider ctx={ctx} store={createStore()}><ResourcesPage /></PortalProvider>
  </MemoryRouter>);
}

describe("Resources view", () => {
  it("shows resource-derived availability for the sample slot", () => {
    show();
    expect(screen.getByTestId("avail-res-crew-a")).toHaveTextContent("2/3");
    expect(screen.getByTestId("avail-res-bay-1")).toHaveTextContent("0/1");
    expect(screen.getByTestId("avail-res-van-1")).toHaveTextContent("1/1");
  });

  it("creates, assigns, reloads, edits and previews a scoped service requirement", () => {
    const service = createStore().services.find(s => s.tenantId === demoContext.tenantId)!;
    const url = "?serviceId=" + service.id;
    const view = show(url);
    fireEvent.click(screen.getByRole("button", {name:"Add resource"}));
    fireEvent.change(screen.getByLabelText("Resource name"), {target:{value:"Bay team"}});
    fireEvent.change(screen.getByLabelText("Capacity model"), {target:{value:"pooled"}});
    fireEvent.change(screen.getByLabelText("Capacity"), {target:{value:"5"}});
    expect(screen.getByRole("checkbox", {name:service.name})).toBeChecked();
    fireEvent.click(screen.getByRole("button", {name:"Save resource"}));
    expect(screen.getByText(/All linked resources have capacity/)).toBeVisible();
    view.unmount();
    const next = show(url);
    const row = within(screen.getByText("Bay team").closest("article")!);
    expect(row.getByText("5/5")).toBeVisible();
    expect(row.getByRole("link", {name:service.name})).toHaveAttribute("href", "/services/" + service.id);
    fireEvent.click(row.getByText("Edit resource"));
    fireEvent.click(screen.getByRole("checkbox", {name:"Active"}));
    fireEvent.click(screen.getByRole("button", {name:"Save resource"}));
    expect(screen.getByText(/Unavailable in the sample slot/)).toHaveTextContent("Bay team");
    expect(screen.getByText("0/5")).toBeVisible();
    next.unmount();
    show("", otherContext);
    expect(screen.queryByText("Bay team")).toBeNull();
    expect(screen.queryByText("Field crew")).toBeNull();
  });

  it("keeps the original on cancel and guards a write after a change in another tab", () => {
    show("?resourceId=res-crew-a");
    fireEvent.click(screen.getByText("Edit resource"));
    fireEvent.change(screen.getByLabelText("Resource name"), {target:{value:"Draft"}});
    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.getByText("Field crew")).toBeVisible();
    fireEvent.click(screen.getByText("Edit resource"));
    localStorage.setItem("lumin.demo.resources.v1:" + demoContext.tenantId, "[]");
    fireEvent.click(screen.getByText("Save resource"));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save");
    expect(readDemoResources(demoContext.tenantId)).toEqual([]);
  });
});
