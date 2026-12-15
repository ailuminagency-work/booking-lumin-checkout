import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentsPage } from "./Documents";

afterEach(cleanup);
it("shows an unavailable register and preview instead of implying sample data, delivery, or issuance", () => {
  render(<MemoryRouter><DocumentsPage /></MemoryRouter>);
  expect(screen.getByRole("heading", { name: "Invoices & documents" })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("No document source connected");
  expect(screen.getByText("No document to preview")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
it("provides a safe handoff to bookings for connected test invoices", () => {
  render(<MemoryRouter><DocumentsPage connected /></MemoryRouter>);
  expect(screen.getByRole("link", { name: "Go to bookings" })).toHaveAttribute("href", "/bookings");
  expect(screen.queryByRole("button")).toBeNull();
});
