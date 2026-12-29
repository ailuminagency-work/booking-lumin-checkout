import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { BookingRecord } from "@lumin/contracts";
import { simpleService, TENANT_ID } from "../config/demoTenant";
import { CheckoutProvider, createFreshState, emptySelection } from "../state/checkout";
import { Confirmation } from "./Confirmation";

const slotStart = "2030-02-04T16:00:00.000Z";

function bookingFixture(): BookingRecord {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    tenantId: TENANT_ID,
    reference: "LMN-TEST09",
    state: "confirmed",
    selection: emptySelection(simpleService.id),
    pricing: {
      lines: [
        { code: "base", label: "Standard Consultation", amount: { amount: 7500, currency: "USD" }, quantity: 1 },
      ],
      subtotal: { amount: 7500, currency: "USD" },
      tax: { amount: 0, currency: "USD" },
      deposit: { amount: 0, currency: "USD" },
      total: { amount: 7500, currency: "USD" },
    },
    slotStart,
    slotEnd: "2030-02-04T17:00:00.000Z",
    customer: { name: "Test", email: "test@example.test" },
    paymentId: "22222222-2222-4222-8222-222222222222",
    idempotencyKey: createFreshState().idempotencyKey,
    createdAt: slotStart,
    updatedAt: slotStart,
  };
}

function renderConfirmation() {
  return render(
    <CheckoutProvider initialState={{ ...createFreshState(), step: "confirmation", booking: bookingFixture() }}>
      <Confirmation />
    </CheckoutProvider>,
  );
}

/**
 * A stand-in for the browser's Navigation API. `window.navigation` announces an
 * accepted `<a download>` click with a `navigate` event that carries
 * `downloadRequest`; a download the browser drops is never announced.
 */
class FakeNavigateEvent extends Event {
  readonly #request: string | null;
  constructor(request: string | null) {
    super("navigate", { cancelable: true });
    this.#request = request;
  }
  get downloadRequest(): string | null {
    return this.#request;
  }
}

type LinkClick = (this: HTMLAnchorElement, navigation: EventTarget) => void;

/** Install the fake API and decide what a programmatic link click does. */
function installNavigation(options: { currentEntry: object | null; onLinkClick: LinkClick }) {
  const navigation = Object.assign(new EventTarget(), { currentEntry: options.currentEntry });
  Object.defineProperty(window, "navigation", { configurable: true, value: navigation });
  Object.defineProperty(window, "NavigateEvent", { configurable: true, value: FakeNavigateEvent });
  stubLinkClick(function click(this: HTMLAnchorElement) {
    options.onLinkClick.call(this, navigation);
  });
  return navigation;
}

function stubLinkClick(click: (this: HTMLAnchorElement) => void) {
  Object.defineProperty(HTMLAnchorElement.prototype, "click", { configurable: true, value: click });
}

/** The browser accepts the request: it announces the download it is starting. */
const acceptsDownload: LinkClick = function accept(navigation) {
  navigation.dispatchEvent(new FakeNavigateEvent(this.download));
};
/** The browser drops the request without an error (e.g. a sandboxed preview frame). */
const dropsDownload: LinkClick = () => {};

function download() {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fake-url");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  renderConfirmation();
  fireEvent.click(screen.getByRole("button", { name: "Download calendar file" }));
  return screen.getByRole("status");
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLAnchorElement.prototype, "click");
  Reflect.deleteProperty(window, "navigation");
  Reflect.deleteProperty(window, "NavigateEvent");
});

describe("Confirmation — demo labelling of the receipt", () => {
  it("says plainly that this is a demo receipt and that no real payment was taken", () => {
    renderConfirmation();

    const note = screen.getByText("Demo receipt.").closest("p");
    expect(note).toBeVisible();
    expect(note).toHaveTextContent(
      "Demo receipt. This is the demo checkout: the payment was simulated and no real payment was taken.",
    );
  });

  it("labels the payment line itself as a demo, next to the amount", () => {
    renderConfirmation();

    const paymentLine = screen.getByText("Paid").parentElement;
    expect(paymentLine).toHaveTextContent("Paid (demo — no real payment)");
    expect(paymentLine).toHaveTextContent("$75.00");
  });

  it("keeps the receipt's existing headings, wording and controls", () => {
    renderConfirmation();

    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Booking confirmed" })).toBeVisible();
    // Base44 reworded this lead in 015b2a2; it now names the payment as simulated.
    expect(screen.getByText(/Your simulated payment was verified\./)).toBeVisible();
    for (const name of ["Start a new booking", "Download calendar file", "Print receipt"]) {
      expect(screen.getByRole("button", { name })).toBeVisible();
    }
  });
});

describe("Confirmation — calendar file download is only reported when it happened", () => {
  it("reports the download once the browser announces that it accepted it", () => {
    const requested: string[] = [];
    installNavigation({
      currentEntry: {},
      onLinkClick(navigation) {
        requested.push(this.download);
        acceptsDownload.call(this, navigation);
      },
    });

    const status = download();

    expect(requested).toEqual(["booking-LMN-TEST09.ics"]);
    expect(status).toHaveTextContent(
      /^Calendar file downloaded — open it to add this booking to your calendar\.$/,
    );
  });

  it("says the download could not be started when the browser silently drops it", () => {
    installNavigation({ currentEntry: {}, onLinkClick: dropsDownload });

    const status = download();

    expect(status).toHaveTextContent(
      "The calendar file download could not be started in this browser — copy the details above instead.",
    );
    expect(screen.queryByText(/Calendar file downloaded/i)).toBeNull();
  });

  it("does not count a download request that something on the page cancelled", () => {
    const navigation = installNavigation({ currentEntry: {}, onLinkClick: acceptsDownload });
    navigation.addEventListener("navigate", (event) => event.preventDefault());

    expect(download()).toHaveTextContent(/could not be started/);
    expect(screen.queryByText(/Calendar file downloaded/i)).toBeNull();
  });

  it("does not mistake another navigation during the click for the download", () => {
    installNavigation({
      currentEntry: {},
      onLinkClick(navigation) {
        navigation.dispatchEvent(new FakeNavigateEvent(null));
      },
    });

    expect(download()).toHaveTextContent(/could not be started/);
  });

  it("stops listening for announcements once the click is over", () => {
    const navigation = installNavigation({ currentEntry: {}, onLinkClick: dropsDownload });
    const added = vi.spyOn(navigation, "addEventListener");
    const removed = vi.spyOn(navigation, "removeEventListener");

    download();

    expect(added).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledTimes(1);
    expect(removed.mock.calls[0]).toEqual(added.mock.calls[0]);
  });

  it("admits it cannot tell where the browser withholds navigation events", () => {
    // e.g. a sandboxed frame with an opaque origin: the API exists, but stays silent.
    let clicks = 0;
    installNavigation({ currentEntry: null, onLinkClick: () => void clicks++ });

    const status = download();

    expect(clicks).toBe(1);
    expect(status).toHaveTextContent(
      "If no file was saved, this browser blocked the download — copy the details above instead.",
    );
    expect(status).not.toHaveTextContent(/could not be started/);
  });

  it("admits it cannot tell in a browser without the Navigation API", () => {
    let clicks = 0;
    stubLinkClick(() => void clicks++);

    const status = download();

    expect(clicks).toBe(1);
    expect(status).toHaveTextContent(
      "Calendar file downloaded — open it to add this booking to your calendar. If no file was saved, this browser blocked the download — copy the details above instead.",
    );
  });
});
