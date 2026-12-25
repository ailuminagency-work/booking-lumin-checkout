import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { ASSISTANT_CONTROLS, ASSISTANT_LIMITS } from "@lumin/contracts";
import { AssistantError } from "@lumin/runtime-client";
import { createAssistantFixture, FIXTURE_TENANT as tenant, type AssistantScenario } from "@lumin/runtime-client/src/assistant-fixture";
import { AssistantDestinations } from "./AssistantDestinations";
import { AssistantTools } from "./AssistantTools";
import { instantLabel } from "./calendar-time";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function prepare(sample: AssistantScenario) {
  const assistant = createAssistantFixture(sample, { pace: 0 });
  const overview = await assistant.overview(tenant);
  return { assistant, overview, tenant, changed: vi.fn() };
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("Assistant owner tools", () => {
  it("loads only the open checklist and refreshes when a new overview arrives", async () => {
    const props = await prepare("history");
    const notes = vi.spyOn(props.assistant, "notes");
    const messages = vi.spyOn(props.assistant, "outboundMessages");
    const setup = vi.spyOn(props.assistant, "setup");
    const page = render(<AssistantTools {...props} panel="setup" />);
    expect(await screen.findByText("Needs attention")).toBeVisible();
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.getByText("To do")).toBeVisible();
    expect(notes).not.toHaveBeenCalled();
    expect(messages).not.toHaveBeenCalled();
    page.rerender(<AssistantTools {...props} panel="setup" overview={{ ...props.overview }} />);
    await screen.findByText("Needs attention");
    expect(setup).toHaveBeenCalledTimes(2);
    page.rerender(<AssistantTools {...props} tenant="22222222-2222-4222-8222-222222222222" panel="setup" />);
    expect(screen.queryByText("Needs attention")).toBeNull();
    expect(setup).toHaveBeenCalledTimes(2);
  });

  it("shows the client's exact error and offers another read without automatic retries", async () => {
    const props = await prepare("new-business");
    const problem = new AssistantError("dependency");
    const setup = vi.spyOn(props.assistant, "setup").mockRejectedValueOnce(problem);
    render(<AssistantTools {...props} panel="setup" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(problem.message);
    expect(setup).toHaveBeenCalledTimes(1);
    click("Load again");
    expect(await screen.findByText("Business details")).toBeVisible();
    expect(setup).toHaveBeenCalledTimes(2);
  });

  it("uses the revision and the contact preference to restore a switched-off assistant", async () => {
    const props = await prepare("switched-off");
    const save = vi.spyOn(props.assistant, "saveSettings");
    render(<AssistantTools {...props} panel="settings" />);
    expect(screen.getByLabelText("Enable assistant")).not.toBeChecked();
    fireEvent.click(screen.getByLabelText("Enable assistant"));
    fireEvent.click(screen.getByLabelText(ASSISTANT_CONTROLS.shareContactDetails));
    type("Assistant name", "A".repeat(ASSISTANT_LIMITS.name + 1));
    expect(screen.getByRole("alert")).toHaveTextContent("Shorten");
    expect(screen.getByRole("button", { name: "Save assistant settings" })).toBeDisabled();
    type("Assistant name", "Casey");
    type("Standing instructions", "Use short paragraphs.");
    type("Tone", "concise");
    click("Save assistant settings");
    await screen.findByText("Assistant settings saved.");
    expect(props.changed).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect((await props.assistant.overview(tenant)).settings).toMatchObject({
      name: "Casey", enabled: true, tone: "concise", instructions: "Use short paragraphs.",
      shareContactDetails: true, revision: props.overview.settings.revision + 1,
    });
  });

  it("requires a fresh read before resubmitting uncertain preferences", async () => {
    const props = await prepare("conversation");
    const save = vi.spyOn(props.assistant, "saveSettings").mockRejectedValueOnce(new AssistantError("unknown"));
    render(<AssistantTools {...props} panel="settings" />);
    type("Assistant name", "Unverified");
    click("Save assistant settings");
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Save assistant settings" })).toBeDisabled();
    vi.spyOn(props.assistant, "overview").mockRejectedValueOnce(new AssistantError("dependency"));
    click("Load again");
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Save assistant settings" })).toBeDisabled();
    click("Load again");
    await waitFor(() => expect(screen.getByLabelText("Assistant name")).toHaveValue(props.overview.settings.name));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("uses exactly one new ID for a note after a lost reply, then edits and deletes it", async () => {
    const props = await prepare("conversation");
    const original = props.assistant.saveNote;
    const save = vi.spyOn(props.assistant, "saveNote").mockImplementationOnce(async (business, note) => {
      await original(business, note);
      throw new AssistantError("unknown");
    });
    render(<AssistantTools {...props} panel="notes" />);
    await screen.findByText("Products");
    click("New note");
    type("Note title", "Opening");
    type("Note text", "مرحبا\n<img src='fake'>");
    click("Save note");
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Note text")).toBeDisabled();
    expect(save).toHaveBeenCalledTimes(1);
    click("Save again");
    await screen.findByText("Note saved.");
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
    expect(save.mock.calls[0]![1].revision).toBe(0);
    expect((await props.assistant.notes(tenant)).notes).toHaveLength(3);
    expect(screen.getByText(/<img/)).toHaveAttribute("dir", "auto");
    expect(document.querySelector("img")).toBeNull();
    const row = within(screen.getByText("Opening").closest("article")!);
    fireEvent.click(row.getByRole("button", { name: "Edit note" }));
    type("Note title", "Updated");
    click("Save note");
    await screen.findByText("Updated");
    fireEvent.click(row.getByRole("button", { name: "Delete note" }));
    expect((await props.assistant.notes(tenant)).notes).toHaveLength(3);
    click("Confirm deletion");
    await screen.findByText("Note deleted.");
    expect((await props.assistant.notes(tenant)).notes).toHaveLength(2);
  });

  it("reloads current notes after a stale write and does not replay the write", async () => {
    const props = await prepare("conversation");
    const read = vi.spyOn(props.assistant, "notes");
    const save = vi.spyOn(props.assistant, "saveNote").mockRejectedValueOnce(new AssistantError("refused", "STALE"));
    render(<AssistantTools {...props} panel="notes" />);
    const row = within((await screen.findByText("Keys")).closest("article")!);
    fireEvent.click(row.getByRole("button", { name: "Edit note" }));
    type("Note text", "Obsolete edit");
    click("Save note");
    expect(await screen.findByText(/The latest notes are shown/)).toHaveTextContent(new AssistantError("refused", "STALE").message);
    expect(read).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue("Obsolete edit")).toBeNull();
  });

  it("links a too-long automatic message to its notification settings and does not repeat a cancellation", async () => {
    const props = await prepare("history");
    const page = await props.assistant.outboundMessages(tenant);
    const queued = page.messages.find(message => message.status === "queued")!;
    const problem = { code: "TOO_LONG" as const, message: "The text needs to be shorter." };
    const failed = { ...queued, id: crypto.randomUUID(), automatic: "confirmation" as const, status: "failed" as const, problem };
    vi.spyOn(props.assistant, "outboundMessages").mockResolvedValueOnce({ tenantId: tenant, messages: [queued, failed], nextCursor: null });
    const cancel = vi.spyOn(props.assistant, "cancelMessage").mockRejectedValueOnce(new AssistantError("unknown"));
    render(<MemoryRouter><AssistantTools {...props} panel="messages" /></MemoryRouter>);
    expect(await screen.findByText(problem.message)).toBeVisible();
    expect(screen.getByRole("link", { name: "Shorten notification text" })).toHaveAttribute("href", "/settings/notifications");
    click("Cancel message");
    click("Confirm cancellation");
    expect(await screen.findByRole("alert")).toHaveTextContent(new AssistantError("unknown").message);
    expect(screen.getByRole("button", { name: "Confirm cancellation" })).toBeDisabled();
    click("Load again");
    await screen.findByText("More");
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("keeps a lead message readable when its detail route is unavailable", async () => {
    const props = await prepare("history");
    const page = await props.assistant.outboundMessages(tenant);
    const message = { ...page.messages[0]!, leadId: crypto.randomUUID(), bookingId: null };
    vi.spyOn(props.assistant, "outboundMessages").mockResolvedValue({ tenantId: tenant, messages: [message], nextCursor: null });
    const renderTools = (operationsEnabled: boolean) => <MemoryRouter>
      <AssistantDestinations.Provider value={{ operationsEnabled, calendarEnabled: false, inventoryEnabled: false, journeyEnabled: false, operatingSettings: false }}>
        <AssistantTools {...props} panel="messages" />
      </AssistantDestinations.Provider>
    </MemoryRouter>;
    const mounted = render(renderTools(true));
    expect(await screen.findByRole("link", { name: "View lead" })).toHaveAttribute("href", "/leads/" + message.leadId);
    mounted.rerender(renderTools(false));
    expect(screen.queryByRole("link", { name: "View lead" })).toBeNull();
    expect(document.querySelector("[data-status]")).toBeVisible();
  });

  it("renders history, confirms queued cancellation, preserves automatic status and appends older messages", async () => {
    const props = await prepare("history");
    const outbound = vi.spyOn(props.assistant, "outboundMessages");
    const cancel = vi.spyOn(props.assistant, "cancelMessage");
    const first = await props.assistant.outboundMessages(tenant);
    outbound.mockClear();
    const page = render(<MemoryRouter><AssistantTools {...props} panel="messages" /></MemoryRouter>);
    await screen.findByText("More");
    expect(screen.getAllByRole("article")).toHaveLength(10);
    expect(screen.getAllByText(/Automatic reminder/).length).toBeGreaterThan(0);
    expect(screen.getByText("Unconfirmed")).toBeVisible();
    expect(screen.getByText("The text was erased after 90 days.")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Cancel message" })).toHaveLength(2);
    const message = first.messages.find(item => item.status === "queued")!;
    const queued = within(page.container.querySelector<HTMLElement>('article[data-status="queued"]')!);
    expect(queued.getByText("Created " + instantLabel(message.createdAt, props.overview.business.timezone))).toBeVisible();
    fireEvent.click(queued.getByRole("button", { name: "Cancel message" }));
    expect(cancel).not.toHaveBeenCalled();
    click("Confirm cancellation");
    expect(await queued.findByText("Cancelled")).toBeVisible();
    expect(cancel).toHaveBeenCalledWith(tenant, message.id);
    click("More");
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(11));
    expect(outbound).toHaveBeenLastCalledWith(tenant, { cursor: first.nextCursor });
    expect(screen.queryByText("More")).toBeNull();
  });
});
