import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PoliciesPage } from "./Policies";

afterEach(cleanup);

function section(name: string) {
  return screen.getByRole("heading", { name }).closest("section")!;
}

describe("Owner 23 — Policies & Agreements", () => {
  it("shows the policy library and acceptance panels as honestly unavailable", () => {
    render(<PoliciesPage />);
    fireEvent.click(screen.getByText("Why are publishing and acceptance unavailable?"));
    expect(screen.getByRole("heading", { name: "Policies & Agreements" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Policy library" })).toBeInTheDocument();
    expect(screen.getByText("No policy source connected")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Acceptance evidence" })).toBeInTheDocument();
    expect(screen.getByText("No acceptance records")).toBeInTheDocument();
  });

  it("shows the editor without offering unsupported draft or publish writes", () => {
    render(<PoliciesPage />);
    fireEvent.click(screen.getByText("Why are publishing and acceptance unavailable?"));
    expect(screen.getByRole("heading", { name: "Policy editor" })).toBeInTheDocument();
    expect(screen.getByText("No policy selected")).toBeInTheDocument();
    for (const label of ["Save draft", "Publish", "New policy", "Preview as customer"]) {
      expect(screen.queryByRole("button", { name: new RegExp(label, "i") })).toBeNull();
    }
  });

  it("keeps the library filters out because there are no policy records to filter", () => {
    render(<PoliciesPage />);
    fireEvent.click(screen.getByText("Why are publishing and acceptance unavailable?"));
    const library = section("Policy library");
    expect(within(library).queryByRole("searchbox")).toBeNull();
    expect(within(library).queryByRole("combobox")).toBeNull();
    expect(within(library).getByText(/search, scope and status filters are not available/)).toBeInTheDocument();
  });

  it("names every editor field and marks each value unavailable rather than inventing wording", () => {
    render(<PoliciesPage />);
    fireEvent.click(screen.getByText("Why are publishing and acceptance unavailable?"));
    const editor = section("Policy editor");
    for (const field of ["Policy title", "Version", "Acceptance", "Policy text"]) {
      expect(within(editor).getByText(field)).toBeInTheDocument();
    }
    expect(within(editor).getAllByText("Unavailable", { exact: false }).length).toBeGreaterThanOrEqual(4);
    expect(within(editor).queryByRole("textbox")).toBeNull();
    expect(within(editor).getByText(/no policy text, so no wording is displayed/)).toBeInTheDocument();
  });

  it("lists the publish preconditions as not met instead of claiming a publication", () => {
    render(<PoliciesPage />);
    fireEvent.click(screen.getByText("Why are publishing and acceptance unavailable?"));
    const readiness = section("Publish readiness");
    for (const precondition of ["Explicit version approval", "Effective scope and date", "Acceptance bound to the published version", "Legal owner review"]) {
      expect(within(readiness).getByText(precondition)).toBeInTheDocument();
    }
    expect(within(readiness).getAllByText("Not available")).toHaveLength(3);
    expect(within(readiness).getByText("Not performed")).toBeInTheDocument();
    expect(within(readiness).getByText(/never published as a side effect of editing/)).toBeInTheDocument();
  });

  it("hides unsupported publication actions and separates legal review from system validation", () => {
    render(<PoliciesPage />);
    fireEvent.click(screen.getByText("Why are publishing and acceptance unavailable?"));
    const actions = section("Not offered here");
    for (const action of ["New policy", "Save draft", "Publish", "View history", "Preview as customer"]) {
      expect(within(actions).getByText(action)).toBeInTheDocument();
    }
    expect(within(actions).getAllByText("Not offered")).toHaveLength(5);
    expect(within(actions).getByText(/System validation on this screen is not legal advice/)).toBeInTheDocument();
    expect(within(actions).queryByRole("button")).toBeNull();
  });
});
