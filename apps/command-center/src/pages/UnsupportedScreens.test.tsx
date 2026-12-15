import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Permissions from "./Permissions";
import Release from "./Release";
import Support from "./Support";

describe("Screens without backing records (Support, Permissions, Release)", () => {
  it("Support: labels the screen a proposal and hides all write controls", () => {
    const { container } = render(
      <MemoryRouter>
        <Support />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole("heading", { name: "Support case records are not available" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Proposed screen — no support backend is connected./i)).toBeInTheDocument();
    // No forms, no buttons — nothing can fake a support action.
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector("button")).toBeNull();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("Permissions: shows no staff directory and no access-change controls", () => {
    const { container } = render(
      <MemoryRouter>
        <Permissions />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Staff role records are not available" })).toBeInTheDocument();
    expect(
      screen.getByText(/No invite, change, or revoke controls are rendered/i),
    ).toBeInTheDocument();
    expect(container.querySelector("button")).toBeNull();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("Release: shows no environment matrix and never implies a deployment", () => {
    const { container } = render(
      <MemoryRouter>
        <Release />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole("heading", { name: "Release and environment records are not available" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/No promote or rollback buttons exist/i)).toBeInTheDocument();
    expect(container.querySelector("button")).toBeNull();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
