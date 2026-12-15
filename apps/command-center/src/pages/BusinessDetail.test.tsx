import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import BusinessDetail from "./BusinessDetail";
import { PLATFORM_DATASET } from "../data/platformData";

const aurora = PLATFORM_DATASET.tenants[0];

function renderDetail(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/businesses/${id}`]}>
      <Routes>
        <Route path="/businesses/:businessId" element={<BusinessDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("BusinessDetail", () => {
  it("renders the recorded identity and usage for a known business", () => {
    if (!aurora) throw new Error("fixture tenant missing");
    renderDetail(aurora.id);

    expect(screen.getByRole("heading", { name: aurora.name })).toBeInTheDocument();
    expect(screen.getByText(aurora.id)).toBeInTheDocument();
    expect(screen.getByText(aurora.slug)).toBeInTheDocument();
    expect(screen.getByText("Operational summary")).toBeInTheDocument();
    expect(screen.getByText("Business-scoped events")).toBeInTheDocument();
    expect(screen.getByText("Administrative context")).toBeInTheDocument();
  });

  it("marks per-business provider status and support cases unavailable instead of faking them", () => {
    renderDetail(aurora?.id ?? "");
    expect(
      screen.getAllByText(/Provider health is recorded platform-wide, not per business./i).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText(/Support case records are not part of this dataset./i).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("shows an explicit not-found state for an unknown business", () => {
    renderDetail("00000000-0000-4000-8000-000000000000");
    expect(screen.getByRole("heading", { name: "Business not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Back to the business directory/i })).toHaveAttribute(
      "href",
      "/businesses",
    );
  });

  it("never offers impersonation or tenant edit controls", () => {
    const { container } = renderDetail(aurora?.id ?? "");
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/impersonate|sign in as|edit tenant|delete business/i);
  });
});
