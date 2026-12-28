import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AssistantProposal, AssistantTurn } from "@lumin/contracts";
import { AssistantError } from "@lumin/runtime-client";
import { createAssistantFixture, FIXTURE_TENANT } from "@lumin/runtime-client/src/assistant-fixture";
import { assistantWith, choose, csv, press, write } from "../test-utils/assistant-page";

/** What the owner has at hand while the page changes: another conversation, a reload, a stop, a question or a field elsewhere. */
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => sessionStorage.clear());
const list = (count = 160, name = "list.csv", what?: string) => new File([csv(count, what)], name), group = () => screen.queryByRole("group", { name: "Reviewed files" });
const question = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Question" }), elsewhere = () => screen.getByLabelText("Field of the page");
const act = async () => { fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "act" } }); };
/** The numbers of the rows that went along with each question. */
const rows = (files: (string | undefined)[]) => files.map(text => { const all = [...text?.matchAll(/ number (\d+) /g) ?? []].map(([, n]) => Number(n)); return all.length ? all[0] + "-" + all.at(-1) : text; });
const stored = () => Object.keys({ ...sessionStorage }).filter(key => key.endsWith(":files"));
async function attached(files: File[], parts: number, words = "Add these") {
  await choose(...files);
  if (parts > 1) await screen.findByText(new RegExp("^" + parts + " parts\\.")); else await screen.findByLabelText("Text to add");
  press(/^Add reviewed/);
  write(words);
}
async function picture(add?: (saved: () => void, failed: (error: Error) => void) => void, answers: Parameters<typeof assistantWith>[0] = []) {
  vi.spyOn(await import("./JourneyAppearanceEditor"), "preparePhoto").mockImplementation(async file => { if (/broken/.test(file.name)) throw new Error("x"); return { src: "data:image/webp;base64,UklGRg==", alt: "" }; });
  const page = await assistantWith(answers, { compact: true }), pick = (name = "sunset.jpg") => fireEvent.change(screen.getByLabelText(/^Picture for the Media library/), { target: { files: [new File(["a"], name, { type: "image/jpeg" })] } });
  if (add) page.pictures.add.mockImplementation(() => new Promise((saved, failed) => add(() => saved(undefined), failed)));
  await act();
  fireEvent.click(screen.getByText("Add a picture for a service"));
  pick();
  fireEvent.change(await screen.findByLabelText("What it shows"), { target: { value: "Sunset at the pier" } });
  return { ...page, pick, field: () => screen.getByLabelText<HTMLInputElement>("What it shows") };
}

describe("the words that go with every part", () => {
  const US = "Add these, prices are in US dollars", CA = "Add these, prices are in Canadian dollars";
  it("are the corrected ones after a question that never arrived or was stopped", async () => {
    for (const first of [new AssistantError("refused", "BUSINESS_BUSY"), { status: "stopped" as const }]) {
      sessionStorage.clear();
      const { texts } = await assistantWith([first]);
      await attached([list()], 4, US);
      press("Send");
      await waitFor(() => expect(group()).toHaveTextContent("Goes with your words: " + US + " Write others and send them to change that."));
      write(CA);
      press("Send");
      expect(await screen.findByText("All 4 parts are read.")).toBeVisible();
      expect(texts().map(text => text!.replace(/\n\n\(Part (\d).*/, " $1"))).toEqual([US + " 1", ...[1, 2, 3, 4].map(part => CA + " " + part)]);
      cleanup();
    }
  }, 20000);
  it("stay the first ones when the owner only answers a question", async () => {
    const { texts } = await assistantWith([{}, { question: true }]);
    await attached([list()], 4, US);
    press("Send");
    await waitFor(() => expect(group()).toHaveTextContent("The next parts go with your words: " + US));
    expect(group()).not.toHaveTextContent("Write others");
    write("Yes, two hours");
    press("Send");
    await screen.findByText("All 4 parts are read.");
    expect(texts().map(text => text!.replace(/\n\n\(Part (\d).*/, " $1"))).toEqual([US + " 1", US + " 2", "Yes, two hours 2", US + " 3", US + " 4"]);
  }, 20000);
  it("have to fit next to the longest part, and the page says so before anything is sent", async () => {
    const { asked } = await assistantWith([]), long = "Add these. " + "Each package includes travel in the city. ".repeat(24);
    await choose(new File(["Wash $9"], "a.txt"));
    await screen.findByLabelText("Text to add");
    await attached([list()], 5, long);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Use up to 4000 characters including the longest part of your files, because your words go with each of them.");
    write("Add these");
    press("Send");
    await screen.findByText("All 5 parts are read.");
    expect(asked).toHaveLength(5);
  }, 20000);
});

describe("a reload while the answer to a part is still written", () => {
  it("counts that answer when it is there, and no part goes twice", async () => {
    const { files, finish, reload } = await assistantWith([{}, "hold"]);
    await attached([list()], 4);
    press("Send");
    await waitFor(() => expect(files()).toHaveLength(2));
    reload();
    await screen.findByText(/^Add these\s+\(Part 2 of 4/);
    finish();
    expect(await screen.findByText(/^Part 3 of 4 is next:/)).toHaveTextContent("What you changed in them or left out has to be changed again.");
    await choose(list());
    expect(await screen.findByText(/^4 parts\./)).toHaveTextContent("2 of them were read before.");
    press("Add reviewed 2 parts to question");
    press("Go on with part 3 of 4");
    await screen.findByText("All 4 parts are read.");
    expect(rows(files())).toEqual(["1-51", "52-101", "102-149", "150-160"]);
    // The answers of before the reload are on the page as well, so all of it is compared.
    expect(screen.getByText("160 lines of it are on no card")).toBeInTheDocument();
  }, 20000);
  it("leaves nothing behind when that was the last part", async () => {
    const { files, finish, open } = await assistantWith([{}, "hold"]);
    await attached([list(100)], 2);
    press("Send");
    await waitFor(() => expect(files()).toHaveLength(2));
    cleanup();
    finish();
    open();
    await waitFor(() => expect(stored()).toEqual([]));
    press("New conversation");
    await screen.findByText(/^Ask about your business/);
    expect(screen.queryByText(/is next:/)).toBeNull();
  }, 20000);
  it("is settled from the conversation in which the part was asked, also when another one is open", async () => {
    const { files, finish, open, turns } = await assistantWith([{}, "hold", {}]);
    await attached([list()], 4);
    press("Send");
    await waitFor(() => expect(files()).toHaveLength(2));
    cleanup();
    finish();
    // Something was asked in another window since then, so that conversation is the first in the list.
    turns.push({ ...turns[0]!, id: "83000000-0000-4000-8000-000000000001", conversationId: "83000000-0000-4000-8000-000000000002", number: 1, request: "Hello" });
    open();
    await screen.findByText("Hello");
    expect(await screen.findByText(/^Part 3 of 4 is next:/)).toBeVisible();
  }, 20000);
});

describe("a question of which nobody knows whether it has arrived", () => {
  it("that has not is not looked for elsewhere, and its part comes again", async () => {
    for (const first of [[], [{}]]) {
      sessionStorage.clear();
      const { files, reload } = await assistantWith([...first, new AssistantError("unknown")]), at = first.length + 1;
      await attached([list()], 4);
      press("Send");
      await screen.findByText(/^Delivery is uncertain\. Check/);
      reload();
      await screen.findByText(/^Delivery is uncertain\. The file was not saved\./);
      // Nothing is settled as long as it can still arrive.
      expect(JSON.parse(sessionStorage.getItem(stored()[0]!)!).turnId).toBeTruthy();
      press("Dismiss retry");
      await waitFor(() => expect(JSON.parse(sessionStorage.getItem(stored()[0]!)!).turnId).toBeUndefined());
      await act();
      expect(screen.getByText(new RegExp("^Part " + at + " of 4 is next:"))).not.toHaveTextContent("another conversation");
      await choose(list());
      await screen.findByText(/^4 parts\./);
      press(/^Add reviewed/);
      press("Go on with part " + at + " of 4");
      await screen.findByText("All 4 parts are read.");
      expect(rows(files().slice(-(5 - at)))).toEqual(["1-51", "52-101", "102-149", "150-160"].slice(at - 1));
      cleanup();
    }
  }, 20000);
  it("goes on here when its conversation is deleted in another window", async () => {
    const { files, turns, reload } = await assistantWith([{}, "hold"]), other = { id: "83000000-0000-4000-8000-000000000001", conversationId: "83000000-0000-4000-8000-000000000002", number: 1, request: "Hello" };
    await attached([list()], 4);
    press("Send");
    await waitFor(() => expect(files()).toHaveLength(2));
    press("New conversation");
    await screen.findByRole("button", { name: "Open it to go on" });
    turns.splice(0, 2, { ...turns[0]!, ...other });
    press("Open it to go on");
    await screen.findByRole("alert");
    press("New conversation");
    await waitFor(() => expect(group()).toHaveTextContent("This was not read to its end."));
    expect(screen.getByRole("button", { name: "Read part 2 of 4 again" })).toBeVisible();
    // Also when the page was closed meanwhile.
    write("");
    reload();
    await screen.findByText("Hello");
    expect(await screen.findByText(/^Part 2 of 4 is next:/)).not.toHaveTextContent("another conversation");
  }, 20000);
});

describe("another conversation", () => {
  it("leaves files that are looked at, their corrections and a picture where they are", async () => {
    await picture();
    await choose(new File(["Wash $9"], "a.txt"));
    fireEvent.change(await screen.findByLabelText("Text to add"), { target: { value: "Wash $10, corrected by hand" } });
    press("New conversation");
    await screen.findByText(/^Ask about your business/);
    expect(await screen.findByLabelText("Mode")).toHaveValue("act");
    expect(screen.getByLabelText("Text to add")).toHaveValue("Wash $10, corrected by hand");
    expect(screen.getByAltText("Picture to save")).toBeVisible();
    expect(screen.getByLabelText("What it shows")).toHaveValue("Sunset at the pier");
  }, 20000);
  it("leaves attached files where they are, and goes on with begun ones only when the owner says so", async () => {
    const { files, texts } = await assistantWith([{ status: "stopped" }]);
    await attached([list()], 4);
    press("New conversation");
    await act();
    expect(group()).toHaveTextContent("Part 1 of 4");
    press("Send");
    await screen.findByText(/^This was not read to its end\./);
    press("New conversation");
    await screen.findByText(/^Ask about your business/);
    expect(group()).toHaveTextContent("Part 1 of 4");
    press("Go on with part 2 of 4");
    await screen.findByText(/^All 4 parts are read\./);
    expect(rows(files())).toEqual(["1-51", "52-101", "102-149", "150-160"]);
    expect(texts()[1]).toMatch(/^Add these\n/);
    // The cards of the first part are in the other conversation.
    expect(screen.getByText("1 of them in another conversation or further back, so their rows are not compared here.", { exact: false })).toBeVisible();
    expect(screen.getByText("109 lines of it are on no card")).toBeInTheDocument();
  }, 20000);
  it("does not ask again for a part whose answer is still written, and leads back to it", async () => {
    const { files, finish } = await assistantWith([{}, "hold"]);
    await attached([list()], 4);
    press("Send");
    await waitFor(() => expect(files()).toHaveLength(2));
    press("New conversation");
    await screen.findByText(/^Ask about your business/);
    expect(group()).toHaveTextContent("Part 2 of 4 of your files was asked in another conversation. Its answer is there.");
    // A question here goes without them.
    write("What is a package?");
    press("Send");
    await screen.findByText("Read.");
    expect(files()).toEqual([expect.any(String), expect.any(String), undefined]);
    finish();
    fireEvent.click(await screen.findByRole("button", { name: "Open it to go on" }));
    await screen.findByText("All 4 parts are read.");
    expect(rows(files().filter(Boolean))).toEqual(["1-51", "52-101", "102-149", "150-160"]);
  }, 20000);
  it("that is deleted takes only its own answer along", async () => {
    const { files } = await assistantWith([{}, "hold"]);
    await attached([list()], 4);
    press("Send");
    await waitFor(() => expect(files()).toHaveLength(2));
    press("New conversation");
    press(await screen.findByRole("button", { name: "Delete" }).then(button => button.textContent!));
    press("Confirm delete");
    await act();
    await waitFor(() => expect(group()).toHaveTextContent("This was not read to its end."));
    press("Read part 2 of 4 again");
    await screen.findByText(/^All 4 parts are read\./);
    expect(rows(files())).toEqual(["1-51", "52-101", "52-101", "102-149", "150-160"]);
  }, 20000);
  it("does not make rows look left out that are on a card", async () => {
    const base = (await createAssistantFixture("conversation", { pace: 0 }).proposals(FIXTURE_TENANT, {})).proposals[0]!;
    let number = 0;
    const cardOf = (text: string, turn: AssistantTurn): AssistantProposal => ({ ...base, id: "83000000-0000-4000-8000-" + String(++number).padStart(12, "0"), number, turnId: turn.id, conversationId: turn.conversationId, status: "applied", decidedAt: turn.finishedAt, receipt: null,
      steps: text.split("\n").filter(line => /^Package/.test(line)).map(line => ({ ...base.steps[0]!, target: { ...base.steps[0]!.target, name: line.split(",")[0]! }, changes: [] })) });
    await assistantWith([{}, { status: "stopped" }], { cardOf });
    await attached([list()], 4);
    press("Send");
    await screen.findByText(/^This was not read to its end\./);
    press("New conversation");
    press("Read part 2 of 4 again");
    expect(await screen.findByText(/^All 4 parts are read\./)).toBeVisible();
    expect(screen.queryByText(/on no card$/)).toBeNull();
  }, 20000);
});

describe("files that are chosen again after a reload", () => {
  it("name the one that is missing, until it is read as well or the owner forgets it", async () => {
    const page = await assistantWith([{}, { status: "stopped" }]), tours = () => list(100, "tours.csv", "Tour");
    await attached([list(100, "packages.csv"), tours()], 4);
    press("Send");
    await screen.findByText(/^This was not read to its end\./);
    page.reload();
    expect(await screen.findByText(/^Part 2 of 4 is next:/)).toHaveTextContent("packages.csv, tours.csv");
    await choose(list(100, "packages.csv"));
    expect(await screen.findByText(/^Not chosen again:/)).toHaveTextContent("Not chosen again: tours.csv. It was not read to the end.");
    press("Add reviewed 1 part to question");
    // It is still known after one more reload.
    expect(JSON.stringify({ ...sessionStorage })).toContain("tours.csv");
    press("Go on with part 2 of 2");
    await screen.findByText("All 2 parts are read.");
    expect(await screen.findByText(/^Not read yet:/)).toHaveTextContent("Not read yet: tours.csv. Files are never kept, so choose the same file again to go on there.");
    await choose(tours());
    await screen.findByText(/^2 parts\./);
    expect(screen.queryByText(/^Not chosen again:/)).toBeNull();
    press("Add reviewed 2 parts to question");
    press("Go on with part 1 of 2");
    await waitFor(() => expect(page.files()).toHaveLength(5));
    await waitFor(() => expect(stored()).toEqual([]));
    expect(page.files().slice(3).join("\n").match(/^Tour number/gm)).toHaveLength(100);
  }, 20000);
  it("do not go a second time together with a short one that was not read", async () => {
    const page = await assistantWith([{}, { status: "stopped" }]), short = () => [new File(["Wash $9"], "a.txt"), new File(["Polish $29"], "b.txt")];
    await choose(short()[0]!);
    await screen.findByLabelText("Text to add");
    await attached([short()[1]!], 2);
    press("Send");
    await screen.findByText(/^This was not read to its end\./);
    page.reload();
    await screen.findByText(/^Part 2 of 2 is next:/);
    await choose(...short());
    expect(await screen.findByText(/^2 parts\./)).toHaveTextContent("1 of them was read before.");
    press("Add reviewed 1 part to question");
    press("Go on with part 2 of 2");
    await screen.findByText("All 2 parts are read.");
    expect([page.files(), page.texts().at(-1)]).toEqual([["Wash $9", "Polish $29", "Polish $29"], "Add these\n\n(Part 2 of 2 of my files. This is the last one.)"]);
  }, 20000);
  it("can be chosen twice without going twice, and make room when they are left out", async () => {
    await assistantWith([]);
    await choose(list(100));
    await screen.findByText(/^2 parts\./);
    await choose(list(100, "the same.csv"));
    expect(await screen.findByText("the same.csv is here already.")).toBeVisible();
    expect(screen.getByText(/^2 parts\./)).toBeVisible();
    press("Discard files");
    const opened = async (count: number) => { await waitFor(() => expect(screen.getByText(new RegExp("^" + count + " parts\\."))).toBeVisible()); };
    await choose(...Array.from({ length: 10 }, (_, n) => list(50 + n, n + ".csv")));
    await opened(10);
    await choose(list(70, "late.csv"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose up to 10 files at once.");
    fireEvent.click(screen.getAllByRole("button", { name: "Leave this part out", hidden: true })[0]!);
    await choose(list(70, "late.csv"));
    expect(await screen.findAllByText(/^late\.csv/)).not.toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
  }, 20000);
});

describe("the keyboard", () => {
  it("stays in the field of the page in which the owner types by the time a picture is saved", async () => {
    let done = () => {};
    const { field } = await picture(saved => { done = saved; });
    press("Save to Media library");
    elsewhere().focus();
    done();
    await screen.findByText(/^Saved in your Media library\./);
    expect(elsewhere()).toHaveFocus();
    expect(question()).toHaveValue('Use "Sunset at the pier" as the cover of ');
    expect(screen.queryByLabelText("What it shows")).toBeNull();
    expect(field).toThrow();
  }, 20000);
  it("goes on to the question after a picture is saved, and stays at the description when that fails", async () => {
    const ends: { saved: () => void; failed: (error: Error) => void }[] = [];
    const { field, pick } = await picture((saved, failed) => ends.push({ saved, failed }));
    field().focus();
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(field()).toHaveAttribute("readonly");
    expect(field()).toBeEnabled();
    ends[0]!.failed(new Error("The library is full."));
    expect(await screen.findByRole("alert")).toHaveTextContent("The library is full.");
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue("Sunset at the pier");
    fireEvent.keyDown(field(), { key: "Enter" });
    // Pressed twice, it is still saved once.
    fireEvent.keyDown(field(), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Saving…" }));
    ends[1]!.saved();
    await waitFor(() => expect(question()).toHaveFocus());
    expect(ends).toHaveLength(2);
    // The next picture shows something else.
    pick("boat.jpg");
    expect(await screen.findByLabelText("What it shows")).toHaveValue("");
  }, 20000);
  it("goes to the question when the assistant asks something, unless the owner types elsewhere by then", async () => {
    const { finish, turns } = await assistantWith(["hold", { question: true }], { compact: true });
    await screen.findByLabelText("Mode");
    write("Add a tour");
    press("Send");
    await waitFor(() => expect(turns).toHaveLength(1));
    elsewhere().focus();
    finish();
    await screen.findByText("Read.");
    write("Add another one");
    press("Send");
    await waitFor(() => expect(screen.getAllByText("Read.")).toHaveLength(2));
    await screen.findByLabelText("Mode");
    expect(elsewhere()).toHaveFocus();
    elsewhere().blur();
    cleanup();
    const again = await assistantWith([{ question: true }], { compact: true });
    await screen.findByLabelText("Mode");
    write("Add a tour");
    press("Send");
    await screen.findByText("Read.");
    await waitFor(() => expect(question()).toHaveFocus());
    expect(again.asked).toHaveLength(1);
  }, 20000);
});

it("keeps a good picture when the next one cannot be read", async () => {
  const { pick } = await picture();
  pick("broken.heic");
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a readable JPG, PNG or WebP image");
  expect(screen.getByAltText("Picture to save")).toBeVisible();
  expect(within(document.body).getByLabelText("What it shows")).toHaveValue("Sunset at the pier");
}, 20000);
