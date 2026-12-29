import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { BookingRecord, Slot } from "@lumin/contracts";
import { carDetailingService, cartService, TENANT_ID } from "../config/demoTenant";
import { CheckoutProvider, createFreshState, emptySelection } from "../state/checkout";
import { Confirmation } from "./Confirmation";
import { Payment } from "./Payment";

const slotStart = "2030-02-04T16:00:00.000Z";
const usd = (amount: number) => ({ amount, currency: "USD" });

/** A confirmed detailing booking with one line that has a quantity. */
function booking(): BookingRecord {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    tenantId: TENANT_ID,
    reference: "LMN-TEST12",
    state: "confirmed",
    selection: emptySelection(carDetailingService.id),
    pricing: {
      lines: [
        { code: "choice:package:deluxe", label: "Detail package: Deluxe interior + exterior", amount: usd(15_000), quantity: 1 },
        { code: "addon:pet-hair", label: "Pet hair removal", amount: usd(3_000), quantity: 2 },
      ],
      subtotal: usd(21_000),
      tax: usd(1_733),
      deposit: usd(0),
      total: usd(22_733),
    },
    slotStart,
    slotEnd: "2030-02-04T18:00:00.000Z",
    customer: { name: "Test", email: "test@example.test" },
    paymentId: "22222222-2222-4222-8222-222222222222",
    idempotencyKey: createFreshState().idempotencyKey,
    createdAt: "2030-01-31T12:00:00.000Z",
    updatedAt: "2030-01-31T12:00:00.000Z",
  };
}

function renderReceipt() {
  render(
    <CheckoutProvider initialState={{ ...createFreshState(), step: "confirmation", booking: booking() }}>
      <Confirmation />
    </CheckoutProvider>,
  );
}

const money = (text: string) => Number(text.replace(/[^0-9.]/g, ""));

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLAnchorElement.prototype, "click");
});

describe("Confirmation — receipt lines add up (CK-12)", () => {
  it("prints each line's total, so the lines sum to the subtotal", () => {
    renderReceipt();
    const receipt = screen.getByRole("region", { name: "Receipt" });
    const lines = [...receipt.querySelectorAll(".price-line")];
    expect(lines[1]).toHaveTextContent("Pet hair removal 2 × $30.00$60.00");
    const sum = lines.reduce((total, line) => total + money(line.lastElementChild?.textContent ?? ""), 0);
    expect(sum).toBe(210);
    expect(within(receipt).getByText("Subtotal").nextElementSibling).toHaveTextContent("$210.00");
  });
});

describe("Confirmation — no resource shown as assigned (D-CKD-05)", () => {
  it("lists no bay on a confirmed detailing booking, which assigns none", () => {
    renderReceipt();
    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
    expect(screen.queryByText("Resource")).toBeNull();
    expect(screen.queryByText(/Detailing bay/)).toBeNull();
  });
});

describe("Confirmation — calendar file stamp (CK-14)", () => {
  it("stamps the file with the time it was made, not the booking's start", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-01-31T12:34:56.000Z"));
    const files: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
      files.push(blob as Blob);
      return "blob:fake-url";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    Object.defineProperty(HTMLAnchorElement.prototype, "click", { configurable: true, value: () => {} });
    renderReceipt();

    fireEvent.click(screen.getByRole("button", { name: "Download calendar file" }));

    expect(files).toHaveLength(1);
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(files[0]!);
    });
    expect(text).toContain("DTSTAMP:20300131T123456Z\r\n");
    expect(text).toContain("DTSTART:20300204T160000Z\r\n");
  });
});

describe("Payment — summary lines add up (CK-12)", () => {
  it("shows two small items as 2 × $25.00 = $50.00 under a $50.00 subtotal", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-02-01T15:00:00Z"));
    // Tue, Feb 5 2030, 11 AM CST: inside the demo's Mon–Fri 9–5 rules.
    const slot: Slot = { start: "2030-02-05T17:00:00.000Z", end: "2030-02-05T18:30:00.000Z", remainingCapacity: 2 };
    render(
      <CheckoutProvider
        initialState={{
          ...createFreshState(),
          step: "payment",
          selection: { serviceId: cartService.id, itemQuantities: { "item-small": 2 }, addonIds: [], answers: {} },
          slot,
          customer: { name: "Test", email: "test@example.test" },
        }}
      >
        <Payment />
      </CheckoutProvider>,
    );

    const summary = await screen.findByRole("complementary", { name: "Reservation summary" });
    const line = summary.querySelector(".price-line");
    expect(line).toHaveTextContent("Small item 2 × $25.00$50.00");
    expect(within(summary).getByText("Subtotal").nextElementSibling).toHaveTextContent("$50.00");
    expect(screen.getByRole("button", { name: /^Pay / })).toHaveTextContent("Pay $54.13");
  });
});
