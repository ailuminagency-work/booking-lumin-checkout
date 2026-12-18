import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { BookingRecord } from "@lumin/contracts";
import { branding, simpleService, TENANT_ID } from "../config/demoTenant";
import {
  CheckoutProvider,
  createFreshState,
  emptySelection,
  useCheckout,
} from "../state/checkout";
import { Confirmation } from "./Confirmation";

const slotStart = "2030-02-04T16:00:00.000Z";
const slotEnd = "2030-02-04T17:00:00.000Z";

function bookingFixture(patch: Partial<BookingRecord> = {}): BookingRecord {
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
    ...patch,
  };
}

function StepProbe() {
  const { state } = useCheckout();
  return <output data-testid="step">{state.step}</output>;
}

function renderConfirmation(booking: BookingRecord | null) {
  return render(
    <CheckoutProvider initialState={{ ...createFreshState(), step: "confirmation", booking }}>
      <Confirmation />
      <StepProbe />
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

  it("renders the receipt document from the confirmed booking record only", () => {
    renderConfirmation(bookingFixture());

    const receipt = screen.getByRole("region", { name: "Receipt" });
    expect(within(receipt).getByText(branding.businessName)).toBeVisible();
    expect(within(receipt).getByText("Currency")).toBeVisible();
    expect(within(receipt).getByText("USD")).toBeVisible();
    expect(within(receipt).getByText(/simulated demo payment, no real charge/i)).toBeVisible();
    // Offering row (the service name also appears as the itemised line label).
    expect(within(receipt).getByText("Offering").parentElement).toHaveTextContent(
      "Standard Consultation",
    );
    expect(within(receipt).getByText("Paid").parentElement).toHaveTextContent("$75.00");
    // The reference lives in exactly one place, so it can't look like a second document.
    expect(screen.getAllByText("LMN-TEST09")).toHaveLength(1);
  });

  it("says a payment record is missing instead of inventing one", () => {
    renderConfirmation(bookingFixture({ paymentId: null }));

    expect(screen.getByText(/No payment record linked to this booking/i)).toBeVisible();
    expect(screen.queryByText("Paid")).toBeNull();
  });

  it("offers no receipt download, no scoped management link and no fake contact action", () => {
    renderConfirmation(bookingFixture());

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: /download document|view receipt|view reservation|manage/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /contact/i })).toBeNull();
    // The gaps are stated, not silently missing.
    expect(screen.getByText(/No separate document is issued/i)).toBeVisible();
    expect(screen.getByText(/no online reservation management/i)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Your documents" })).toBeVisible();
    expect(screen.getByText(/No policy is published for this demo business/i)).toBeVisible();
  });

  it("never displays a confirmed reservation or receipt for a booking that is not confirmed", () => {
    renderConfirmation(bookingFixture({ state: "pending_payment" }));

    expect(screen.queryByRole("heading", { name: "Booking confirmed" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Receipt" })).toBeNull();
    expect(screen.queryByText("Paid")).toBeNull();
    expect(screen.getByRole("heading", { name: "Booking not confirmed" })).toBeVisible();
    expect(screen.getByText(/recorded state is/i)).toHaveTextContent("Awaiting payment");
    expect(screen.getByText(/not confirmed yet/i)).toBeVisible();
    expect(screen.getByText(/No confirmation or receipt is issued/i)).toBeVisible();
    // A pending payment has a real supported recovery: the payment step.
    fireEvent.click(screen.getByRole("button", { name: "Return to payment" }));
    expect(screen.getByTestId("step")).toHaveTextContent("payment");
  });

  it("reports a failed payment honestly and offers the supported retry", () => {
    renderConfirmation(bookingFixture({ state: "failed" }));

    expect(screen.queryByRole("heading", { name: "Booking confirmed" })).toBeNull();
    expect(screen.getByText(/recorded state is/i)).toHaveTextContent("Payment failed");
    expect(screen.getByText(/no time is held/i)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Return to payment" }));
    expect(screen.getByTestId("step")).toHaveTextContent("payment");
  });

  it("does not offer a payment retry for a cancelled or refunded booking", () => {
    renderConfirmation(bookingFixture({ state: "refunded" }));

    expect(screen.getByText(/recorded state is/i)).toHaveTextContent("Refunded");
    expect(screen.queryByRole("button", { name: "Return to payment" })).toBeNull();
    expect(screen.queryByText(/refund is on its way|refunded amount/i)).toBeNull();
  });

  it("shows a recovery panel — not a confirmation — when no booking exists", () => {
    renderConfirmation(null);

    expect(screen.getByRole("heading", { name: "No confirmed booking in this session" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Booking confirmed" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Receipt" })).toBeNull();
    expect(screen.getByText(/no booking lookup/i)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Start a new booking" }));
    expect(screen.getByTestId("step")).toHaveTextContent("service");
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
