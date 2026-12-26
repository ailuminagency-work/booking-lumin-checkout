import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PortalProvider } from "../../components/PortalProvider";
import { PortalRoutes } from "../../components/PortalRoutes";

afterEach(cleanup);
it("shows the demo workspace clock and switches from day to a seven-day view", async () => {
  render(<MemoryRouter initialEntries={["/calendar"]}><PortalProvider><PortalRoutes mode="demo" /></PortalProvider></MemoryRouter>);
  expect(await screen.findByRole("heading", { name: "Calendar", level: 1 })).toBeVisible();
  expect(screen.getByLabelText("Calendar date")).toHaveValue("2026-09-01");
  fireEvent.click(screen.getByRole("button", { name: "Week" }));
  expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(7);
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByLabelText("Calendar date")).toHaveValue("2026-09-08");
  fireEvent.click(screen.getByRole("button", { name: "Today" }));
  expect(screen.getByLabelText("Calendar date")).toHaveValue("2026-09-01");
});
it("keeps an unsupported connected calendar separate from demo booking records", () => {
  render(<MemoryRouter initialEntries={["/calendar"]}><PortalRoutes mode="connected" /></MemoryRouter>);
  expect(screen.getByRole("status")).toHaveTextContent("not available yet");
  expect(screen.queryByLabelText("Calendar date")).toBeNull();
});
