import { afterEach, describe, expect, it, vi } from "vitest";
import { ASSISTANT_LIMITS as LIMIT, AssistantCatalogSource, type AssistantProposal } from "@lumin/contracts";
import { catalogParts, linesWithoutCard, readCatalogFile, splitCatalogText, type CatalogPart } from "./catalog-files";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const rows = (count: number, from = 1) => Array.from({ length: count }, (_, n) => `Service ${n + from},${n + 20},${(n + 1) * 5} min,A line that says what is in it`);
const text = (part: CatalogPart) => part.source.kind === "text" ? part.source.text : "";
const read = (words: string | Uint8Array, name: string) => readCatalogFile(new File([words as BlobPart], name));

describe("a long list", () => {
  it("is cut between its rows, with the names of the columns at the top of each part and no row twice", () => {
    const head = "Name,Price,Duration,Description", list = rows(200), parts = splitCatalogText([head, ...list].join("\n"), { csv: true });
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts) {
      expect(part.split("\n")[0]).toBe(head);
      expect(part.length).toBeLessThanOrEqual(LIMIT.filePartCharacters);
    }
    expect(parts.flatMap(part => part.split("\n").slice(1))).toEqual(list);
    // Without names of columns the first row is a service like all others.
    const bare = splitCatalogText(list.join("\n"), { csv: true });
    expect(bare.flatMap(part => part.split("\n"))).toEqual(list);
  });
  it("keeps the heading and the columns of a table in a document, and does not cut what belongs together", () => {
    const table = (name: string, count: number) => ["## " + name, "Package | Car | SUV", ...Array.from({ length: count }, (_, n) => `${name} ${n} | $${n + 20} | $${n + 40} with a longer description of it`)];
    const lines = [...table("Interior", 55), "", ...table("Exterior", 55)], parts = splitCatalogText(lines.join("\n")).map(part => part.split("\n"));
    expect(parts.length).toBeGreaterThan(1);
    const [, second] = parts;
    expect(second!.slice(0, 2).join()).toMatch(/^## (?:Interior|Exterior),Package \| Car \| SUV$/);
    const kept = parts.flat().filter(line => /\$/.test(line));
    expect(kept).toEqual(lines.filter(line => /\$/.test(line)));
    // The first table ends in the last quarter of a part, so the second one begins a new part.
    const early = splitCatalogText([...table("Interior", 42), "", ...table("Exterior", 60)].join("\n"));
    expect(early[0]!.split("\n").at(-1)).toMatch(/^Interior 41/);
    expect(early[1]!.split("\n").slice(0, 3)).toEqual(["## Exterior", "Package | Car | SUV", expect.stringContaining("Exterior 0")]);
  });
  it("cuts one endless line between two words, and an endless word anywhere", () => {
    const prose = Array.from({ length: 1500 }, (_, n) => "word" + n).join(" "), parts = splitCatalogText(prose);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(prose);
    expect(splitCatalogText("x".repeat(9000)).join("").replace(/\n/g, "")).toBe("x".repeat(9000));
    for (const part of [...parts, ...splitCatalogText("😀".repeat(4000))]) expect(AssistantCatalogSource.safeParse({ kind: "text", text: part }).success).toBe(true);
  });
  it("stays one part for as long as it fits into one question", () => {
    expect(splitCatalogText("x".repeat(LIMIT.message))).toHaveLength(1);
    expect(splitCatalogText("x".repeat(LIMIT.message + 1)).length).toBeGreaterThan(1);
    // A list that would leave no room for the question next to it is cut between two lines.
    const list = rows(200).join("\n").slice(0, LIMIT.message - 15).trim().split("\n"), parts = splitCatalogText(list.join("\n"), { csv: true });
    expect(parts.map(part => part.split("\n").length)).toEqual([expect.any(Number), expect.any(Number)]);
    expect(parts.join("\n").split("\n")).toEqual(list);
    expect(splitCatalogText(rows(200).join("\n").slice(0, LIMIT.message - 500), { csv: true })).toHaveLength(1);
  });
});

describe("what is on no card", () => {
  const card = (name: string, changes: object[] = []) => ({ status: "waiting", steps: [{ target: { id: null, name }, changes }] }) as unknown as AssistantProposal;
  const missing = (list: string, ...names: string[]) => linesWithoutCard(catalogParts([{ name: "a.csv", print: "p", text: list }]), names.map(name => card(name)));
  it("is also a row with a longer name, when only the shorter one is on a card", () => {
    expect(missing("Name,Price\nWash,20\nWash and wax,45\nDeep clean,120", "Wash", "Deep clean")).toEqual(["Wash and wax,45"]);
    for (const list of ["Wash | quick exterior wash with foam | $20\nWash and wax | $45", "Wash $20, quick exterior wash with foam\nWash and wax $45", "- Wash: a quick exterior wash with foam for $20\n- Wash and wax: $45", "Wash (small cars) $20\nWash and wax $45"])
      expect(missing(list, "Wash"), list).toEqual([list.split("\n")[1]]);
  });
  it("is nothing when every row has its card, also with more words around the name or in two tables", () => {
    expect(missing("Full interior & exterior detail with wax | $189\nWash and wax,45\nWash,20", "Full interior exterior", "Wash and wax", "Wash")).toEqual([]);
    expect(missing("## Cars\nExpress | $20\n## Vans\nExpress | $30", "Express")).toEqual([]);
    expect(missing("Compact car rental, 45 per day", "Compact car")).toEqual([]);
  });
});

describe("several files", () => {
  const file = (name: string, text: string) => ({ name, print: "print of " + name, text });
  it("are read together when they are short, one after the other when they are long, and never by their names", () => {
    const [together, ...rest] = catalogParts([file("Prices for Mr Smith.txt", "Wash $9"), file("hours.md", "Open 8 to 6"), file("list.csv", rows(150).join("\n")), file("late.txt", "Closed in May")]);
    expect(together).toEqual<CatalogPart>({ label: "Prices for Mr Smith.txt, hours.md", of: ["print of Prices for Mr Smith.txt", "print of hours.md"], source: { kind: "text", text: "File 1\nWash $9\n\nFile 2\nOpen 8 to 6" } });
    expect(rest.map(({ label }) => label)).toEqual(["list.csv, 1 of 3", "list.csv, 2 of 3", "list.csv, 3 of 3, late.txt"]);
    expect(rest.map(({ of }) => of)).toEqual([["print of list.csv, 1 of 3"], ["print of list.csv, 2 of 3"], ["print of list.csv, 3 of 3", "print of late.txt"]]);
    expect(rest.map(text).join()).toContain("File 2\nClosed in May");
    expect(JSON.stringify([together!, ...rest].map(text))).not.toMatch(/Smith|\.csv|\.txt/);
  });
  it("leave a single one exactly as it is", () => {
    expect(catalogParts([file("a.csv", "Full detail,120\nWash,45")])).toEqual([{ label: "a.csv", of: ["print of a.csv"], source: { kind: "text", text: "Full detail,120\nWash,45" } }]);
  });
});

describe("reading a file", () => {
  it("shows everything that a reader cannot see, and tells two files apart", async () => {
    const [one, same, other] = await Promise.all([read("Wash \u202e9$\u202c  \r\n\r\n\r\n\r\nWax\u200b 5", "a.txt"), read("Wash \u202e9$\u202c  \r\n\r\n\r\n\r\nWax\u200b 5", "b.md"), read("Wash 10", "a.txt")]);
    expect(one).toMatchObject({ name: "a.txt", text: "Wash 9$\n\nWax 5" });
    expect(one.print).toBe(same.print);
    expect(one.print).not.toBe(other.print);
  });
  it("refuses what is no text, too large or empty", async () => {
    for (const [words, name] of [["Wash", "list.exe"], ["Wash", "list"], ["", "list.txt"], [" \n ", "list.txt"], ["a\0b", "list.csv"], [new Uint8Array([0xff, 0xfe, 87, 0]), "list.csv"], [new Uint8Array([0x57, 0xfc]), "list.csv"]] as const)
      await expect(read(words, name), name).rejects.toThrow(/UTF-8/);
    await expect(read("x".repeat(1024 * 1024 + 1), "list.txt")).rejects.toThrow("up to 1 MB");
    await expect(read(new Uint8Array(8 * 1024 * 1024 + 1), "list.pdf")).rejects.toThrow("up to 8 MB");
  });
  it("takes a document apart in a worker of its own, which is always ended", async () => {
    const workers: FakeWorker[] = [];
    class FakeWorker {
      onmessage?: (event: { data: object }) => void; onerror?: () => void;
      sent: unknown; terminate = vi.fn();
      constructor(readonly url: URL, readonly options: object) { workers.push(this); }
      postMessage(sent: unknown) { this.sent = sent; }
    }
    vi.stubGlobal("Worker", FakeWorker);
    const start = async () => {
      const result = read("%PDF-", "list.pdf").then(({ text, note }) => [text, note], (error: Error) => error.message), before = workers.length;
      await vi.waitFor(() => expect(workers).toHaveLength(before + 1));
      return { result, worker: workers.at(-1)! };
    };
    const good = await start();
    expect(String(good.worker.url)).toContain("document-text.worker");
    expect(good.worker.sent).toMatchObject({ kind: "pdf" });
    // What the PDF library says about itself is no answer.
    good.worker.onmessage!({ data: { action: "ready", sourceName: "worker" } });
    good.worker.onmessage!({ data: { document: { text: "Wash $9 ", note: "Only the first 30 of 80 pages were read." } } });
    expect(await good.result).toEqual(["Wash $9", "Only the first 30 of 80 pages were read."]);
    const scanned = await start();
    scanned.worker.onmessage!({ data: { document: { problem: "This PDF only has pictures of its pages." } } });
    expect(await scanned.result).toBe("This PDF only has pictures of its pages.");
    for (const fail of [(worker: FakeWorker) => worker.onmessage!({ data: { document: { problem: null } } }), (worker: FakeWorker) => worker.onmessage!({ data: { document: { text: "a\u0000" } } }), (worker: FakeWorker) => worker.onerror!()]) {
      const broken = await start();
      fail(broken.worker);
      expect(await broken.result).toMatch(/UTF-8/);
    }
    // One that never answers is ended after a while.
    const wait = vi.spyOn(globalThis, "setTimeout"), slow = await start(), [stop, after] = wait.mock.calls.find(([, time]) => time === 20000)!;
    expect(after).toBe(20000);
    (stop as () => void)();
    expect(await slow.result).toMatch(/takes too long/);
    expect(workers.map(worker => worker.terminate.mock.calls.length)).toEqual(workers.map(() => 1));
  });
});

describe("rows that no card names", () => {
  const card = (steps: [name: string, after?: string][], status: AssistantProposal["status"] = "waiting") => ({ status, steps: steps.map(([name, after]) => ({
    kind: "inventory.service" as const, target: { type: "service" as const, id: null, name }, changes: after ? [{ field: "Extras", before: null, after }] : [] })) });
  const parts = catalogParts([{ name: "list.txt", print: "", text: "Our prices 2027\nExpress wash $39\nFULL DETAIL (large) $189\nPet hair removal $35\nEngine bay $60\nGröße L $5\nCall us" }]);
  it("are found by a script, whatever the AI says about its work", () => {
    expect(linesWithoutCard(parts, [card([["Express wash"], ["Full detail", "Pet hair removal ($35.00)"]])])).toEqual(["Our prices 2027", "Engine bay $60", "Größe L $5"]);
    expect(linesWithoutCard(parts, [card([["Express wash"]]), card([["Engine bay"]], "rejected"), card([["Größe L"]], "applied")])).toEqual(["Our prices 2027", "FULL DETAIL (large) $189", "Pet hair removal $35", "Engine bay $60"]);
  });
  it("are none for a picture, which only the owner can compare", () => {
    expect(linesWithoutCard([{ label: "menu.jpg", of: ["p"], source: { kind: "image", src: "data:image/webp;base64,AAAA" } }], [])).toEqual([]);
  });
});
