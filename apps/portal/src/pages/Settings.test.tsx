import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PortalIcon } from "../components/icons";
import { PortalProvider } from "../components/PortalProvider";
import { PortalRoutes } from "../components/PortalRoutes";
import { customerLifetimeValue, getTenant, getWeekConfirmedRevenue, listBookings, listCustomers } from "../data/api";
import { fmtSlot } from "../data/i18n";
import { createStore, demoContext, otherContext, type PortalStore } from "../data/mockTenant";
import { readDemoOnboarding, saveDemoOnboarding } from "../demo-onboarding/choice";
import { restoreDemoPortalServices, watchDemoPortalServices } from "../demo-onboarding/demoPortalPersist";
import { listSavedEmbedServices } from "../demo-embed/catalog";
import { SettingsPage } from "./Settings";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** The app is mounted under a basename; a router link carries it, a raw absolute anchor does not. */
const BASENAME = "/portal";

/** Every page Settings links to. */
const DESTINATIONS = [
  "/calendar/availability",
  "/communications",
  "/embed",
  "/integrations",
  "/media",
  "/payments",
  "/policies",
  "/services",
  "/services/resources",
  "/workers",
];
/** The cards of the page, in page order. */
const SECTIONS = ["profile", "operations", "notifications", "team", "admin"];

function RouterLocation() {
  return <output aria-label="Router location">{useLocation().pathname}</output>;
}

function renderSettings(store = createStore(), entry = `${BASENAME}/settings`) {
  const view = render(
    <PortalProvider ctx={demoContext} store={store}>
      <MemoryRouter basename={BASENAME} initialEntries={[entry]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<RouterLocation />} />
        </Routes>
      </MemoryRouter>
    </PortalProvider>,
  );
  return { store, ...view };
}

const hrefOf = (anchor: Element) => anchor.getAttribute("href") ?? "";
const pageText = (container: HTMLElement) => container.textContent ?? "";
const save = () => screen.getByRole("button", { name: "Save changes" });
const cancel = () => screen.getByRole("button", { name: "Cancel" });
const settingsEvents = (store: PortalStore) => store.events.filter(event => event.name === "tenant.settings_updated");

describe("Settings links", () => {
  it("has no raw absolute anchor: every internal destination is a router link", () => {
    const { container } = renderSettings();
    const anchors = Array.from(container.querySelectorAll("a"));
    const internal = anchors.filter((anchor) => !hrefOf(anchor).startsWith("#"));

    expect(internal.length).toBeGreaterThan(0);
    for (const anchor of internal) expect(hrefOf(anchor).startsWith(`${BASENAME}/`)).toBe(true);
    expect([...new Set(internal.map((anchor) => hrefOf(anchor).slice(BASENAME.length)))].sort()).toEqual(DESTINATIONS);
  });

  it("keeps the in-page section anchors as plain hash links to cards that exist", () => {
    const { container } = renderSettings();
    const inPage = Array.from(container.querySelectorAll("a")).filter((anchor) => hrefOf(anchor).startsWith("#"));
    expect(inPage.map(hrefOf)).toEqual(SECTIONS.map(id => `#${id}`));
    for (const anchor of inPage) expect(container.querySelector(hrefOf(anchor))).not.toBeNull();
  });

  it.each(DESTINATIONS)("opens %s inside the router instead of loading a new document", (path) => {
    const { store, container } = renderSettings();
    // An edit made in this session lives only in the in-memory store.
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Edited Studio" } });
    fireEvent.click(save());
    expect(getTenant(demoContext, store).name).toBe("Edited Studio");

    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>(`a[href="${BASENAME}${path}"]`));
    expect(links.length).toBeGreaterThan(0);
    // The router cancels the browser's own navigation, which would reload the page and rebuild the store.
    const browserNavigates = fireEvent.click(links[0]!);

    expect(browserNavigates).toBe(false);
    expect(screen.getByLabelText("Router location")).toHaveTextContent(path);
    expect(getTenant(demoContext, store).name).toBe("Edited Studio");
  });

  // The page modules load lazily; the generous timeouts keep this steady on a busy machine.
  it.each(DESTINATIONS)(
    "links to %s, which is a page the demo workspace really has",
    async (path) => {
      render(
        <PortalProvider ctx={demoContext} store={createStore()}>
          <MemoryRouter initialEntries={[path]}>
            <PortalRoutes mode="demo" />
          </MemoryRouter>
        </PortalProvider>,
      );
      const heading = await screen.findByRole("heading", { level: 1 }, { timeout: 10_000 });
      expect(heading).not.toHaveTextContent("Page not found");
      expect(screen.queryByText("This section is not available yet.")).toBeNull();
    },
    15_000,
  );

  it("scrolls to the section a router link names, as Integrations' Back to settings does", () => {
    const prototype = Element.prototype as { scrollIntoView?: Element["scrollIntoView"] };
    const original = prototype.scrollIntoView;
    const scrolled: string[] = [];
    prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
    try {
      renderSettings(createStore(), `${BASENAME}/settings#operations`);
      expect(scrolled).toEqual(["operations"]);
      cleanup();
      scrolled.length = 0;
      renderSettings();
      expect(scrolled).toEqual([]);
    } finally {
      if (original) prototype.scrollIntoView = original;
      else delete prototype.scrollIntoView;
    }
  });
});

describe("Settings shows nothing invented", () => {
  it("has no public booking link, no copy control and no public claim", () => {
    const { store, container } = renderSettings();
    const slug = getTenant(demoContext, store).slug;

    expect(container.innerHTML).not.toMatch(/lumin\.app/i);
    expect(pageText(container)).not.toMatch(/booking link/i);
    expect(pageText(container)).not.toMatch(/preview booking page/i);
    expect(screen.queryByRole("button", { name: /copy/i })).toBeNull();
    expect(container.querySelector('[aria-label*="copy" i], [aria-label*="copied" i]')).toBeNull();
    expect(screen.queryByText("Public")).toBeNull();
    // The slug is shown once, as an identifier: never as part of a host, path or link.
    expect(pageText(container).split(slug)).toHaveLength(2);
    expect(container.querySelector(`a[href*="${slug}"]`)).toBeNull();
    // The one link to /embed names the page it opens.
    const embed = screen.getAllByRole("link").filter((link) => hrefOf(link) === `${BASENAME}/embed`);
    expect(embed.map((link) => link.textContent?.trim())).toEqual(["Open Booking Form"]);
  });

  it("has no notification switches and says preferences cannot be saved, with no delivery claim", () => {
    const { store, container } = renderSettings();
    const card = container.querySelector<HTMLElement>("#notifications");
    if (!card) throw new Error("Notifications card is missing");
    const version = store.getVersion();

    expect(screen.queryByRole("switch")).toBeNull();
    expect(container.querySelector('[role="switch"], .kit-switch')).toBeNull();
    expect(within(card).getByText("Notification preferences cannot be saved in this demo.")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open Communications" })).toHaveAttribute("href", `${BASENAME}/communications`);
    expect(card.textContent).not.toMatch(
      /\b(sent|sends|sending|receives?|inbox|tells you|each morning|24 hours before|to owners|to the customer)\b/i,
    );
    expect(store.getVersion()).toBe(version);
  });

  it("says what saving another timezone and currency really does in this demo", () => {
    const { store, container } = renderSettings();
    const booking = listBookings(demoContext, {}, store)[0]!;
    const customer = listCustomers(demoContext, store)[0]!;
    const slotBefore = fmtSlot(getTenant(demoContext, store), booking.slotStart, booking.slotEnd);
    const instantBefore = booking.slotStart;
    const revenueBefore = getWeekConfirmedRevenue(demoContext, store);
    const lifetimeBefore = customerLifetimeValue(demoContext, customer.id, store);
    const priceBefore = { ...booking.pricing.total };
    expect(revenueBefore).toMatchObject({ currency: "USD" });
    expect(revenueBefore.amount).toBeGreaterThan(0);

    // The hint states it before anything is saved…
    const hint = screen.getByText(/Changing the timezone changes how every booking time is displayed, existing bookings\s+included/);
    expect(hint).toHaveTextContent(
      /relabels the dashboard revenue and customer lifetime value totals without converting them\. Each stored booking and service keeps its original currency/,
    );
    expect(pageText(container)).not.toMatch(/retain their stored currency/i);
    expect(screen.getByText(/USD default currency/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "Asia/Tokyo" } });
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "EUR" } });
    fireEvent.click(save());

    // …and the store does exactly that: times move, amounts do not, and the two totals take the new label.
    const tenant = getTenant(demoContext, store);
    expect(tenant).toMatchObject({ timezone: "Asia/Tokyo", currency: "EUR" });
    expect(fmtSlot(tenant, booking.slotStart, booking.slotEnd)).not.toBe(slotBefore);
    expect(booking.slotStart).toBe(instantBefore);
    expect(getWeekConfirmedRevenue(demoContext, store)).toEqual({ amount: revenueBefore.amount, currency: "EUR" });
    expect(customerLifetimeValue(demoContext, customer.id, store)).toEqual({ amount: lifetimeBefore.amount, currency: "EUR" });
    expect(booking.pricing.total).toEqual(priceBefore);
    expect(screen.getByText(/EUR default currency/)).toBeInTheDocument();
  });

  it("makes none of the earlier claims about team, hours or guides that its destinations do not support", () => {
    const { container } = renderSettings();
    const text = pageText(container);
    for (const claim of [/managed in media/i, /set per member/i, /manage team/i, /open team/i, /review team access/i, /guides/i, /open resources/i]) {
      expect(text).not.toMatch(claim);
    }
    expect(screen.getByRole("link", { name: "Open Bookable resources" })).toHaveAttribute("href", "/portal/services/resources");
    expect(screen.getByRole("link", { name: "Open Payments" })).toHaveAttribute("href", "/portal/payments");
    expect(screen.getByText(/120 minutes’ notice · 30 days ahead · 30-minute intervals/)).toBeVisible();
  });

  it("shows the workspace status as a label, not the raw record value", () => {
    renderSettings();
    const details = screen.getByRole("complementary", { name: "Workspace details" });
    expect(within(details).getByText("Active")).toBeInTheDocument();
    expect(within(details).queryByText("active")).toBeNull();
  });
});

describe("On this page", () => {
  it("lists the sections in the order of the cards", () => {
    const { container } = renderSettings();
    const nav = screen.getByRole("navigation", { name: "On this page" });
    const listed = within(nav)
      .getAllByRole("link")
      .map((link) => hrefOf(link).slice(1));
    const cards = Array.from(container.querySelectorAll(".settings-main > section[id]")).map((card) => card.id);

    expect(cards).toEqual(SECTIONS);
    expect(listed).toEqual(cards);
  });

  it("does not carry the connected settings navigation name, whose pill style targets it", () => {
    renderSettings();
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).toBeNull();
  });

  it("draws the Team section with the users icon, not the fallback grid", () => {
    const { container } = renderSettings();
    const fallback = render(<PortalIcon name="dashboard" />).container.querySelector("svg")?.innerHTML;
    const users = render(<PortalIcon name="users" />).container.querySelector("svg")?.innerHTML;
    const teamIcons = [
      container.querySelector('.settings-nav a[href="#team"] svg'),
      container.querySelector("#team .kit-icon-tile svg"),
    ];

    expect(users).toBeTruthy();
    expect(users).not.toBe(fallback);
    for (const icon of teamIcons) expect(icon?.innerHTML).toBe(users);
  });
});

describe("Demo contact and persistence", () => {
  const owner = { ownerName: "Owner Example", email: "owner@example.test", serviceKey: "vehicle-rental" };

  it("edits the saved owner, keeps the selected service type and never modifies sample members", () => {
    saveDemoOnboarding(owner);
    const { store } = renderSettings();
    const before = JSON.stringify(store.members);
    expect(screen.getByText("Vehicle Rental")).toBeVisible();
    const opener = screen.getByRole("button", { name: "Edit owner contact" });
    fireEvent.click(opener);
    fireEvent.change(screen.getByLabelText("Owner email"), { target: { value: "missing-at" } });
    fireEvent.click(screen.getByRole("button", { name: "Save owner contact" }));
    expect(screen.getByRole("alert")).toHaveTextContent("valid email");
    expect(readDemoOnboarding()).toEqual(owner);
    fireEvent.change(screen.getByLabelText("Owner email"), { target: { value: " updated@example.test " } });
    fireEvent.click(screen.getByRole("button", { name: "Save owner contact" }));
    expect(opener).toHaveFocus();
    expect(readDemoOnboarding()).toEqual({ ...owner, email: "updated@example.test" });
    expect(JSON.stringify(store.members)).toBe(before);
    cleanup();
    renderSettings();
    expect(screen.getByText("updated@example.test")).toBeVisible();
  });

  it.each([otherContext, { ...demoContext, role: "BUSINESS_STAFF" as const }])("does not expose local setup to another business or staff", ctx => {
    saveDemoOnboarding(owner);
    render(<MemoryRouter><PortalProvider ctx={ctx} store={createStore()}><SettingsPage /></PortalProvider></MemoryRouter>);
    expect(screen.queryByText(owner.email)).toBeNull();
    expect(screen.queryByText(owner.ownerName)).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit owner contact" })).toBeNull();
  });

  it("never overwrites changed setup data when an old owner draft is submitted", () => {
    saveDemoOnboarding(owner);
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Edit owner contact" }));
    saveDemoOnboarding({ ...owner, serviceKey: "housekeeping" });
    fireEvent.click(screen.getByRole("button", { name: "Save owner contact" }));
    expect(screen.getByRole("alert")).toHaveTextContent("setup changed");
    expect(readDemoOnboarding()?.serviceKey).toBe("housekeeping");
  });

  it("reports storage failure and verifies a successful retry and reload without a second settings change", () => {
    const store = createStore();
    watchDemoPortalServices(store);
    renderSettings(store);
    const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("full"); });
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Reload Studio" } });
    fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "UTC" } });
    fireEvent.click(save());
    expect(screen.getByText(/Browser storage could not be verified/)).toHaveFocus();
    expect(screen.queryByText("Changes saved in this browser.")).toBeNull();
    writes.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "Retry browser save" }));
    expect(screen.getByText("Changes saved in this browser.")).toHaveFocus();
    expect(settingsEvents(store)).toHaveLength(1);
    const restored = createStore();
    restoreDemoPortalServices(restored);
    expect(getTenant(demoContext, restored)).toMatchObject({ name: "Reload Studio", timezone: "UTC" });
    expect(listSavedEmbedServices()[0]).toMatchObject({ businessName: "Reload Studio", timezone: "UTC" });
  });
});

describe("Business profile form", () => {
  it("saves only the field that changed, once, when the form is submitted with Enter", () => {
    const { store } = renderSettings();
    const before = settingsEvents(store).length;
    const zone = screen.getByLabelText("Timezone");
    const form = zone.closest("form")!;
    // Enter in a field submits the form through its submit button.
    expect(save()).toHaveAttribute("type", "submit");
    expect((save() as HTMLButtonElement).form).toBe(form);

    fireEvent.change(zone, { target: { value: "Europe/London" } });
    fireEvent.submit(form);

    expect(settingsEvents(store)).toHaveLength(before + 1);
    expect(settingsEvents(store).at(-1)?.data).toEqual({ fields: ["timezone"] });
    expect(getTenant(demoContext, store)).toMatchObject({ name: "Demo Services Co", timezone: "Europe/London", currency: "USD" });
  });

  it("moves focus to the result after Save and Cancel instead of dropping it with the disabled button", () => {
    const store = createStore();
    watchDemoPortalServices(store);
    renderSettings(store);
    const name = screen.getByLabelText("Business name");
    fireEvent.change(name, { target: { value: "Focus Studio" } });
    save().focus();
    fireEvent.click(save());
    expect(save()).toBeDisabled();
    expect(screen.getByText("Changes saved in this browser.")).toHaveFocus();

    fireEvent.change(name, { target: { value: "Discarded Studio" } });
    cancel().focus();
    fireEvent.click(cancel());
    expect(name).toHaveValue("Focus Studio");
    expect(cancel()).toBeDisabled();
    expect(screen.getByText("Unsaved changes discarded.")).toHaveFocus();
  });

  it("treats a name that differs only by surrounding spaces as unchanged", () => {
    const { store } = renderSettings();
    const before = settingsEvents(store).length;
    const name = screen.getByLabelText("Business name");
    fireEvent.change(name, { target: { value: "Demo Services Co " } });
    expect(save()).toBeDisabled();
    expect(cancel()).toBeDisabled();
    fireEvent.submit(name.closest("form")!);
    expect(settingsEvents(store)).toHaveLength(before);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("exposes the Save and Cancel buttons as a named group", () => {
    renderSettings();
    const group = screen.getByRole("group", { name: "Profile actions" });
    expect(within(group).getAllByRole("button").map(button => button.textContent)).toEqual(["Save changes", "Cancel"]);
  });
});
