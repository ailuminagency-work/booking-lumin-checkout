import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import BusinessDetail from "./BusinessDetail";
import { PLATFORM_DATASET } from "../data/platformData";
import { failuresForTenant } from "../data/api";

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

  it("shows the blueprint's operational labels, including usage and support cases", () => {
    renderDetail(aurora?.id ?? "");
    const summary = screen
      .getByRole("heading", { name: "Operational summary" })
      .closest("article");
    if (!summary) throw new Error("operational summary panel missing");
    expect(within(summary).getByText("Provider status")).toBeInTheDocument();
    expect(within(summary).getByText("Usage")).toBeInTheDocument();
    expect(within(summary).getByText("Open support cases")).toBeInTheDocument();
  });

  it("scopes the subscription and usage deep links to this exact business id", () => {
    const id = aurora?.id ?? "";
    renderDetail(id);
    const subscriptionLinks = screen.getAllByRole("link", {
      name: new RegExp(`Subscription record for ${aurora?.name}`),
    });
    expect(subscriptionLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of subscriptionLinks) {
      expect(link).toHaveAttribute("href", `/subscriptions?business=${id}`);
    }
    const usageLinks = screen.getAllByRole("link", {
      name: new RegExp(`Usage for ${aurora?.name}`),
    });
    expect(usageLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of usageLinks) {
      expect(link).toHaveAttribute("href", `/usage?business=${id}`);
    }
  });

  it("scopes the audit feed even if this business has no events", () => {
    const id = aurora?.id ?? "";
    const hasEvents = failuresForTenant(id).length > 0;
    renderDetail(id);
    const auditLink = screen
      .getAllByRole("link")
      .find((link) => link.getAttribute("href") === `/audit?business=${id}`);
    expect(auditLink).toBeDefined();
    expect(
      screen.getByText(
        hasEvents
          ? new RegExp(`Recorded operational events for ${aurora?.name}`, "i")
          : /No recorded event names this business/i,
      ),
    ).toBeInTheDocument();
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
