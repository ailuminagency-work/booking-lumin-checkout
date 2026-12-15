import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Businesses from "./Businesses";
import { PLATFORM_DATASET } from "../data/platformData";

describe("Businesses directory", () => {
  it("renders every recorded business with an Open link to its exact record", () => {
    render(
      <MemoryRouter>
        <Businesses />
      </MemoryRouter>,
    );
    const links = screen.getAllByRole("link", { name: "Open" });
    expect(links).toHaveLength(PLATFORM_DATASET.tenants.length);
    const aurora = PLATFORM_DATASET.tenants[0];
    if (!aurora) throw new Error("fixture tenant missing");
    expect(
      links.some((link) => link.getAttribute("href") === `/businesses/${aurora.id}`),
    ).toBe(true);
  });

  it("searches the recorded directory by name and clears filters", () => {
    render(
      <MemoryRouter>
        <Businesses />
      </MemoryRouter>,
    );
    const aurora = PLATFORM_DATASET.tenants[0];
    if (!aurora) throw new Error("fixture tenant missing");
    fireEvent.change(screen.getByLabelText("Search businesses"), {
      target: { value: aurora.slug },
    });
    expect(screen.getAllByRole("link", { name: "Open" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getAllByRole("link", { name: "Open" })).toHaveLength(
      PLATFORM_DATASET.tenants.length,
    );
  });

  it("keeps the status filter working alongside search", () => {
    render(
      <MemoryRouter>
        <Businesses />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Inactive" }));
    const inactive = PLATFORM_DATASET.tenants.filter((t) => t.status === "inactive").length;
    expect(screen.getAllByRole("link", { name: "Open" })).toHaveLength(inactive);
  });
});
