import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ASSISTANT_RISK, type AssistantObjectType, type AssistantProposal } from "@lumin/contracts";
import { createAssistantFixture, FIXTURE_TENANT, type AssistantScenario } from "@lumin/runtime-client/src/assistant-fixture";
import { defaultAppearance, type Appearance } from "@lumin/flow-ui/src/v5-appearance";
import { encodeAppearance } from "@lumin/flow-ui/src/v5-codec";
import { instantLabel } from "./calendar-time";
import { AssistantDestinations, AssistantPictures, type PictureLibrary } from "./AssistantDestinations";
import { ConnectedAssistant } from "./ConnectedAssistant";
import { ProposalCard } from "./AssistantProposalCard";

afterEach(cleanup);

async function sample(name: AssistantScenario, number = 1) {
  const client = createAssistantFixture(name, { pace: 0 });
  const { now, business: { timezone } } = await client.overview(FIXTURE_TENANT);
  const { proposals } = await client.proposals(FIXTURE_TENANT);
  const card = proposals.find(item => item.number === number)!;
  return { card, now, timezone, busy: false, decide: vi.fn(), onPanel: vi.fn() };
}
const view = (props: Parameters<typeof ProposalCard>[0]) => <MemoryRouter><ProposalCard {...props} /></MemoryRouter>;
const button = (name: string) => screen.getByRole("button", { name });

it("lists dependencies, blocks approval and disables both decisions while busy", async () => {
  const props = await sample("set-up", 3);
  const { rerender } = render(view(props));
  expect(screen.getByRole("article")).toHaveAttribute("id", "proposal-3");
  expect(screen.queryByText(/Expires/)).toBeNull();
  for (const number of [1, 2]) {
    expect(screen.getByRole("link", { name: `Decide on #${number} first` })).toHaveAttribute("href", `#proposal-${number}`);
  }
  expect(button("Approve")).toBeDisabled();
  fireEvent.click(button("Approve"));
  expect(props.decide).not.toHaveBeenCalled();
  fireEvent.click(button("Reject"));
  expect(props.decide).toHaveBeenCalledExactlyOnceWith("reject");
  const unlocked = { ...props, card: { ...props.card, waitingFor: [] } };
  rerender(view({ ...unlocked, busy: true }));
  expect(button("Reject")).toBeDisabled();
  expect(button("Approve")).toBeDisabled();
  rerender(view(unlocked));
  expect(screen.queryByRole("link")).toBeNull();
  expect(button("Approve")).toHaveAttribute("type", "button");
  fireEvent.click(button("Approve"));
  expect(props.decide).toHaveBeenLastCalledWith("approve");
});

it("shows the pictures of a change with the owner's own access, and names those that cannot be shown", async () => {
  const props = await sample("set-up"), [before, after] = ["a0000000-0000-4000-8000-000000000001", "a0000000-0000-4000-8000-000000000002"] as const;
  const card: AssistantProposal = { ...props.card, steps: [
    { kind: "media.cover", target: { type: "service", id: before, name: "Sunset tour" }, picture: { before, after },
      changes: [{ field: "Cover", before: '"Old boat"', after: '"New boat"' }] },
    { kind: "media.cover", target: { type: "service", id: after, name: "Charter" }, picture: { before: null, after },
      changes: [{ field: "Cover", before: null, after: '"New boat"' }] },
  ] };
  const open = vi.fn<PictureLibrary["open"]>(id => id === before ? Promise.resolve("data:image/webp;base64,UklGRg==") : Promise.reject(new Error("gone")));
  const shown = (library?: PictureLibrary) => <AssistantPictures.Provider value={library}>{view({ ...props, card })}</AssistantPictures.Provider>;
  const library = { open, add: vi.fn() }, { rerender } = render(shown(library));
  expect(screen.getAllByText("Loading picture…")).toHaveLength(3);
  expect(await screen.findByRole("img", { name: '"Old boat"' })).toHaveAttribute("src", "data:image/webp;base64,UklGRg==");
  const missing = await screen.findAllByText(/This picture cannot be shown here/);
  expect(missing).toHaveLength(2);
  expect(within(missing[0]!).getByRole("link", { name: "Open Media library" })).toHaveAttribute("href", "/media");
  expect(open.mock.calls.map(([id]) => id)).toEqual([before, after, after]);
  expect(library.add).not.toHaveBeenCalled();
  // Without Media the words of the card still say which picture it is, and the decision stays with the owner.
  rerender(shown());
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getAllByText(/This picture cannot be shown here/)).toHaveLength(3);
  expect(screen.getAllByText('"New boat"')).toHaveLength(2);
  expect(button("Approve")).toBeEnabled();
});

const looks = async (changes: Partial<Appearance>, before: string | null = null) => {
  const props = await sample("set-up");
  const card: AssistantProposal = { ...props.card, steps: [{
    kind: "appearance.save", target: { type: "form_look", id: FIXTURE_TENANT, name: "Look of the booking forms" },
    changes: [{ field: "Accent color", before: "#7A5CFF", after: "#0F766E" }],
    look: { before, after: encodeAppearance({ ...defaultAppearance, ...changes }) },
  }] };
  return { ...props, card };
};
it("draws the proposed look with the booking form's own preview, next to the look of today, and nothing in it can be used", async () => {
  render(view(await looks({ accent: "#0F766E", buttonRadius: 30 })));
  const form = (await screen.findByText(/An example service in the new look/)).closest("figure")!;
  const drawn = () => form.querySelector<HTMLElement>(".v5-appearance")!;
  expect(drawn().style.getPropertyValue("--v5-accent")).toBe("#0F766E");
  expect(drawn().style.getPropertyValue("--v5-buttonRadius")).toBe("30px");
  expect(drawn().closest("[inert]")).toHaveAttribute("aria-hidden", "true");
  expect(within(form).getAllByRole("button").map(item => item.getAttribute("aria-label") ?? item.textContent))
    .toEqual(["Before", "After", "Mobile preview", "Tablet preview", "Desktop preview"]);
  // No price is made up for the example.
  expect(drawn()).toHaveTextContent("Example service");
  expect(form.textContent).not.toMatch(/[$€£]|\d+\.\d\d/);

  fireEvent.click(within(form).getByRole("button", { name: "Before" }));
  expect(drawn().style.getPropertyValue("--v5-accent")).toBe(defaultAppearance.accent);
  expect(form).toHaveTextContent("in the look of today");
  const width = () => drawn().parentElement!.style.width;
  expect(width()).toBe("376px");
  fireEvent.click(within(form).getByRole("button", { name: "Desktop preview" }));
  expect(width()).toBe("900px");
  fireEvent.change(within(form).getByRole("combobox", { name: "Screen" }), { target: { value: "3" } });
  expect(drawn()).toHaveTextContent("Tell us a little more");
});
it.each<[string, Partial<Appearance>, string, string]>([
  ["the calendar", { calendar: "strip", legend: false }, "Date and time", "376px"],
  ["the payment", { total: "normal" }, "Payment", "376px"],
  ["several screens", { calendar: "strip", total: "normal" }, "Service", "376px"],
  ["the layout", { layout: "split" }, "Service", "900px"],
  ["tablets only", { responsive: { mobile: {}, tablet: { padding: 24 }, desktop: {} } }, "Service", "650px"],
])("opens the preview where a change of %s can be seen", async (_, changes, name, width) => {
  render(view(await looks(changes)));
  const form = (await screen.findByText(/in the new look/)).closest("figure")!, select = within(form).getByRole<HTMLSelectElement>("combobox", { name: "Screen" });
  expect(select.selectedOptions[0]).toHaveTextContent(name);
  expect(form.querySelector<HTMLElement>(".v5-appearance")!.parentElement!.style.width).toBe(width);
});
it("says so when a look cannot be drawn, and keeps the list of changes", async () => {
  render(view(await looks({}, "#bl5-broken")));
  expect(await screen.findByText("The preview of this look cannot be shown here.")).toBeVisible();
  expect(screen.getByText("#0F766E")).toBeVisible();
  expect(button("Approve")).toBeEnabled();
});

it("shows all 25 texts before any decision, requires a second press and invalidates old confirmation", async () => {
  const props = await sample("many-texts");
  const { rerender } = render(view(props));
  const { card } = props;
  expect(screen.getByText(ASSISTANT_RISK.high.label)).toBeVisible();
  expect(screen.getByText(card.message!.from)).toBeVisible();
  const messages = document.querySelectorAll(".proposal-preview li");
  expect(messages).toHaveLength(25);
  card.message!.messages.forEach(({ name, address, body, detail }, index) => {
    const message = messages[index]!;
    for (const text of [name, address, body, detail!]) expect(message.textContent).toContain(text);
    expect(message.querySelector("p:last-child")).toHaveAttribute("dir", "auto");
  });
  expect(screen.getByText(/Business records read/)).toHaveTextContent(instantLabel(card.evidence.readAt, props.timezone));
  expect(screen.getByText(/Expires/)).toHaveTextContent(instantLabel(card.expiresAt, props.timezone));
  fireEvent.click(button("Approve"));
  expect(button("Go back")).toHaveFocus();
  expect(button("Approve")).toBeDisabled();
  fireEvent.click(button("Go back"));
  fireEvent.click(button("Approve"));
  rerender(view({ ...props, card: { ...card, digest: "a".repeat(64) } }));
  expect(screen.queryByRole("button", { name: "Confirm approval" })).toBeNull();
  fireEvent.click(button("Approve"));
  expect(props.decide).not.toHaveBeenCalled();
  fireEvent.click(button("Confirm approval"));
  expect(props.decide).toHaveBeenCalledExactlyOnceWith("approve");
});

it("keeps cancellation changes, consequences, email subject and body in the review as plain text", async () => {
  const props = await sample("cancellation");
  const { card } = props;
  const literal = '<img src="https://example.test"> ملحوظة\n<script>alert(1)</script>';
  render(view({ ...props, card: { ...card, warnings: [literal] } }));
  for (const step of card.steps) {
    expect(screen.getByRole("heading", { name: step.target.name })).toBeVisible();
    for (const change of step.changes) {
      const row = screen.getByText(change.field, { selector: "dt" }).parentElement!;
      expect(row.textContent).toContain(change.before ?? "New");
      expect(row.textContent).toContain(change.after ?? "Removed");
    }
  }
  for (const line of card.consequences) expect(screen.getByText(line)).toBeVisible();
  const message = card.message!;
  expect(screen.getByText(message.replyTo!)).toBeVisible();
  expect(screen.getByText(message.messages[0]!.subject!)).toBeVisible();
  expect(document.querySelector(".proposal-preview li p:last-child")!.textContent).toBe(message.messages[0]!.body);
  expect(document.querySelector(".proposal-caution li")!.textContent).toBe(literal);
  expect(document.querySelector("img,script,a")).toBeNull();
});

it("shows every result and the two distinct service-specific installation links", async () => {
  const props = await sample("decided", 7);
  render(view(props));
  const receipt = props.card.receipt!;
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  const result = within(screen.getByRole("region", { name: "Result" }));
  for (const line of receipt.lines) expect(result.getByText(line)).toBeVisible();
  const next = within(document.querySelector<HTMLElement>(".proposal-next")!);
  expect(next.getAllByRole("link")).toHaveLength(2);
  for (const step of receipt.nextSteps) {
    const item = next.getByText(step.text).closest("li")!;
    expect(within(item).getByRole("link")).toHaveAttribute("href", "/booking-journey?service=" + step.id + "&view=website");
  }
});

it("opens Portal objects and local Notes and Sent messages from receipts", async () => {
  const props = await sample("decided", 2);
  const { card } = props, receipt = card.receipt!, id = receipt.objects[0]!.id;
  const routes = {
    booking: "/bookings/" + id, lead: "/leads/" + id, service: "/services/" + id, unit: "/services/resources/" + id,
    category: "/services/categories", location: "/settings/locations", schedule: "/settings/availability", block: "/settings/availability",
    business: "/settings/business", automatic_messages: "/settings/notifications", form_look: "/embed", booking_form: "/booking-journey?service=" + id,
    website: "/booking-journey?service=" + id + "&view=website",
  };
  const types: AssistantObjectType[] = [...Object.keys(routes) as Array<keyof typeof routes>, "message", "note"];
  const objects = types.map(type => ({ type, id, name: "Fixture " + type }));
  render(view({ ...props, card: { ...card, receipt: { ...receipt, objects } } }));
  const links = screen.getAllByRole("link");
  Object.values(routes).forEach((href, index) => expect(links[index]).toHaveAttribute("href", href));
  for (const label of [/^Sent messages/, /^Notes/]) fireEvent.click(screen.getByRole("button", { name: label }));
  expect(props.onPanel.mock.calls).toEqual([["messages"], ["notes"]]);
});

const basicScreens = {
  operationsEnabled: false, inventoryEnabled: false, journeyEnabled: false,
  calendarEnabled: false, operatingSettings: false,
};

it("keeps fallback screens and local panels while gating each optional connected destination", async () => {
  const props = await sample("decided", 2);
  const { card } = props, receipt = card.receipt!, id = receipt.objects[0]!.id;
  const types: AssistantObjectType[] = ["booking", "business", "automatic_messages", "note", "message",
    "location", "service", "unit", "category", "schedule", "block", "lead", "booking_form", "website"];
  const objects = types.map(type => ({ type, id, name: "Fixture " + type }));
  const show = (screens: typeof basicScreens) => <AssistantDestinations.Provider value={screens}>
    {view({ ...props, card: { ...card, receipt: { ...receipt, objects, nextSteps: [] } } })}
  </AssistantDestinations.Provider>;
  const { rerender } = render(show(basicScreens));
  const links = () => screen.getAllByRole("link").map(link => link.getAttribute("href"));
  const fallback = ["/bookings/" + id, "/settings/business", "/settings/notifications"];
  expect(links()).toEqual(fallback);
  for (const type of types) expect(screen.getByText("Fixture " + type)).toBeVisible();
  fireEvent.click(button("Notes · Fixture note"));
  fireEvent.click(button("Sent messages · Fixture message"));
  expect(props.onPanel.mock.calls).toEqual([["notes"], ["messages"]]);

  const settings = { ...basicScreens, operatingSettings: true };
  rerender(show(settings));
  expect(links()).toEqual([...fallback, "/settings/locations"]);
  const inventory = { ...settings, inventoryEnabled: true };
  rerender(show(inventory));
  const catalog = [...fallback, "/settings/locations", "/services/" + id, "/services/resources/" + id, "/services/categories"];
  expect(links()).toEqual(catalog);
  const calendar = { ...inventory, calendarEnabled: true };
  const scheduling = [...catalog, "/settings/availability", "/settings/availability"];
  rerender(show({ ...calendar, operationsEnabled: true }));
  expect(links()).toEqual([...scheduling, "/leads/" + id]);
  rerender(show({ ...calendar, journeyEnabled: true }));
  const journey = "/booking-journey?service=" + id;
  expect(links()).toEqual([...scheduling, journey, journey + "&view=website", journey + "&view=arrange", "/embed?service=" + id]);
});

it("leads from an approved form to its journey and to its look with the same service ID, without sending the transcript", async () => {
  const props = await sample("decided", 3);
  const form = props.card.receipt!.objects.find(({type}) => type === "booking_form")!;
  const { rerender } = render(view(props));
  const link = screen.getByRole("link", {name: "Arrange booking journey for " + form.name});
  expect(link).toHaveAttribute("href", "/booking-journey?service=" + form.id + "&view=arrange");
  expect(screen.getByRole("link", {name: "See " + form.name + " in Booking Form"})).toHaveAttribute("href", "/embed?service=" + form.id);
  expect(props.decide).not.toHaveBeenCalled();
  rerender(view(await sample("decided", 2)));
  expect(screen.queryByRole("link", {name:/Arrange booking journey|in Booking Form/})).toBeNull();
});

it("keeps receipt lines, names and next steps readable in conversations and decisions without a journey editor", async () => {
  const assistant = createAssistantFixture("decided", { pace: 0 });
  const data = await assistant.overview(FIXTURE_TENANT);
  const access = { data, error: undefined, loading: false, available: true, refresh: vi.fn() };
  const { proposals } = await assistant.proposals(FIXTURE_TENANT);
  const receipt = proposals.find(item => item.number === 7)!.receipt!;
  render(<MemoryRouter><AssistantDestinations.Provider value={basicScreens}>
    <ConnectedAssistant assistant={assistant} tenant={FIXTURE_TENANT} access={access} />
  </AssistantDestinations.Provider></MemoryRouter>);
  async function check(panel: HTMLElement) {
    const first = await within(panel).findByText(receipt.nextSteps[0]!.text);
    const result = within(first.closest("section")!);
    for (const line of receipt.lines) expect(result.getByText(line)).toBeVisible();
    for (const step of receipt.nextSteps) expect(result.getByText(step.text)).toBeVisible();
    for (const object of receipt.objects) expect(result.getAllByText(object.name)[0]).toBeVisible();
    expect(result.queryByRole("link")).toBeNull();
    expect(result.queryByRole("button")).toBeNull();
    expect(result.getAllByText(/Unavailable in this Portal/)).toHaveLength(receipt.objects.length + receipt.nextSteps.length);
  }
  await check(await screen.findByRole("region", { name: "Conversation" }));
  fireEvent.click(button("Decisions"));
  await check((await screen.findByRole("heading", { name: "Proposal history" })).closest("section")!);
});

it("offers another look only on a permitted stale or failed proposal and marks erased messages", async () => {
  const props = await sample("decided", 8), again = vi.fn();
  const { rerender } = render(view({ ...props, again }));
  expect(screen.getByText(props.card.problem!.message)).toBeVisible();
  fireEvent.click(button("Ask the assistant to look again"));
  expect(again).toHaveBeenCalledOnce();
  rerender(view(props));
  expect(screen.queryByRole("button")).toBeNull();
  const cancelled = await sample("cancellation");
  const rejected: AssistantProposal = { ...cancelled.card, status: "rejected", decidedAt: cancelled.now, message: null };
  rerender(view({ ...cancelled, card: rejected, again }));
  expect(screen.getByText("The text was erased after 90 days.")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
});
