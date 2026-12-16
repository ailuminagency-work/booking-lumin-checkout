import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { createStore, demoContext } from "../../data/mockTenant";
import { AnalyticsPage } from "./Analytics";

// The demo Analytics page opens a matching record in the booking drawer. Every opening, of another record or of the
// record already showing, moves focus into the drawer, so Escape closes it and focus returns to that record's button.

afterEach(cleanup);

function renderAnalytics() {
  render(
    <PortalProvider ctx={demoContext} store={createStore()}>
      {/* The portal shell renders pages inside a focusable main region. */}
      <main tabIndex={-1}>
        <AnalyticsPage />
      </main>
    </PortalProvider>,
  );
}

const openButtons = () => screen.queryAllByRole("button", { name: /^Open booking / });

/** Chooses the first month whose figure lists at least two records and returns two of their references. */
function chooseMonthWithTwoRecords() {
  const months = within(screen.getByRole("list", { name: /Booked value by month/i })).getAllByRole("button");
  for (const month of months) {
    fireEvent.click(month);
    if (openButtons().length >= 2) {
      const [first, second] = openButtons().map(button => button.getAttribute("aria-label")!.replace("Open booking ", ""));
      return { first: first!, second: second! };
    }
    fireEvent.click(month);
  }
  throw new Error("The seeded demo data needs a month with two counted records");
}

const openerOf = (reference: string) => screen.getByRole("button", { name: `Open booking ${reference}` });
const drawerOf = (reference: string) => screen.getByRole("dialog", { name: `Booking ${reference}` });

/** A person opens a record from its button: the button has focus when it is activated. */
function open(reference: string) {
  const opener = openerOf(reference);
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

/** Escape is pressed wherever focus is. */
function pressEscape() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
}

describe("demo Analytics drawer focus", () => {
  it("moves focus into the drawer for every record opened, so Escape closes it back to that record's button", () => {
    renderAnalytics();
    const { first, second } = chooseMonthWithTwoRecords();

    open(first);
    expect(drawerOf(first)).toHaveFocus();

    const secondOpener = open(second);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(drawerOf(second)).toHaveFocus();

    pressEscape();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(secondOpener).toHaveFocus();
  });

  it("moves focus back into the drawer when the record already showing is opened again", () => {
    renderAnalytics();
    const { first } = chooseMonthWithTwoRecords();

    const opener = open(first);
    expect(drawerOf(first)).toHaveFocus();

    // Back on the record's own button (Shift+Tab), the person activates it again.
    open(first);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(drawerOf(first)).toHaveFocus();

    pressEscape();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("returns to the first record after another was opened in between", () => {
    renderAnalytics();
    const { first, second } = chooseMonthWithTwoRecords();

    open(first);
    open(second);
    const firstOpener = open(first);
    expect(drawerOf(first)).toHaveFocus();

    fireEvent.click(within(drawerOf(first)).getByRole("button", { name: "Close booking detail" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(firstOpener).toHaveFocus();
    expect(document.body).not.toHaveFocus();
  });
});
