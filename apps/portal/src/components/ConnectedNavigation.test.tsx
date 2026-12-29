import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalShell } from "./Layout";
import { PortalRoutes } from "./PortalRoutes";

afterEach(cleanup);

function shell(path: string, props: Partial<Parameters<typeof PortalShell>[0]> = {}) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <PortalShell mode="connected" tenantName="Harbor Detailing" roleLabel="Owner" {...props}>
        <p>content</p>
      </PortalShell>
    </MemoryRouter>,
  );
  return within(screen.getByRole("navigation", { name: "Portal sections" }));
}

describe("connected sidebar", () => {
  it("keeps media under Resources with a single active destination", () => {
    const nav = shell("/media", { connectedDestinations: ["/media", "/services/resources"] });
    expect(nav.getByRole("link", {name:"Resources", current:"page"})).toHaveAttribute("href","/services/resources");
    expect(nav.queryByRole("link",{name:"Media"})).toBeNull();
  });

  it("opens Resources directly at media when inventory is unavailable", () => {
    const nav = shell("/media", {connectedDestinations:["/media"]});
    expect(nav.getByRole("link",{name:"Resources", current:"page"})).toHaveAttribute("href","/media");
  });

  it("keeps processor settings anchored to the payment workspace", () => {
    const nav = shell("/settings/payments", {showPayments:true});
    expect(nav.getByRole("link",{name:"Payments", current:"page"})).toHaveAttribute("href","/payments");
  });
  it("lists only the destinations the workspace reports as live, in the finished order", () => {
    const nav = shell("/", {
      showPayments: true,
      connectedDestinations: ["/calendar", "/customers", "/leads", "/calendar/availability", "/analytics", "/integrations"],
    });
    expect(nav.getAllByRole("link").map(link => link.textContent)).toEqual([
      "Home", "Calendar", "Bookings", "Customers", "Leads",
      "Booking Form", "Services", "Availability",
      "Payments", "Analytics", "Integrations", "Settings",
    ]);
    // Screens with no connected source are not offered.
    for (const absent of ["Workforce", "Media", "Documents", "Communications", "Resources", "Booking Journey"])
      expect(nav.queryByRole("link", { name: absent })).toBeNull();
  });

  it("keeps the five base destinations when nothing more is live", () => {
    const nav = shell("/");
    expect(nav.getAllByRole("link").map(link => link.textContent))
      .toEqual(["Home", "Bookings", "Booking Form", "Services", "Settings"]);
  });

  it("sends Integrations to the connected settings screen and marks only that item current there", () => {
    const nav = shell("/settings/integrations", { connectedDestinations: ["/integrations"] });
    expect(nav.getByRole("link", { name: "Integrations" })).toHaveAttribute("href", "/settings/integrations");
    const current = nav.getAllByRole("link").filter(link => link.getAttribute("aria-current") === "page");
    expect(current.map(link => link.textContent)).toEqual(["Integrations"]);
  });

  it("marks Settings current on its other sections", () => {
    const nav = shell("/settings/business", { connectedDestinations: ["/integrations"] });
    const current = nav.getAllByRole("link").filter(link => link.getAttribute("aria-current") === "page");
    expect(current.map(link => link.textContent)).toEqual(["Settings"]);
  });

  it("marks Availability, not Calendar, current on the availability screen", () => {
    const nav = shell("/calendar/availability", { connectedDestinations: ["/calendar", "/calendar/availability"] });
    const current = nav.getAllByRole("link").filter(link => link.getAttribute("aria-current") === "page");
    expect(current.map(link => link.textContent)).toEqual(["Availability"]);
  });

  it("marks Availability current at both addresses of the availability screen whenever it is shown", () => {
    const live = ["/calendar", "/calendar/availability"];
    const currentAt = (path: string, connectedDestinations: string[]) => {
      const nav = shell(path, { connectedDestinations });
      const current = nav.getAllByRole("link").filter(link => link.getAttribute("aria-current") === "page").map(link => link.textContent);
      cleanup();
      return current;
    };
    // The calendar's own "Availability settings" links open /settings/availability.
    expect(currentAt("/settings/availability", live)).toEqual(["Availability"]);
    expect(currentAt("/settings/availability/", live)).toEqual(["Availability"]);
    expect(currentAt("/calendar/availability", live)).toEqual(["Availability"]);
    // Without an Availability item the screen stays under Settings, and Settings' other sections are unchanged.
    expect(currentAt("/settings/availability", ["/calendar"])).toEqual(["Settings"]);
    expect(currentAt("/settings", live)).toEqual(["Settings"]);
    expect(currentAt("/settings/business", live)).toEqual(["Settings"]);
    expect(currentAt("/calendar", live)).toEqual(["Calendar"]);
  });

  it("keeps the Management heading when Payments is not shown", () => {
    shell("/");
    const groups = [...document.querySelectorAll("#portal-nav .nav-group")].map(node => node.textContent);
    expect(groups).toEqual(["Workspace", "Business", "Management"]);
  });
});

describe("demo sidebar", () => {
  it("marks exactly one item current on a nested destination", () => {
    render(
      <MemoryRouter initialEntries={["/services/resources"]}>
        <PortalShell mode="demo" tenantName="Demo Services Co" roleLabel="Owner"><p>content</p></PortalShell>
      </MemoryRouter>,
    );
    const nav = within(screen.getByRole("navigation", { name: "Portal sections" }));
    const current = nav.getAllByRole("link").filter(link => link.getAttribute("aria-current") === "page");
    expect(current.map(link => link.textContent)).toEqual(["Resources"]);
  });

  it("does not move the current item at /settings/availability, which is not the availability screen there", () => {
    render(
      <MemoryRouter initialEntries={["/settings/availability"]}>
        <PortalShell mode="demo" tenantName="Demo Services Co" roleLabel="Owner"><p>content</p></PortalShell>
      </MemoryRouter>,
    );
    const nav = within(screen.getByRole("navigation", { name: "Portal sections" }));
    const current = nav.getAllByRole("link").filter(link => link.getAttribute("aria-current") === "page");
    expect(current.map(link => link.textContent)).toEqual(["Settings"]);
  });
});

describe("connected routes", () => {
  function routes(path: string, props: Partial<Parameters<typeof PortalRoutes>[0]> = {}) {
    render(
      <MemoryRouter initialEntries={[path]}>
        <PortalRoutes mode="connected" {...props} />
      </MemoryRouter>,
    );
  }

  it("exposes the section switch only for authorized workspaces with both sources", () => {
    const pages = {inventory:<p>Catalog</p>, media:<p>Library</p>};
    routes("/media",pages);
    expect(screen.queryByRole("navigation",{name:"Resource sections"})).toBeNull();
    cleanup();
    routes("/media",{...pages,canSwitchResources:true});
    const nav=within(screen.getByRole("navigation",{name:"Resource sections"}));
    expect(nav.getByRole("link",{name:"Equipment & inventory"})).toHaveAttribute("href","/services/resources");
    expect(nav.getByRole("link",{name:"Media library",current:"page"})).toHaveAttribute("href","/media");
  });

  it("opens the live composer from the demo composer's path", async () => {
    routes("/booking-journey", { journey: <h1>Live composer</h1> });
    expect(await screen.findByRole("heading", { name: "Live composer" })).toBeInTheDocument();
  });

  it("keeps the composer path unavailable when no composer is live", async () => {
    routes("/booking-journey");
    expect(await screen.findByText("This section is not available yet.")).toBeInTheDocument();
  });

  it("renders the connected analytics screen when one is provided and never the demo page otherwise", async () => {
    routes("/analytics", { analytics: <h1>Live analytics</h1> });
    expect(await screen.findByRole("heading", { name: "Live analytics" })).toBeInTheDocument();
  });

  it("shows analytics as unavailable without a connected source", async () => {
    routes("/analytics");
    expect(await screen.findByText("This section is not available yet.")).toBeInTheDocument();
  });

  it("answers a lead address with an unavailable page when lead records are not live", async () => {
    routes("/leads/abc");
    expect(await screen.findByRole("heading", { name: "Lead detail" })).toBeInTheDocument();
    expect(screen.getByText("This section is not available yet.")).toBeInTheDocument();
  });
});
