import { describe, expect, it } from "vitest";
import type { AssistantProposal } from "@lumin/contracts";
import { catalogParts } from "./catalog-files";
import { linesWithoutCard } from "./left-out-lines";

type Entry = { name: string; price: string; minutes?: number; description?: string; extras?: Record<string, string>; vehicles?: string[] };
const length = (minutes: number) => [[1440, "day"], [60, "hour"], [1, "minute"]].reduce<{ left: number; said: string[] }>(({ left, said }, [size, name]) => {
  const amount = Math.floor(left / (size as number));
  return { left: left - amount * (size as number), said: amount ? [...said, amount + " " + name + (amount === 1 ? "" : "s")] : said };
}, { left: minutes, said: [] }).said.join(" ");
/** A new service as its card shows it. */
const card = ({ name, price, minutes, description, extras = {}, vehicles = [] }: Entry, status: AssistantProposal["status"] = "waiting", currency = "USD") => ({ status, steps: [{
  kind: "inventory.service", target: { type: "service", id: null, name }, changes: Object.entries({ Name: name, Type: "Appointment", ...(description ? { Description: description } : {}), Price: currency + " " + Number(price).toFixed(2), "Tax added on top": "none",
    ...(minutes ? { Duration: length(minutes) } : {}), "Uses one of": "Crews", ...Object.fromEntries(Object.entries(extras).map(([extra, cost]) => ["Extra: " + extra, currency + " " + Number(cost).toFixed(2)])),
    ...Object.fromEntries(vehicles.map(vehicle => ["Vehicle type: " + vehicle, "100% of the price"])), Status: "switched on" }).map(([field, after]) => ({ field, before: null, after })) }] }) as unknown as AssistantProposal;
const missing = (text: string, cards: readonly AssistantProposal[], csv = false) => linesWithoutCard(catalogParts([{ name: csv ? "a.csv" : "a.txt", print: "p", text }]), cards);

/** Each row with the service a careful reader makes of it. */
type List = { text: string; csv?: boolean; rows: [row: string, entry: Entry][]; notes?: string[] };
const list = (rows: [string, Entry][], { head = "", csv = false, notes = [] as string[] } = {}): List => ({ text: [head, ...rows.map(([row]) => row), ...notes].filter(Boolean).join("\n"), csv, rows, notes });
const LISTS: Record<string, List> = {
  "names that end with a number": list([["Package 1,50,60", { name: "Package 1", price: "50", minutes: 60 }], ["Package 2,80,90", { name: "Package 2", price: "80", minutes: 90 }], ["Package 3,120,120", { name: "Package 3", price: "120", minutes: 120 }]], { head: "Name,Price,Minutes", csv: true }),
  "names that end with a letter": list([["- Plan A: $90, 2 hours", { name: "Plan A", price: "90", minutes: 120 }], ["- Plan B: $140, 3 hours", { name: "Plan B", price: "140", minutes: 180 }], ["- Plan C: $190, 4 hours", { name: "Plan C", price: "190", minutes: 240 }]], { head: "## Cleaning plans" }),
  "names of the same words": list([["Interior detail | $90 | 2 hours", { name: "Interior detail", price: "90", minutes: 120 }], ["Exterior wash | $40 | 1 hour", { name: "Exterior wash", price: "40", minutes: 60 }], ["Interior wash | $55 | 1 hour", { name: "Interior wash", price: "55", minutes: 60 }],
    ["Exterior detail | $120 | 3 hours", { name: "Exterior detail", price: "120", minutes: 180 }]], { head: "Service | Price | Time" }),
  "sizes": list([1, 2, 3].flatMap(n => [["Standard clean " + n + " bedroom" + (n > 1 ? "s" : "") + "," + (60 + 30 * n) + "," + (60 + 30 * n), { name: "Standard clean " + n + " bedroom" + (n > 1 ? "s" : ""), price: String(60 + 30 * n), minutes: 60 + 30 * n }],
    ["Deep clean " + n + " bedroom" + (n > 1 ? "s" : "") + "," + (110 + 50 * n) + "," + (120 + 60 * n), { name: "Deep clean, " + n + " bedrooms", price: String(110 + 50 * n), minutes: 120 + 60 * n }]] as [string, Entry][]), { head: "Name,Price,Minutes", csv: true }),
  "loads": list([["1/4 truckload - $180", { name: "1/4 truckload", price: "180", minutes: 60 }], ["1/2 truckload - $300", { name: "Half truckload (1/2)", price: "300", minutes: 120 }], ["Full truckload - $550", { name: "Full truckload", price: "550", minutes: 180 }]]),
  "German": list([["Innenreinigung klein | 79 € | 2 Std", { name: "Innenreinigung klein", price: "79", minutes: 120 }], ["Innenreinigung groß | 99 € | 3 Std", { name: "Innenreinigung groß", price: "99", minutes: 180 }], ["Außenwäsche klein | 19 € | 30 Min", { name: "Außenwäsche klein", price: "19", minutes: 30 }],
    ["Außenwäsche groß | 29 € | 45 Min", { name: "Außenwäsche groß", price: "29", minutes: 45 }]], { head: "Leistung | Preis | Dauer" }),
  "Chinese": list([["洗车 | 50", { name: "洗车", price: "50" }], ["打蜡 | 120", { name: "打蜡", price: "120" }], ["抛光 | 300", { name: "抛光", price: "300" }]], { head: "项目 | 价格" }),
  "Hindi": list([["रसोई सफाई | 500", { name: "रसोई सफाई", price: "500" }], ["बाथरूम सफाई | 300", { name: "बाथरूम सफाई", price: "300" }], ["खिड़की सफाई | 200", { name: "खिड़की सफाई", price: "200" }]]),
  "names of their own": list([["Standard clean - $90 (2 hours)", { name: "Standard clean", price: "90", minutes: 120 }], ["Deep clean - $180 (4 hours)", { name: "Deep clean", price: "180", minutes: 240 }], ["Move-out clean - $240 (5 hours)", { name: "Move-out clean", price: "240", minutes: 300 }],
    ["Windows - $60 (1 hour)", { name: "Window cleaning", price: "60", minutes: 60 }], ["Ironing - $35 (1 hour)", { name: "Ironing", price: "35", minutes: 60 }]], { head: "# Our prices" }),
  "a shorter and a longer name": list([["Wash,20", { name: "Wash", price: "20" }], ["Wash and wax,45", { name: "Wash and wax", price: "45" }], ["Wash and wax with interior,90", { name: "Wash and wax with interior", price: "90" }]], { head: "Name,Price", csv: true }),
  "lengths below a heading": { text: "## Standard clean\n2 hours: $90\n3 hours: $130\n\n## Deep clean\n4 hours: $180\n6 hours: $260", rows: [["2 hours: $90", { name: "Standard clean, 2 hours", price: "90", minutes: 120 }], ["3 hours: $130", { name: "Standard clean (3 h)", price: "130", minutes: 180 }],
    ["4 hours: $180", { name: "Deep clean, 4 hours", price: "180", minutes: 240 }], ["6 hours: $260", { name: "Deep clean long", price: "260", minutes: 360 }]] },
  "sizes below a heading": { text: "Deep clean\nSmall: $180\nLarge: $260\n\nWindow cleaning\nSmall: $60\nLarge: $95", rows: [["Small: $180", { name: "Deep clean small", price: "180" }], ["Large: $260", { name: "Large deep clean", price: "260" }],
    ["Small: $60", { name: "Window cleaning small", price: "60" }], ["Large: $95", { name: "Window cleaning large", price: "95" }]] },
  "a line of text below each": { text: "Express wash $39\n30 minutes, hand wash and tyre shine\nFull detail $189\n4 hours, inside and outside\nCeramic coating $900\n2 days, with 5 years of guarantee", rows: [["Express wash $39", { name: "Express wash", price: "39", minutes: 30 }],
    ["Full detail $189", { name: "Full detail", price: "189", minutes: 240 }], ["Ceramic coating $900", { name: "Ceramic coating", price: "900", minutes: 2880, description: "With 5 years of guarantee" }]] },
};

describe("a row that was left out", () => {
  it("is named, whatever the other names look like, and nothing is when every row has its card", () => {
    for (const [name, { text, csv, rows }] of Object.entries(LISTS)) {
      expect(missing(text, rows.map(([, entry]) => card(entry)), csv), name).toEqual([]);
      for (const [row, entry] of rows) {
        const found = missing(text, rows.flatMap(([, other]) => other === entry ? [] : [card(other)]), csv);
        expect(found, name + ", without " + row).toContain(row);
        // At most what stands below it comes along.
        expect(found.length, name + ", without " + row + ": " + found.join(" / ")).toBeLessThanOrEqual(2);
      }
    }
  });
  it("is named in every row of a long list with all kinds of sizes", () => {
    const rows = ["Studio", "1 bedroom", "2 bedrooms", "3 bedrooms"].flatMap((size, n) => ["Standard clean", "Deep clean", "Move-out clean"].map((kind, m) => ({ row: kind + " " + size + " | $" + (90 + 35 * n + 60 * m) + " | " + (2 + n + m) + " h", entry: { name: kind + " " + size, price: String(90 + 35 * n + 60 * m), minutes: 60 * (2 + n + m) } })));
    const text = rows.map(({ row }) => row).join("\n");
    expect(missing(text, rows.map(({ entry }) => card(entry)))).toEqual([]);
    for (const { row, entry } of rows) expect(missing(text, rows.filter(other => other.entry !== entry).map(other => card(other.entry))), row).toEqual([row]);
  });
  it("can be an extra, an answer or a type of car that stands on the card of a service", () => {
    const text = "Full detail $249 (3 hrs)\nPet hair removal +$40\nEngine bay +$35\nSUV +20%";
    expect(missing(text, [card({ name: "Full detail", price: "249", minutes: 180, extras: { "Pet hair removal": "40", "Engine bay": "35" }, vehicles: ["Sedan", "SUV"] })])).toEqual([]);
    expect(missing(text, [card({ name: "Full detail", price: "249", minutes: 180, extras: { "Pet hair removal": "40" }, vehicles: ["Sedan", "SUV"] })])).toEqual(["Engine bay +$35"]);
  });
  it("is not one that only says more about a service on a card", () => {
    expect(missing("Deep clean | $220\nA deep clean takes 4 hours\nThe deep clean costs $20 more on Sundays", [card({ name: "Deep clean", price: "220", minutes: 240 })])).toEqual(["The deep clean costs $20 more on Sundays"]);
    // A price list with one row for several sizes, each of which got a card.
    expect(missing("Service,Studio,1BR,2BR\nDeep clean,120,150,180", ["studio", "1BR", "2BR"].map((size, n) => card({ name: "Deep clean " + size, price: String(120 + 30 * n) })), true)).toEqual(["Service,Studio,1BR,2BR"]);
    // A name can be shorter or longer on the card.
    for (const [row, name] of [["Full interior & exterior detail with wax | $189", "Full interior exterior"], ["Wash $9", "Express wash"], ["Cleaning of kitchens $80", "Kitchen cleaning"]] as const) expect(missing(row, [card({ name, price: "9" })]), row).toEqual([]);
  });
  it("is found quickly in the longest list that can be read", () => {
    const rows = Array.from({ length: 1500 }, (_, n) => "Tour number " + n + " | $" + (n + 20) + " | 2 h"), started = performance.now();
    expect(missing(rows.join("\n"), rows.slice(0, 300).map((_, n) => card({ name: "Tour number " + n, price: String(n + 20), minutes: 120 })))).toHaveLength(1200);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("what is on no card", () => {
  const named = (name: string, changes: object[] = []) => ({ status: "waiting", steps: [{ target: { id: null, name }, changes }] }) as unknown as AssistantProposal;
  const without = (list: string, ...names: string[]) => linesWithoutCard(catalogParts([{ name: "a.csv", print: "p", text: list }]), names.map(name => named(name)));
  it("is also a row with a longer name, when only the shorter one is on a card", () => {
    expect(without("Name,Price\nWash,20\nWash and wax,45\nDeep clean,120", "Wash", "Deep clean")).toEqual(["Wash and wax,45"]);
    for (const list of ["Wash | quick exterior wash with foam | $20\nWash and wax | $45", "Wash $20, quick exterior wash with foam\nWash and wax $45", "- Wash: a quick exterior wash with foam for $20\n- Wash and wax: $45", "Wash (small cars) $20\nWash and wax $45"])
      expect(without(list, "Wash"), list).toEqual([list.split("\n")[1]]);
  });
  it("is nothing when every row has its card, also with more words around the name or in two tables", () => {
    expect(without("Full interior & exterior detail with wax | $189\nWash and wax,45\nWash,20", "Full interior exterior", "Wash and wax", "Wash")).toEqual([]);
    expect(without("## Cars\nExpress | $20\n## Vans\nExpress | $30", "Express")).toEqual([]);
    expect(without("Compact car rental, 45 per day", "Compact car")).toEqual([]);
  });
});

describe("rows that no card names", () => {
  const waiting = (steps: [name: string, after?: string][], status: AssistantProposal["status"] = "waiting") => ({ status, steps: steps.map(([name, after]) => ({
    kind: "inventory.service" as const, target: { type: "service" as const, id: null, name }, changes: after ? [{ field: "Extras", before: null, after }] : [] })) });
  const parts = catalogParts([{ name: "list.txt", print: "", text: "Our prices 2027\nExpress wash $39\nFULL DETAIL (large) $189\nPet hair removal $35\nEngine bay $60\nGröße L $5\nCall us" }]);
  it("are found by a script, whatever the AI says about its work", () => {
    expect(linesWithoutCard(parts, [waiting([["Express wash"], ["Full detail", "Pet hair removal ($35.00)"]])])).toEqual(["Our prices 2027", "Engine bay $60", "Größe L $5"]);
    expect(linesWithoutCard(parts, [waiting([["Express wash"]]), waiting([["Engine bay"]], "rejected"), waiting([["Größe L"]], "applied")])).toEqual(["Our prices 2027", "FULL DETAIL (large) $189", "Pet hair removal $35", "Engine bay $60"]);
  });
  it("are none for a picture, which only the owner can compare", () => {
    expect(linesWithoutCard([{ label: "menu.jpg", of: ["p"], source: { kind: "image", src: "data:image/webp;base64,AAAA" } }], [])).toEqual([]);
  });
});
