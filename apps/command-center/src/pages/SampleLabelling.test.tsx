import { render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Audit from "./Audit";
import Bookings from "./Bookings";
import BusinessDetail from "./BusinessDetail";
import Businesses from "./Businesses";
import Economics from "./Economics";
import Health from "./Health";
import Integrations from "./Integrations";
import Overview from "./Overview";
import Permissions from "./Permissions";
import Release from "./Release";
import Subscriptions from "./Subscriptions";
import Support from "./Support";
import Usage from "./Usage";
import { PLATFORM_DATASET } from "../data/platformData";

const business = PLATFORM_DATASET.tenants[0]!;

function renderAt(element: ReactElement, entry = "/") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/businesses/:businessId" element={element} />
        <Route path="*" element={element} />
      </Routes>
    </MemoryRouter>,
  );
}

const SCREENS: Array<[string, ReactElement, string?]> = [
  ["Overview", <Overview />],
  ["Businesses", <Businesses />],
  ["Business record", <BusinessDetail />, `/businesses/${business.id}`],
  ["Bookings", <Bookings />],
  ["Economics", <Economics />],
  ["Subscriptions", <Subscriptions />],
  ["Subscriptions (scoped)", <Subscriptions />, `/subscriptions?business=${business.id}`],
  ["Usage", <Usage />],
  ["Usage (scoped)", <Usage />, `/usage?business=${business.id}`],
  ["System health", <Health />],
  ["Integrations", <Integrations />],
  ["Support", <Support />],
  ["Audit", <Audit />],
  ["Permissions", <Permissions />],
  ["Release", <Release />],
];

describe("demo copy never presents sample figures as recorded, live or real (N-CC-05, CC-05, CC-07, CC-08)", () => {
  it.each(SCREENS)("%s", (_name, element, entry) => {
    const { container } = renderAt(element, entry);
    const text = (container.textContent ?? "").replace(/\s+/g, " ");
    for (const forbidden of [
      /never (to )?a sample/i,
      /never fabricated/i,
      /never faked/i,
      /observed by the platform/i,
      /recorded income/i,
      /Recorded reconciliation/i,
      /reconciliation for/i,
      /webhook receipts/i,
      /Base44/i,
      /clears immediately/i,
      /COMMAND \d/,
    ]) {
      expect(text).not.toMatch(forbidden);
    }
    // Scope notes say "Sample data", never "Recorded data".
    for (const tag of container.querySelectorAll(".note-tag")) {
      expect(tag.textContent).toMatch(/^Sample data/);
    }
  });
});

describe("per-business drilldowns are labelled as sample-only (N-CC-04)", () => {
  const notes = (container: HTMLElement) =>
    Array.from(container.querySelectorAll(".sample-only-note")).map((n) => (n.textContent ?? "").replace(/\s+/g, " "));

  it.each([
    ["Businesses", <Businesses />, undefined, 1],
    ["Business record", <BusinessDetail />, `/businesses/${business.id}`, 1],
    ["Bookings", <Bookings />, undefined, 1],
    ["Economics", <Economics />, undefined, 1],
    ["Subscriptions", <Subscriptions />, undefined, 1],
    ["Usage", <Usage />, undefined, 1],
    ["Usage (scoped)", <Usage />, `/usage?business=${business.id}`, 2],
    ["System health", <Health />, undefined, 1],
    ["Integrations", <Integrations />, undefined, 1],
    ["Audit", <Audit />, `/audit?business=${business.id}`, 1],
  ] as Array<[string, ReactElement, string | undefined, number]>)("%s", (_name, element, entry, count) => {
    const { container } = renderAt(element, entry);
    const found = notes(container);
    expect(found).toHaveLength(count);
    for (const note of found) {
      expect(note).toMatch(/^Sample data only/);
      expect(note).toMatch(/exist(s)? only in the (demo’s )?sample dataset/);
      expect(note).toMatch(/connected Command Center gives platform staff aggregate figures only/);
      expect(note).toMatch(/no per-business bookings, refunds, payments, customer records or booking references/);
    }
  });

  it("places the note inside the Bookings per-business breakdown panel", () => {
    renderAt(<Bookings />);
    const panel = screen.getByRole("heading", { name: /^Per-business breakdown/ }).closest("article")!;
    expect(within(panel).getByText(/This per-business breakdown/)).toBeInTheDocument();
    expect(within(panel).getByRole("table")).toBeInTheDocument();
  });

  it("states the staff limit instead of claiming reservations are unrecorded", () => {
    renderAt(<Bookings />);
    expect(screen.getByText(/Platform staff read aggregate views only \(D-010\), so no booking reference can be searched or resolved/)).toBeInTheDocument();
    expect(screen.getByText("Sample monthly figures per business · USD · demo only")).toBeInTheDocument();
    expect(screen.getByText(/Every business, id and slug on this screen is fictitious sample data/)).toBeInTheDocument();
  });
});

describe("the Subscriptions consistency check is labelled for what it is (N-CC-05)", () => {
  it("calls it a sample-data consistency check that cannot detect a billing problem", () => {
    renderAt(<Subscriptions />);
    const check = screen.getByText(/plan assignments of businesses that recorded activity total/i);
    expect(check).toHaveTextContent(/^Sample-data consistency check for/);
    expect(check).toHaveTextContent(/not a provider reconciliation/);
    expect(check).toHaveTextContent(/derives subscription revenue from these same plan assignments/);
    expect(check).toHaveTextContent(/no billing provider is connected/);
  });
});

describe("copy matches what each screen renders (CC-08, CC-19, CC-21, CC-07)", () => {
  it("Permissions says access is re-checked at sign-in and on Refresh", () => {
    renderAt(<Permissions />);
    expect(screen.getByText(/checked at sign-in and again on every Refresh/)).toBeInTheDocument();
  });

  it("Release names no builder tool", () => {
    renderAt(<Release />);
    expect(screen.getByText(/release promotion is not a Command Center action/)).toBeInTheDocument();
  });

  it("System health does not promise a check-time column its inventory lacks", () => {
    renderAt(<Health />);
    const table = screen.getByRole("table", { name: "Sample service inventory" });
    const headers = within(table).getAllByRole("columnheader").map((th) => th.textContent);
    expect(headers).not.toContain("Checked at");
    expect(screen.queryByText(/with status and check time/)).not.toBeInTheDocument();
  });

  it("Businesses labels the latest-month figures the same way as the business record", () => {
    renderAt(<Businesses />);
    const table = screen.getByRole("table", { name: "Sample business directory" });
    expect(within(table).getByRole("columnheader", { name: /Bookings \(latest month\)/ })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: /GMV \(latest month\)/ })).toBeInTheDocument();
    expect(within(table).queryByText(/\(30d\)/)).not.toBeInTheDocument();
  });
});
