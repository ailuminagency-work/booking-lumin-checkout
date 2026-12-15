import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { BookingRecord } from "@lumin/contracts";
import { simpleService, TENANT_ID } from "../config/demoTenant";
import { CheckoutProvider, createFreshState, emptySelection } from "../state/checkout";
import { Confirmation } from "./Confirmation";

const slotStart = "2030-02-04T16:00:00.000Z";
const slotEnd = "2030-02-04T17:00:00.000Z";

function bookingFixture(): BookingRecord {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    tenantId: TENANT_ID,
    reference: "LMN-TEST09",
    state: "confirmed",
    selection: emptySelection(simpleService.id),
    pricing: {
      lines: [
        {
          code: "base",
          label: "Standard Consultation",
          amount: { amount: 7500, currency: "USD" },
          quantity: 1,
        },
      ],
      subtotal: { amount: 7500, currency: "USD" },
      tax: { amount: 0, currency: "USD" },
      deposit: { amount: 0, currency: "USD" },
      total: { amount: 7500, currency: "USD" },
    },
    slotStart,
    slotEnd,
    customer: { name: "Test", email: "test@example.test" },
    paymentId: "22222222-2222-4222-8222-222222222222",
    idempotencyKey: createFreshState().idempotencyKey,
    createdAt: slotStart,
    updatedAt: slotStart,
  };
}

function renderConfirmation(booking: BookingRecord) {
  return render(
    <CheckoutProvider initialState={{ ...createFreshState(), step: "confirmation", booking }}>
      <Confirmation />
    </CheckoutProvider>,
  );
}

/** Stub object URLs so the download path succeeds; returns the produced blobs. */
function stubObjectUrls() {
  const created: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
    created.push(blob as Blob);
    return "blob:fake-url";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  return created;
}

afterEach(() => vi.restoreAllMocks());

describe("Confirmation (receipt screen)", () => {
  it("shows the verified reference, paid amount and honest next steps", () => {
    renderConfirmation(bookingFixture());

    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
    expect(screen.getByText("LMN-TEST09")).toBeVisible();
    expect(screen.getByText("Paid").parentElement).toHaveTextContent("$75.00");
    expect(screen.getByRole("heading", { name: "What happens next" })).toBeVisible();
    // The simulated email receipt is stated as simulated, not claimed as sent.
    expect(screen.getByText(/Email delivery is simulated/i)).toBeVisible();
  });

  it("never claims the booking was added to a calendar without producing a file", () => {
    const created = stubObjectUrls();
    const click = vi.fn();
    Object.defineProperty(HTMLAnchorElement.prototype, "click", {
      configurable: true,
      value: click,
    });

    try {
      renderConfirmation(bookingFixture());
      expect(screen.queryByText(/Added to calendar/i)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Download calendar file" }));
      // A real local file was produced from the confirmed booking record.
      expect(created).toHaveLength(1);
      expect(click).toHaveBeenCalled();
      expect(screen.getByText(/Calendar file downloaded/i)).toBeVisible();
    } finally {
      delete (HTMLAnchorElement.prototype as { click?: unknown }).click;
    }
  });

  it("says the calendar file is unavailable when the browser cannot download it", () => {
    // Simulate a browser without blob-download support: the control must
    // report that plainly instead of pretending the calendar was updated.
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      throw new Error("createObjectURL is not supported");
    });
    renderConfirmation(bookingFixture());

    fireEvent.click(screen.getByRole("button", { name: "Download calendar file" }));
    expect(
      screen.getByText(/calendar file can't be downloaded in this browser/i),
    ).toBeVisible();
    expect(screen.queryByText(/Calendar file downloaded/i)).toBeNull();
  });

  it("prints the on-screen receipt through the browser's local print", () => {
    const print = vi.fn();
    window.print = print as unknown as typeof window.print;
    try {
      renderConfirmation(bookingFixture());
      fireEvent.click(screen.getByRole("button", { name: "Print receipt" }));
      expect(print).toHaveBeenCalled();
    } finally {
      delete (window as { print?: unknown }).print;
    }
  });

  it("does nothing unsafe when local print is not available", () => {
    const print = window.print;
    delete (window as { print?: unknown }).print;
    try {
      renderConfirmation(bookingFixture());
      fireEvent.click(screen.getByRole("button", { name: "Print receipt" }));
      expect(screen.getByText("LMN-TEST09")).toBeVisible();
    } finally {
      if (print) window.print = print;
    }
  });
});
