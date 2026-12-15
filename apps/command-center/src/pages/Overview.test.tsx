import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Overview from "./Overview";

describe("Platform overview", () => {
  it("keeps chart values and period links scoped", () => {
    render(<MemoryRouter><Overview /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Activity period'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Merchant volume' }));
    expect(screen.getByRole('img')).toHaveAccessibleName(/Merchant volume over 3 months/);
    fireEvent.click(screen.getByText('View monthly values'));
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.getByText('Bookings this month').closest('a')?.search).toMatch(/^\?month=\d{4}-\d{2}$/);
  });
  it("keeps merchant volume and platform revenue visibly separate", () => {
    render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>,
    );
    expect(screen.getByText("GMV this month")).toBeInTheDocument();
    expect(screen.getByText("Platform revenue this month")).toBeInTheDocument();
    expect(screen.getByText(/merchant volume — not Lumin revenue/i)).toBeInTheDocument();
  });

  it("builds the attention queue from recorded observations only", () => {
    render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>,
    );
    expect(screen.getByText("Operational attention")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View health" })).toHaveAttribute("href", "/health");
    // Non-ok adapters surface as real items with their recorded error counts.
    expect(screen.getAllByText(/Integration issue —/i).length).toBeGreaterThanOrEqual(1);
  });

  it("states honestly that service incidents are not tracked", () => {
    render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>,
    );
    expect(screen.getAllByText("Service incidents").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText(/no incident records exist in this dataset/i).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("does not claim a per-booking register it cannot show", () => {
    render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(
        /Individual reservation references, offerings, and payment states are not part of this dataset/i,
      ),
    ).toBeInTheDocument();
  });
});
