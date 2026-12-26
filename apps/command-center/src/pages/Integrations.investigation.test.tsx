import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Integrations from "./Integrations";
import { adapterHealthSnapshots } from "../data/api";

function renderIntegrations(entry = "/integrations") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Integrations />
    </MemoryRouter>,
  );
}

function rowFor(provider: string) {
  const table = screen.getByRole("table", { name: "Sample provider observations" });
  const row = within(table).getAllByRole("row").find((tr) => within(tr).queryByText(provider));
  if (!row) throw new Error(`no row for ${provider}`);
  return row;
}

describe("Integrations investigation follows the clicked row (CC-17)", () => {
  it("opens the investigation for the provider whose Open button was pressed", () => {
    renderIntegrations();
    const [first, , , last] = adapterHealthSnapshots();
    if (!first || !last) throw new Error("fixture adapters missing");
    // The first provider is preselected, so clicking a different row must change the panel.
    expect(screen.getByRole("heading", { name: `Investigation — ${first.provider} (${first.kind})` })).toBeInTheDocument();

    fireEvent.click(within(rowFor(last.provider)).getByRole("button", { name: "Open" }));

    expect(screen.getByRole("heading", { name: `Investigation — ${last.provider} (${last.kind})` })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: `Investigation — ${first.provider} (${first.kind})` })).not.toBeInTheDocument();
    expect(within(rowFor(last.provider)).getByRole("button", { name: "Viewing" })).toHaveAttribute("aria-pressed", "true");
    expect(within(rowFor(first.provider)).getByRole("button", { name: "Open" })).toHaveAttribute("aria-pressed", "false");
    const panel = screen.getByRole("heading", { name: /^Investigation —/ }).closest("article")!;
    expect(within(panel).getByText(`${last.errorCount24h} errors in the last 24 hours`)).toBeInTheDocument();
  });

  it("describes each row's Open button by its provider", () => {
    renderIntegrations();
    for (const a of adapterHealthSnapshots()) {
      const button = within(rowFor(a.provider)).getByRole("button", { name: /^(Open|Viewing)$/ });
      expect(button).toHaveAccessibleDescription(a.provider);
    }
  });
});

describe("Integrations failure panel and error label (CC-11)", () => {
  it("presents the latest general failures as platform failures, not provider delivery issues", () => {
    renderIntegrations();
    expect(screen.queryByText(/delivery issues/i)).not.toBeInTheDocument();
    const heading = screen.getByRole("heading", { name: "Latest platform failures" });
    const panel = heading.closest("article")!;
    expect(within(panel).getByText(/Events do not name a provider/)).toBeInTheDocument();
    expect(within(panel).getByText(/exist only in the demo’s sample dataset/)).toBeInTheDocument();
  });

  it("labels the 24-hour error count as errors, not delivery state", () => {
    renderIntegrations();
    expect(screen.queryByText("Delivery state")).not.toBeInTheDocument();
    expect(screen.getByText("Errors (24h)", { selector: "dt" })).toBeInTheDocument();
  });
});
