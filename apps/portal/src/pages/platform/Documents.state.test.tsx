import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentsPage } from "./Documents";

afterEach(cleanup);

it.each([false, true])("states under the title that no document register is available (connected: %s)", connected => {
  render(<MemoryRouter><DocumentsPage connected={connected} /></MemoryRouter>);
  expect(screen.getByText("Receipts, invoices and agreements. The document register is not available in this workspace.")).toBeVisible();
  // Nothing on the page can issue or manage a document, so nothing says it can.
  expect(screen.queryByText(/issue and manage/i)).toBeNull();
});

it("keeps each state's meaning and its flag apart, also for whoever reads the text as one line", () => {
  render(<MemoryRouter><DocumentsPage /></MemoryRouter>);
  const meanings = [...document.querySelectorAll(".doc-states dd")];
  expect(meanings).toHaveLength(5);
  for (const meaning of meanings) expect(meaning.textContent).toMatch(/\. Not reported in this workspace$/);
});
