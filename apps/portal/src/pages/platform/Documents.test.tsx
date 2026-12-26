import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentsPage } from "./Documents";

afterEach(cleanup);

function view(connected = false) {
  const page=render(<MemoryRouter><DocumentsPage connected={connected} /></MemoryRouter>);
  fireEvent.click(screen.getByText("Which invoice features are unavailable?"));
  return page;
}

function section(name: string) {
  return screen.getByRole("heading", { name }).closest("section")!;
}

describe("Owner 21 — Invoices & documents", () => {
  it("shows an unavailable register and preview instead of implying sample data, delivery, or issuance", () => {
    view();
    expect(screen.getByRole("heading", { name: "Invoices & documents" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("No document source connected");
    expect(screen.getByText("No document to preview")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps the register filters out because there are no document records to filter", () => {
    view();
    const register = section("Document register");
    expect(within(register).queryByRole("searchbox")).toBeNull();
    expect(within(register).queryByRole("combobox")).toBeNull();
    expect(within(register).getByText(/Search, type and status filters are not offered/)).toBeVisible();
    // No invented document number, tax or payment state is rendered.
    expect(within(register).getByText(/no document, type, linked booking or status can be listed/)).toBeVisible();
  });

  it("states every required document state as not reported rather than showing a fabricated state", () => {
    view();
    const states = section("Document states");
    for (const state of ["Draft", "Issue failed", "PDF unavailable", "Delivery failed", "Void rules"]) {
      expect(within(states).getByText(state)).toBeVisible();
    }
    expect(within(states).getAllByText("Not reported in this workspace")).toHaveLength(5);
    expect(within(states).getByText(/Delivery is separate from issuance/)).toBeVisible();
  });

  it("labels the preview values as unavailable instead of zero, empty or sample content", () => {
    view();
    const preview = section("Document preview");
    for (const field of ["Service", "Total", "State"]) {
      expect(within(preview).getByText(field)).toBeVisible();
    }
    expect(within(preview).getAllByText("Unavailable")).toHaveLength(3);
    expect(within(preview).getByText(/PDF rendering and delivery history are unavailable/)).toBeVisible();
    expect(within(preview).getByText(/Issuance and delivery stay separate/)).toBeVisible();
  });

  it("lists each unsupported document action with the authority it needs and no inert control", () => {
    view();
    const actions = section("Not offered here");
    for (const action of ["New document", "Issue", "Send", "Download", "Void"]) {
      expect(within(actions).getByText(action)).toBeVisible();
    }
    expect(within(actions).getAllByText("Not offered")).toHaveLength(5);
    expect(within(actions).queryByRole("button")).toBeNull();
    expect(within(actions).queryByRole("link")).toBeNull();
  });

  it("provides a safe handoff to bookings for connected test invoices", () => {
    view(true);
    expect(screen.getByRole("link", { name: "Go to bookings" })).toHaveAttribute("href", "/bookings");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("explains the demo has no booking-scoped document capability", () => {
    view();
    expect(screen.getByText(/no booking-scoped document capability/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Go to bookings" })).toBeNull();
  });
});
