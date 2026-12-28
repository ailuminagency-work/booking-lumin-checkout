import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ASSISTANT_LIMITS as LIMIT, type AssistantOverview, type AssistantTurn } from "@lumin/contracts";
import type { AssistantClient, LiveTurn } from "@lumin/runtime-client";
import { createAssistantFixture, FIXTURE_TENANT } from "@lumin/runtime-client/src/assistant-fixture";
import { afterTurn, partNote, placeAfterReload, placeOf, readPlace, type Material } from "./AssistantFiles";
import { AssistantPictures } from "./AssistantDestinations";
import { ConnectedAssistant } from "./ConnectedAssistant";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => sessionStorage.clear());
const id = (n: number) => "83000000-0000-4000-8000-" + String(n).padStart(12, "0");
const csv = (count: number) => ["Name,Price,Duration", ...Array.from({ length: count }, (_, n) => `Package number ${n + 1} with everything that is in it,${n + 20},${(n + 1) * 5} min`)].join("\n");

/** An assistant that answers each question as the test says. `busy`: the machine stands still for a moment after every question, so the answer is there before the page has been drawn. */
async function assistantWith(answers: (Partial<AssistantTurn> | Error)[], busy = false) {
  const fixture = createAssistantFixture("new-business", { pace: 0 }), overview: AssistantOverview = await fixture.overview(FIXTURE_TENANT);
  const asked: Parameters<AssistantClient["send"]>[1][] = [], turns: AssistantTurn[] = [];
  const conversation = (conversationId: string) => ({ id: conversationId, title: "Prices", state: "idle" as const, createdAt: overview.now, updatedAt: overview.now, turnCount: turns.length });
  const assistant: AssistantClient = { ...fixture,
    conversations: async () => ({ tenantId: FIXTURE_TENANT, conversations: turns.length ? [conversation(turns[0]!.conversationId)] : [], nextCursor: null }),
    conversation: async (_, conversationId) => ({ tenantId: FIXTURE_TENANT, conversation: conversation(conversationId), turns: [...turns], proposals: [], hasEarlier: false }),
    send: async (_, question, { onChange } = {}) => {
      asked.push(question);
      const answer = answers.shift() ?? {};
      if (answer instanceof Error) throw answer;
      const turn: AssistantTurn = { id: question.turnId!, conversationId: question.conversationId!, number: turns.length + 1, mode: "act", status: "completed", request: question.input.kind === "message" ? question.input.text : null,
        reply: "Read.", question: false, activities: [], proposalIds: [], problem: null, stopRequested: false, startedAt: overview.now, finishedAt: overview.now, ...answer };
      turns.push(turn);
      const live: LiveTurn = { conversation: conversation(turn.conversationId), turn, proposals: [], link: "live" };
      onChange?.({ ...live, turn: { ...turn, status: "running", finishedAt: null, problem: null, question: false } });
      const answered = new Promise(done => setTimeout(done, 5)), until = performance.now() + (busy ? 12 : 0);
      while (performance.now() < until);
      await answered;
      onChange?.(live);
      return live;
    } } as AssistantClient;
  const access = { data: { ...overview, connections: { ...overview.connections, model: "connected" as const } }, error: undefined, loading: false, available: true, refresh: vi.fn() };
  const pictures = { open: async () => "", add: vi.fn(async () => {}) };
  const page = (status: AssistantOverview["status"]) => <MemoryRouter><AssistantPictures.Provider value={pictures}>
    <ConnectedAssistant assistant={assistant} tenant={FIXTURE_TENANT} actor="owner" access={{ ...access, data: { ...access.data, status } }} /></AssistantPictures.Provider></MemoryRouter>;
  let shown: ReturnType<typeof render>;
  const open = () => { shown = render(page("ready")); };
  open();
  return { asked, turns, open, pictures, status: (status: AssistantOverview["status"]) => shown.rerender(page(status)), texts: () => asked.map(({ input }) => input.kind === "message" ? input.text : null), files: () => asked.map(({ catalogSource: file }) => file?.kind === "text" ? file.text : file?.kind) };
}
async function choose(...files: File[]) {
  fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "act" } });
  const section = screen.getByText("Add service or package details from a file");
  if (!section.closest("details")!.open) fireEvent.click(section);
  fireEvent.change(screen.getByLabelText(/^Service list/), { target: { files } });
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const write = (words: string) => fireEvent.change(screen.getByRole("textbox", { name: "Question" }), { target: { value: words } });

it("reads a long list part by part with one press, each with the owner's words, and says when it is done", async () => {
  const { texts, files } = await assistantWith([]);
  await choose(new File([csv(160)], "Prices for Mr Smith.csv"));
  expect(await screen.findByText(/^4 parts\. Look at each one\./)).toBeVisible();
  expect(screen.getByLabelText("Text of part 1")).toHaveDisplayValue(/^Name,Price,Duration\nPackage number 1 /);
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  press("Add reviewed 4 parts to question");
  expect(screen.getByRole("group", { name: "Reviewed files" })).toHaveTextContent("Part 1 of 4 · Prices for Mr Smith.csv, 1 of 4");
  write("Add these packages");
  press("Send");
  expect(await screen.findByText("All 4 parts are read.", undefined, { timeout: 5000 })).toBeVisible();
  expect(texts()).toEqual([1, 2, 3].map(n => `Add these packages\n\n(Part ${n} of 4 of my files. The next one follows by itself.)`).concat("Add these packages\n\n(Part 4 of 4 of my files. This is the last one.)"));
  const rows = files().flatMap(text => text!.split("\n").slice(1));
  expect(rows).toEqual(csv(160).split("\n").slice(1));
  expect(JSON.stringify([texts(), files()])).not.toContain("Smith");
  // No card came out of it, so a script names every row, whatever the answers said.
  fireEvent.click(screen.getByText("160 lines of it are on no card"));
  press("Ask about these lines");
  expect(screen.getByRole("textbox", { name: "Question" })).toHaveDisplayValue(/^These lines of my file are on no card\. What about them\?\n> Package number 1 with/);
}, 15000);

it("waits with the next part while the assistant has a question, and sends the same part with the answer", async () => {
  const { texts, files } = await assistantWith([{ question: true, reply: "How long does each take?" }]);
  await choose(new File([csv(100)], "list.csv"));
  await screen.findByText(/^2 parts\./);
  press("Add reviewed 2 parts to question");
  write("Add these packages");
  press("Send");
  expect(await screen.findByText("It goes along with your answer.")).toBeVisible();
  expect(texts()).toHaveLength(1);
  write("One hour each");
  press("Send");
  await screen.findByText("All 2 parts are read.");
  expect(texts()).toEqual(["Add these packages\n\n(Part 1 of 2 of my files. The next one follows by itself.)", "One hour each\n\n(Part 1 of 2 of my files. The next one follows by itself.)", "Add these packages\n\n(Part 2 of 2 of my files. This is the last one.)"]);
  expect(files()[1]).toBe(files()[0]);
  expect(files()[2]).not.toBe(files()[0]);
}, 15000);

it("sends every part once, also on a machine that is busy at that moment", async () => {
  const { texts, files } = await assistantWith([], true);
  await choose(new File([csv(160)], "list.csv"));
  await screen.findByText(/^4 parts\./);
  press("Add reviewed 4 parts to question");
  write("Add these");
  press("Send");
  expect(await screen.findByText("All 4 parts are read.", undefined, { timeout: 5000 })).toBeVisible();
  expect(texts()).toEqual([1, 2, 3, 4].map(part => expect.stringContaining(`(Part ${part} of 4 of my files.`)));
  expect(new Set(files()).size).toBe(4);
}, 15000);

it("stops at a part that was not read to its end, and reads it again or goes on when the owner says so", async () => {
  const failed = { status: "failed" as const, reply: "", problem: { code: "MODEL_BUSY" as const, message: "The AI is busy.", retryable: true } };
  const { files, texts } = await assistantWith([{}, failed, { status: "stopped" }]);
  await choose(new File([csv(160)], "list.csv"));
  await screen.findByText(/^4 parts\./);
  press("Add reviewed 4 parts to question");
  write("Add these");
  press("Send");
  expect(await screen.findByText(/^This was not read to its end\./)).toBeVisible();
  expect(files()).toHaveLength(2);
  // Trying again without the file would only repeat the question.
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  press("Read part 2 of 4 again");
  await waitFor(() => expect(files()).toHaveLength(3));
  expect(files()[2]).toBe(files()[1]);
  press(await screen.findByRole("button", { name: "Go on with part 3 of 4" }).then(button => button.textContent!));
  await screen.findByText("All 4 parts are read.");
  expect(files()).toHaveLength(5);
  expect(texts().every(text => text!.startsWith("Add these\n\n(Part "))).toBe(true);
}, 15000);

it("keeps only the names of files and the place over a reload, and goes on there with the same file", async () => {
  const { asked, open, files } = await assistantWith([{}, { status: "stopped" }]), list = () => new File([csv(160)], "list.csv");
  await choose(list());
  await screen.findByText(/^4 parts\./);
  press("Add reviewed 4 parts to question");
  write("Add these");
  press("Send");
  await screen.findByText(/^This was not read to its end\./);
  const stored = Object.entries({ ...sessionStorage }).map(([key, value]) => key + "=" + value).join("\n");
  expect(stored).toContain('"at":1');
  expect(stored).not.toMatch(/Package number|Name,Price/);
  cleanup(); open();
  await choose(new File(["Something else,5"], "other.csv"));
  expect(screen.getByText(/^Part 2 of 4 is next:/)).toHaveTextContent("list.csv. Files are never kept, so choose the same file again to go on there.");
  expect(await screen.findByLabelText("Text to add")).toHaveValue("Something else,5");
  press("Discard file");
  await choose(list());
  expect(await screen.findByText(/^4 parts\./)).toHaveTextContent("1 of them was read before.");
  expect(screen.queryByLabelText("Text of part 1")).toBeNull();
  press("Add reviewed 3 parts to question");
  press("Go on with part 2 of 4");
  await screen.findByText("All 4 parts are read.");
  expect(asked).toHaveLength(5);
  expect(files()[2]).toBe(files()[1]);
  expect(Object.keys({ ...sessionStorage }).filter(key => key.endsWith(":files"))).toEqual([]);
}, 15000);

it("keeps reviewed files while the owner asks something else, changes the mode or has reached a limit, and says so", async () => {
  const { asked, files, status, texts } = await assistantWith([]), group = () => screen.queryByRole("group", { name: "Reviewed files" });
  await choose(new File([csv(100)], "list.csv"));
  await screen.findByText(/^2 parts\./);
  // Questions to begin with would take the owner away from what is chosen.
  const hints = () => screen.queryByRole("group", { name: "Questions to begin with" });
  expect(hints()).toBeNull();
  press("Add reviewed 2 parts to question");
  expect(hints()).toBeNull();
  const mode = screen.getByLabelText("Mode");
  fireEvent.change(mode, { target: { value: "explain" } });
  expect(group()).toBeNull();
  expect(screen.getByText(/^Your reviewed files are still here\./)).toBeVisible();
  // A question in between goes without them.
  write("What is a package?");
  press("Send");
  fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "act" } });
  expect([texts(), files()]).toEqual([["What is a package?"], [undefined]]);
  expect(group()).toHaveTextContent("Part 1 of 2");
  status("limit_reached");
  status("ready");
  expect(group()).toHaveTextContent("Part 1 of 2");
  write("Add these");
  press("Send");
  await screen.findByText("All 2 parts are read.");
  expect(asked).toHaveLength(3);
}, 15000);

it("keeps a file that is still looked at while the mode is another one, a question goes without it, or a limit is reached", async () => {
  const { files, status } = await assistantWith([]);
  await choose(new File(["Wash $9"], "a.txt"));
  fireEvent.change(await screen.findByLabelText("Text to add"), { target: { value: "Wash $10" } });
  fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "explain" } });
  expect(screen.queryByLabelText("Text to add")).toBeNull();
  expect(screen.getByText(/^Your files are still here\./)).toBeVisible();
  write("What is a package?");
  press("Send");
  fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "act" } });
  expect(screen.getByLabelText("Text to add")).toBeVisible();
  status("limit_reached");
  status("ready");
  expect(screen.getByLabelText("Text to add")).toHaveValue("Wash $10");
  press("Add reviewed text to question");
  write("Add this");
  press("Send");
  await waitFor(() => expect(files()).toEqual([undefined, "Wash $10"]));
  // What has gone into the question is not offered once more.
  await waitFor(() => expect(screen.getByLabelText(/^Service list/)).toBeInTheDocument());
  expect(screen.queryByLabelText("Text to add")).toBeNull();
}, 15000);

it("saves a picture with Enter in its description, and does not send the unfinished question", async () => {
  vi.spyOn(await import("./JourneyAppearanceEditor"), "preparePhoto").mockImplementation(async () => ({ src: "data:image/webp;base64,UklGRg==", alt: "" }));
  const { asked, pictures } = await assistantWith([]);
  fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "act" } });
  write("Add the tour Sunset for $40 and");
  fireEvent.click(screen.getByText("Add a picture for a service"));
  fireEvent.change(screen.getByLabelText(/^Picture for the Media library/), { target: { files: [new File(["a"], "sunset.jpg", { type: "image/jpeg" })] } });
  const field = await screen.findByLabelText("What it shows");
  // Nothing is written yet, and a letter that is still being put together is none either.
  expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(false);
  fireEvent.change(field, { target: { value: "Sunset at the pier" } });
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  expect(pictures.add).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(false);
  expect(await screen.findByText(/^Saved in your Media library\./)).toBeVisible();
  expect(pictures.add).toHaveBeenCalledWith("data:image/webp;base64,UklGRg==", "Sunset at the pier");
  expect(asked).toEqual([]);
  expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Add the tour Sunset for $40 and");
}, 15000);

it("keeps a picture that is not saved yet while a question is answered, and never writes over what was typed meanwhile", async () => {
  vi.spyOn(await import("./JourneyAppearanceEditor"), "preparePhoto").mockImplementation(async () => ({ src: "data:image/webp;base64,UklGRg==", alt: "" }));
  const { asked, pictures } = await assistantWith([]);
  fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "act" } });
  fireEvent.click(screen.getByText("Add a picture for a service"));
  fireEvent.change(screen.getByLabelText(/^Picture for the Media library/), { target: { files: [new File(["a"], "sunset.jpg", { type: "image/jpeg" })] } });
  fireEvent.change(await screen.findByLabelText("What it shows"), { target: { value: "Sunset at the pier" } });
  write("Which tours do I have?");
  press("Send");
  expect(await screen.findByLabelText("What it shows")).toBeVisible();
  expect(asked).toHaveLength(1);
  let stored = () => {};
  pictures.add.mockImplementationOnce(() => new Promise(done => { stored = () => done(undefined); }));
  press("Save to Media library");
  write("Use it for");
  stored();
  expect(await screen.findByText(/^Saved in your Media library\./)).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Use it for");
}, 15000);

describe("after a reload", () => {
  const short = () => [new File(["Wash $9\nWax $19"], "a.txt"), new File(["Polish $29"], "b.txt")], all = () => [...short(), new File([csv(160)], "c.csv")];
  const parts = async (count: number) => { await waitFor(() => expect(screen.getByText(new RegExp("^" + count + " parts\\."))).toBeVisible()); };
  /** Chosen one after the other, and stopped at the third part. */
  async function begun() {
    const work = await assistantWith([{}, {}, { status: "stopped" }]);
    await choose(all()[0]!);
    await screen.findByLabelText("Text to add");
    await choose(all()[1]!);
    await parts(2);
    await choose(all()[2]!);
    await parts(6);
    press(/^Add reviewed/);
    write("Add these");
    press("Send");
    await screen.findByText(/^This was not read to its end\./);
    cleanup(); work.open();
    return work;
  }
  it("says at once that parts are left, and reads every row that was not read, whether the files are chosen one by one or together", async () => {
    const { files, texts } = await begun();
    expect(await screen.findByText(/^Part 3 of 6 is next:/)).toBeVisible();
    expect(screen.getByLabelText("Mode")).toHaveValue("act");
    await choose(...all());
    await parts(5);
    expect(screen.getByText(/^5 parts\./)).toHaveTextContent("1 of them was read before.");
    press("Add reviewed 4 parts to question");
    press("Go on with part 2 of 5");
    await screen.findByText("All 5 parts are read.");
    const later = files().slice(3).join("\n").split("\n");
    expect(csv(160).split("\n").filter(row => !later.includes(row))).toEqual([]);
    expect(later).not.toContain("Polish $29");
    expect(texts().slice(3)).toEqual([2, 3, 4, 5].map(part => expect.stringMatching(new RegExp("^Add these\\n\\n\\(Part " + part + " of 5 "))));
  }, 15000);
  it("reads a part again that was left out or looks different now, and never passes over one that was not read", async () => {
    const { files } = await begun();
    await screen.findByText(/^Part 3 of 6 is next:/);
    // The first two together, and the first with other words in it.
    await choose(new File(["Wash $10\nWax $19"], "a.txt"));
    await screen.findByLabelText("Text to add");
    await choose(all()[2]!);
    await parts(5);
    expect(screen.getByText(/^5 parts\./)).not.toHaveTextContent("before");
    press("Add reviewed 5 parts to question");
    write("Add these again");
    press("Send");
    await screen.findByText("All 5 parts are read.");
    expect(files()[3]).toBe("Wash $10\nWax $19");
  }, 15000);
  it("says why nothing is left of files that were read before, and reads them again when the owner wants that", async () => {
    await begun();
    await screen.findByText(/^Part 3 of 6 is next:/);
    await choose(short()[1]!);
    expect(await screen.findByText("This was read before. Choose the other files as well, or read it again.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Add reviewed/ })).toBeNull();
    press("Read it again");
    expect(screen.getByRole("button", { name: "Add reviewed text to question" })).toBeEnabled();
    expect(screen.queryByText(/is next:/)).toBeNull();
  }, 15000);
});

it("opens one file after the other, and says what is wrong with a part that cannot be added", async () => {
  await assistantWith([]);
  let read = () => {};
  vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementationOnce(function (this: FileReader, blob: Blob) { read = () => this.readAsArrayBuffer(blob); });
  await choose(new File(["Wash $9"], "a.txt"));
  // Another one that is chosen meanwhile would take its place. Nothing loses the keyboard focus for that.
  const inputs = () => [screen.getByLabelText(/^Service list/), screen.getByLabelText(/^Service image/)];
  for (const input of inputs()) { expect(input).toHaveAttribute("aria-disabled", "true"); expect(fireEvent.click(input)).toBe(false); }
  fireEvent.change(inputs()[0]!, { target: { files: [new File(["Wax $5"], "b.txt")] } });
  read();
  const field = await screen.findByLabelText("Text to add");
  expect(field).toHaveValue("Wash $9");
  for (const input of inputs()) expect(input).not.toHaveAttribute("aria-disabled");
  const problem = async (value: string, words: string) => {
    fireEvent.change(field, { target: { value } });
    expect(screen.getByRole("button", { name: "Add reviewed text to question" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(words);
  };
  await problem(" ", "There is nothing to add. Write something, or discard the file.");
  await problem("Wash \u0007", "This text has characters that cannot be added.");
  fireEvent.change(field, { target: { value: "Wash $9" } });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("takes several files and pictures, names the one that cannot be read, and leaves parts out", async () => {
  const photos = await import("./JourneyAppearanceEditor"), src = "data:image/webp;base64,UklGRg==";
  vi.spyOn(photos, "preparePhoto").mockImplementation(async file => { if (file.name === "broken.png") throw new Error("x"); return { src, alt: "" }; });
  const { files } = await assistantWith([]);
  await choose(new File(["Wash $9"], "prices.txt"), new File(["Open 8 to 6"], "hours.md"));
  expect(await screen.findByLabelText("Text to add")).toHaveValue("File 1\nWash $9\n\nFile 2\nOpen 8 to 6");
  const pictures = screen.getByLabelText(/^Service image/);
  fireEvent.change(pictures, { target: { files: [new File(["a"], "menu.jpg", { type: "image/jpeg" }), new File(["b"], "broken.png", { type: "image/png" })] } });
  expect(await screen.findByRole("alert")).toHaveTextContent("broken.png: Choose a readable JPG, PNG or WebP image");
  expect(screen.getByLabelText("Text to add")).toBeVisible();
  fireEvent.change(pictures, { target: { files: [new File(["a"], "menu.jpg", { type: "image/jpeg" }), new File(["c"], "back.jpg", { type: "image/jpeg" })] } });
  expect(await screen.findByText(/^3 parts\./)).toBeVisible();
  const back = screen.getByText("back.jpg").closest("details")!;
  fireEvent.click(within(back).getByRole("button", { name: "Leave this part out", hidden: true }));
  fireEvent.change(screen.getByLabelText("Text of part 1"), { target: { value: "Wash $10" } });
  press("Add reviewed 2 parts to question");
  write("Add this");
  press("Send");
  await screen.findByText("All 2 parts are read.");
  expect(files()).toEqual(["Wash $10", "image"]);
  // Too many at once are refused before any of them is read.
  await choose(...Array.from({ length: LIMIT.files + 1 }, (_, n) => new File(["Wash"], n + ".txt")));
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose up to 10 files at once.");
}, 15000);

it("asks for one more press after many parts, and knows every other end of an answer", () => {
  const parts = Array.from({ length: 14 }, (_, n) => ({ label: String(n), of: ["f" + n], source: { kind: "text" as const, text: "x" } }));
  const at = (n: number, over: Partial<Material> = {}): Material => ({ parts, at: n, words: "Add", files: [{ name: "a.csv", print: "p" }], turnId: id(1), ...over });
  const turn = (over: Partial<AssistantTurn>) => ({ id: id(1), status: "completed", problem: null, question: false, ...over }) as AssistantTurn;
  expect(afterTurn(at(0), turn({}))).toMatchObject({ at: 1, go: true, finished: false });
  expect(afterTurn(at(LIMIT.fileParts - 1), turn({}))).toMatchObject({ at: LIMIT.fileParts, go: false, why: undefined });
  expect(afterTurn(at(13), turn({}))).toMatchObject({ finished: true, go: false });
  expect(afterTurn(at(3), turn({ question: true }))).toMatchObject({ at: 3, go: false, why: "question", turnId: undefined });
  for (const over of [{ status: "stopped" }, { status: "failed" }, { status: "interrupted" }, { problem: { code: "CUT_SHORT", message: "x", retryable: true } }] as Partial<AssistantTurn>[])
    expect(afterTurn(at(3), turn(over))).toMatchObject({ at: 3, go: false, why: "stopped" });
  expect(afterTurn(at(3), turn({ id: id(2) }))).toEqual(at(3));
  expect([partNote({ parts: parts.slice(0, 1), at: 0 }), partNote(at(13))]).toEqual(["", "\n\n(Part 14 of 14 of my files. This is the last one.)"]);
  const place = { at: 2, total: 4, words: "Add", files: [{ name: "a.csv", print: "p" }], pieces: [["f0"], ["f1"], ["f2"]], turnId: id(1) };
  expect(placeOf(at(2))).toEqual({ ...place, total: 14 });
  expect(placeAfterReload(place, [])).toEqual(place);
  expect(placeAfterReload(place, [turn({})])).toMatchObject({ at: 3 });
  expect(placeAfterReload({ ...place, at: 3 }, [turn({})])).toBeUndefined();
  expect(placeAfterReload(place, [turn({ question: true })])).toMatchObject({ at: 2 });
  expect(readPlace(JSON.parse(JSON.stringify(place)))).toEqual(place);
  for (const broken of [null, 5, "x", {}, { ...place, at: 4 }, { ...place, at: -1 }, { ...place, files: [] }, { ...place, files: [{ name: 1 }] }, { ...place, words: undefined }, { ...place, turnId: 5 }, { ...place, pieces: undefined }, { ...place, pieces: [["f0"]] }, { ...place, pieces: [["f0"], ["f1"], [2]] }]) expect(readPlace(broken)).toBeUndefined();
});
