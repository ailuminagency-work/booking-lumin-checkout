import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { PortalProvider } from "../../components/PortalProvider";
import { createStore, demoContext } from "../../data/mockTenant";
import { OperatorPage } from "./Operator";

afterEach(cleanup);

describe("Operator headline", () => {
  it("says what the page shows instead of promising an AI capability that is not connected", () => {
    render(<MemoryRouter><PortalProvider ctx={demoContext} store={createStore()}><OperatorPage /></PortalProvider></MemoryRouter>);
    const header = screen.getByRole("heading", { level: 1, name: "Booking Lumin Operator AI" }).closest("header")!;
    expect(header).toHaveTextContent("Operator service status, workspace context and the manual screens to use instead.");
    expect(screen.queryByText(/intelligence|controlled execution/i)).toBeNull();
    // The very next line still states the missing capability.
    expect(screen.getByText(/Missing capability · the operator service is not connected/)).toBeInTheDocument();
  });
});
