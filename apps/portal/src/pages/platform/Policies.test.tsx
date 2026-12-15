import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PoliciesPage } from "./Policies";

afterEach(cleanup);

describe("Owner 23 — Policies & Agreements", () => {
  it("shows the policy library and acceptance panels as honestly unavailable", () => {
    render(<PoliciesPage />);
    expect(screen.getByRole("heading", { name: "Policies & Agreements" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Policy library" })).toBeInTheDocument();
    expect(screen.getByText("No policy source connected")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Acceptance evidence" })).toBeInTheDocument();
    expect(screen.getByText("No acceptance records")).toBeInTheDocument();
  });

  it("shows the editor without offering unsupported draft or publish writes", () => {
    render(<PoliciesPage />);
    expect(screen.getByRole("heading", { name: "Policy editor" })).toBeInTheDocument();
    expect(screen.getByText("No policy selected")).toBeInTheDocument();
    for (const label of ["Save draft", "Publish", "New policy", "Preview as customer"]) {
      expect(screen.queryByRole("button", { name: new RegExp(label, "i") })).toBeNull();
    }
  });
});
