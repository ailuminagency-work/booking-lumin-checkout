import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Businesses from "./Businesses";
import { PLATFORM_DATASET } from "../data/platformData";

const PAGE_SIZE = 10;
const tenants = PLATFORM_DATASET.tenants;

function renderDirectory() {
  return render(
    <MemoryRouter>
      <Businesses />
    </MemoryRouter>,
  );
}

function openHrefs() {
  return screen
    .getAllByRole("link", { name: "Open" })
    .map((link) => link.getAttribute("href"));
}

describe("Businesses directory", () => {
  it("renders a bounded first page with an Open link to each exact record", () => {
    renderDirectory();
    const hrefs = openHrefs();
    expect(hrefs).toHaveLength(PAGE_SIZE);
    for (const href of hrefs) {
      expect(href).toMatch(/^\/businesses\/[0-9a-f-]{36}$/);
    }
    expect(hrefs).toContain(`/businesses/${tenants[0]?.id}`);
  });

  it("pages through the recorded directory and reports the visible range", () => {
    renderDirectory();
    expect(screen.getByText(/Showing 1–10 of 14/)).toBeInTheDocument();
    const previous = screen.getByRole("button", { name: "Previous" });
    expect(previous).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/Showing 11–14 of 14/)).toBeInTheDocument();
    expect(openHrefs()).toHaveLength(tenants.length - PAGE_SIZE);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByText(/Showing 1–10 of 14/)).toBeInTheDocument();
  });

  it("searches the recorded directory by name and clears filters", () => {
    renderDirectory();
    const aurora = tenants[0];
    if (!aurora) throw new Error("fixture tenant missing");
    fireEvent.change(screen.getByLabelText("Search businesses"), {
      target: { value: aurora.slug },
    });
    expect(openHrefs()).toEqual([`/businesses/${aurora.id}`]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(openHrefs()).toHaveLength(PAGE_SIZE);
    expect(screen.getByText(/Showing 1–10 of 14/)).toBeInTheDocument();
  });

  it("keeps the status filter working alongside search", () => {
    renderDirectory();
    fireEvent.click(screen.getByRole("button", { name: "Inactive" }));
    const inactive = tenants.filter((t) => t.status === "inactive").length;
    expect(openHrefs()).toHaveLength(inactive);
  });

  it("filters by the recorded plan assignment", () => {
    renderDirectory();
    const plan = tenants[0]?.planMinorUnits;
    if (typeof plan !== "number") throw new Error("fixture plan missing");
    fireEvent.change(screen.getByLabelText("Plan"), { target: { value: String(plan) } });
    expect(openHrefs()).toHaveLength(tenants.filter((t) => t.planMinorUnits === plan).length);
  });

  it("scopes plan and usage deep links to the row's own business id", () => {
    renderDirectory();
    const row = screen.getAllByRole("row").find((tr) => within(tr).queryByText(tenants[0]?.name ?? ""));
    if (!row) throw new Error("fixture row missing");
    const planLink = within(row).getByRole("link", { name: /^Plan for / });
    expect(planLink).toHaveAttribute("href", `/subscriptions?business=${tenants[0]?.id}`);
    const usageLink = within(row).getByRole("link", { name: /^Usage for / });
    expect(usageLink).toHaveAttribute("href", `/usage?business=${tenants[0]?.id}`);
  });

  it("never links to a business id that is not in the recorded directory", () => {
    renderDirectory();
    const ids = new Set(tenants.map((t) => t.id));
    const hrefs = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href") ?? "")
      .filter((href) => href.startsWith("/businesses/"));
    for (const href of hrefs) {
      expect(ids.has(href.replace("/businesses/", ""))).toBe(true);
    }
  });
});
