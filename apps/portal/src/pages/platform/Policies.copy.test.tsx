import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PoliciesPage } from "./Policies";

afterEach(cleanup);

describe("Policies and system validation", () => {
  it("never describes a validation step that this screen does not have", () => {
    const { container } = render(<PoliciesPage />);
    // The page has no field, control or service that could validate anything.
    expect(within(container).queryAllByRole("button")).toHaveLength(0);
    expect(within(container).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(container).queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByText(/this screen's system validation/i)).toBeNull();
    const review = screen.getByText("Legal owner review").closest("li")!;
    expect(review).toHaveTextContent("No policy service is connected, so nothing here checks the wording.");
    expect(review).toHaveTextContent("Not performed");
    expect(screen.getByText(/System validation on this screen is not legal advice, and none runs: no policy service is connected\./))
      .toBeInTheDocument();
  });
});
