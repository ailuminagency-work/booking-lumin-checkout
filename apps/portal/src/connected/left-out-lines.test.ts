import { describe, expect, it } from "vitest";
import type { AssistantProposal } from "@lumin/contracts";
import { catalogParts } from "./catalog-files";
import { linesWithoutCard } from "./left-out-lines";

type Entry = { name: string; price: string; minutes?: number; guests?: number; description?: string; extras?: Record<string, string>; vehicles?: string[] };
const length = (minutes: number) => [[1440, "day"], [60, "hour"], [1, "minute"]].reduce<{ left: number; said: string[] }>(({ left, said }, [size, name]) => {
  const amount = Math.floor(left / (size as number));
  return { left: left - amount * (size as number), said: amount ? [...said, amount + " " + name + (amount === 1 ? "" : "s")] : said };
}, { left: minutes, said: [] }).said.join(" ");
/** A new service as its card shows it. */
const card = ({ name, price, minutes, guests, description, extras = {}, vehicles = [] }: Entry, status: AssistantProposal["status"] = "waiting", currency = "USD") => ({ status, steps: [{
  kind: "inventory.service", target: { type: "service", id: null, name }, changes: Object.entries({ Name: name, Type: "Appointment", ...(description ? { Description: description } : {}), Price: currency + " " + Number(price).toFixed(2), "Tax added on top": "none",
    ...(minutes ? { Duration: length(minutes) } : {}), ...(guests ? { "Guests at most": String(guests) } : {}), "Uses one of": "Crews", ...Object.fromEntries(Object.entries(extras).map(([extra, cost]) => ["Extra: " + extra, currency + " " + Number(cost).toFixed(2)])),
    ...Object.fromEntries(vehicles.map(vehicle => ["Vehicle type: " + vehicle, "100% of the price"])), Status: "switched on" }).map(([field, after]) => ({ field, before: null, after })) }] }) as unknown as AssistantProposal;
const missing = (text: string, cards: readonly AssistantProposal[], csv = false) => linesWithoutCard(catalogParts([{ name: csv ? "a.csv" : "a.txt", print: "p", text }]), cards);

/** Each row with the service a careful reader makes of it. `each` lines of the text belong to one service, and `text` is there when the page puts the name in front of a line. */
type List = { text: string; csv?: boolean; currency?: string; each?: number; rows: [row: string, entry: Entry][]; notes?: string[] };
const list = (rows: [string, Entry][], { head = "", csv = false, notes = [] as string[], currency = "USD" } = {}): List => ({ text: [head, ...rows.map(([row]) => row), ...notes].filter(Boolean).join("\n"), csv, rows, notes, currency });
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
  "square feet": list([1000, 2000, 3000].map((size, n) => ["Standard clean up to " + size.toLocaleString("en-US") + " sq ft - $" + (120 + 50 * n) + " - " + (2 + n) + " hours", { name: "Standard clean up to " + size.toLocaleString("en-US") + " sq ft", price: String(120 + 50 * n), minutes: 120 + 60 * n }])),
  "square feet for the same price": list([500, 800].map(size => ["Window cleaning up to " + size + " sq ft: $95", { name: "Window cleaning, up to " + size + " sq ft", price: "95" }])),
  "lengths in the name": list([30, 60, 90].map((minutes, n) => ["Massage " + minutes + " min - $" + (50 + 40 * n), { name: "Massage " + minutes + " minutes", price: String(50 + 40 * n), minutes }])),
  "people in the name": list([10, 20, 30].map((kids, n) => ["Party cleanup up to " + kids + " kids: $" + (250 + 150 * n), { name: "Party cleanup up to " + kids + " kids", price: String(250 + 150 * n) }])),
  "German square metres": list([50, 80, 120].map((size, n) => ["Wohnungsreinigung bis " + size + " m² | " + (90 + 45 * n) + " € | " + (2 + n) + " Std", { name: "Wohnungsreinigung bis " + size + " m²", price: String(90 + 45 * n), minutes: 120 + 60 * n }]), { currency: "EUR" }),
  "Italian square metres": list([50, 80].map((size, n) => ["Pulizia appartamento fino a " + size + " mq € " + (60 + 25 * n) + ",00", { name: "Pulizia appartamento fino a " + size + " mq", price: String(60 + 25 * n) }]), { currency: "EUR" }),
  "metres": list([5, 7].map((size, n) => ["Schlauchboot " + size + " m: " + (180 + 110 * n) + " € pro Tag", { name: "Schlauchboot " + size + " m", price: String(180 + 110 * n) }]), { currency: "EUR" }),
  "German short forms": list([2, 4].map((rooms, n) => ["Haushaltsauflösung " + rooms + " Zi. Festpreis " + (n ? "2.490" : "1.290") + " €     " + (1 + n) + " Tag" + (n ? "e" : ""), { name: "Haushaltsauflösung " + rooms + " Zimmer", price: n ? "2490" : "1290", minutes: 1440 * (1 + n) }]), { currency: "EUR" }),
  "a price alone below each name": { text: "Wash and Vacuum\n$39\nWash and Wax\n$79\nClay Bar\n$129", rows: [["Wash and Vacuum - $39", { name: "Wash and Vacuum", price: "39" }], ["Wash and Wax - $79", { name: "Wash and Wax", price: "79" }], ["Clay Bar - $129", { name: "Clay Bar", price: "129" }]] },
  "a price and a length alone below each name": { text: "Wash and Vacuum\n$39\n45 min\nWash and Wax\n$79\n1.5 hrs", rows: [["Wash and Vacuum - $39", { name: "Wash and Vacuum", price: "39", minutes: 45 }], ["Wash and Wax - $79", { name: "Wash and Wax", price: "79", minutes: 90 }]] },
  "a price alone above each name": { text: "$39\nWash and Vacuum\n45 min\n\n$79\nWash and Wax\n1.5 hrs\n\n$129\nClay Bar\n2.5 hrs", rows: [["Wash and Vacuum - $39", { name: "Wash and Vacuum", price: "39", minutes: 45 }], ["Wash and Wax - $79", { name: "Wash and Wax", price: "79", minutes: 90 }],
    ["Clay Bar - $129", { name: "Clay Bar", price: "129", minutes: 150 }]] },
  "a menu": { text: "Basic Clean\nKitchen and all floors\n$110 per visit · 2 hours\n\nDeep Clean\nEverything in Basic and the oven\n$210 per visit · 4 hours", rows: [["Basic Clean - $110 per visit · 2 hours", { name: "Basic Clean", price: "110", minutes: 120 }],
    ["Deep Clean - $210 per visit · 4 hours", { name: "Deep Clean", price: "210", minutes: 240 }]] },
  "a menu with labels": { each: 3, text: "Island Hopping\nSnorkeling, lunch, drinks and hotel pickup.\nPrice: $89 per person\nDuration: 6 hours\nMaximum 20 people\n\nNight Snorkel\nTorch, mask, fins and hot chocolate.\nPrice: $59 per person\nDuration: 2 hours\nMaximum 8 people",
    rows: [["Island Hopping - Price: $89 per person", { name: "Island Hopping", price: "89", minutes: 360, guests: 20 }], ["Night Snorkel - Price: $59 per person", { name: "Night Snorkel", price: "59", minutes: 120, guests: 8 }]] },
  "a sentence with the length below a price": { text: "# Basic Clean – $110\nKitchen, bathroom, floors. About 2 hours.\n\n# Deep Clean – $210\nEverything in Basic, plus oven, fridge and windows. About 4 hours.", rows: [["# Basic Clean – $110", { name: "Basic Clean", price: "110", minutes: 120 }],
    ["# Deep Clean – $210", { name: "Deep Clean", price: "210", minutes: 240 }]] },
  "days and weeks": { text: "Kia Picanto\nDay 38\nWeek 228\n\nSuzuki Jimny\nDay 75\nWeek 450", rows: [["Kia Picanto - Day 38", { name: "Kia Picanto per day", price: "38" }], ["Kia Picanto - Week 228", { name: "Kia Picanto per week", price: "228" }],
    ["Suzuki Jimny - Day 75", { name: "Suzuki Jimny per day", price: "75" }], ["Suzuki Jimny - Week 450", { name: "Suzuki Jimny per week", price: "450" }]] },
  "lengths below a heading": { text: "## Standard clean\n2 hours: $90\n3 hours: $130\n\n## Deep clean\n4 hours: $180\n6 hours: $260", rows: [["2 hours: $90", { name: "Standard clean, 2 hours", price: "90", minutes: 120 }], ["3 hours: $130", { name: "Standard clean (3 h)", price: "130", minutes: 180 }],
    ["4 hours: $180", { name: "Deep clean, 4 hours", price: "180", minutes: 240 }], ["6 hours: $260", { name: "Deep clean long", price: "260", minutes: 360 }]] },
  "sizes below a heading": { text: "Deep clean\nSmall: $180\nLarge: $260\n\nWindow cleaning\nSmall: $60\nLarge: $95", rows: [["Small: $180", { name: "Deep clean small", price: "180" }], ["Large: $260", { name: "Large deep clean", price: "260" }],
    ["Small: $60", { name: "Window cleaning small", price: "60" }], ["Large: $95", { name: "Window cleaning large", price: "95" }]] },
  "names that begin with a number": { each: 1, text: "1 bedroom apartment\n$90\n2 bedroom apartment\n$120\n3 bedroom apartment\n$150", rows: [1, 2, 3].map(n => [n + " bedroom apartment - $" + (60 + 30 * n), { name: n + " bedroom apartment", price: String(60 + 30 * n) }]) },
  "names that begin with a number, and words below them": { each: 1, text: "Snorkel trips\n2-hour reef trip\nWith a guide\n$55\n3-hour wreck trip\nFor good swimmers\n$75", rows: [["2-hour reef trip - $55", { name: "2-hour reef trip", price: "55", minutes: 120 }], ["3-hour wreck trip - $75", { name: "3-hour wreck trip", price: "75", minutes: 180 }]] },
  "a numbered list": { each: 1, text: "1. Airport transfer\n$35, 30 min\n2. City tour\n$55, 3 hours\n3. Beach shuttle\n$15, 20 min", rows: [["1. Airport transfer - $35, 30 min", { name: "Airport transfer", price: "35", minutes: 30 }], ["2. City tour - $55, 3 hours", { name: "City tour", price: "55", minutes: 180 }],
    ["3. Beach shuttle - $15, 20 min", { name: "Beach shuttle", price: "15", minutes: 20 }]] },
  "boats with their length": { each: 1, text: "22 ft Bowrider\n$550 per day\n\n28 ft Cruiser\n$950 per day", rows: [["22 ft Bowrider - $550 per day", { name: "22 ft Bowrider", price: "550" }], ["28 ft Cruiser - $950 per day", { name: "28 ft Cruiser", price: "950" }]] },
  "a price above names with a number": { text: "$90\n1 bedroom apartment\n\n$120\n2 bedroom apartment", rows: [["1 bedroom apartment - $90", { name: "1 bedroom apartment", price: "90" }], ["2 bedroom apartment - $120", { name: "2 bedroom apartment", price: "120" }]] },
  "a price above each name, without empty lines": { text: "$39\nWash and Vacuum\n$79\nWash and Wax\n$129\nClay Bar", rows: [["Wash and Vacuum - $39", { name: "Wash and Vacuum", price: "39" }], ["Wash and Wax - $79", { name: "Wash and Wax", price: "79" }], ["Clay Bar - $129", { name: "Clay Bar", price: "129" }]] },
  "a printed menu, with the time on the left and the price on the right": { text: "Swedish massage\nLong strokes and warm oil\n60 min | $90\n\nDeep tissue massage\nFor sore muscles\n75 min | $120", rows: [["Swedish massage - 60 min | $90", { name: "Swedish massage", price: "90", minutes: 60 }],
    ["Deep tissue massage, For sore muscles - 75 min | $120", { name: "Deep tissue massage", price: "120", minutes: 75 }]] },
  "sentences that begin with a number": { text: "Swedish massage\n$90\n60 minutes of bliss\n\nHot stone massage\n$120\n75 minutes with warm stones", rows: [["Swedish massage - $90", { name: "Swedish massage", price: "90", minutes: 60 }],
    ["Hot stone massage - $120", { name: "Hot stone massage", price: "120", minutes: 75 }]] },
  "long names that take equally long": list([["Regular clean of a small flat: 90 for 2 hours", { name: "Regular clean of a small flat", price: "90", minutes: 120 }], ["Deep clean of a small flat: 160 for 2 hours", { name: "Deep clean of a small flat", price: "160", minutes: 120 }], ["Move-out clean with oven and fridge: 220 for 2 hours", { name: "Move-out clean with oven and fridge", price: "220", minutes: 120 }]]),
  "two numbers in a name": list([[1, 1, 110, 120], [2, 1, 135, 150], [2, 2, 150, 180], [3, 2, 180, 240]].map(([bed, bath, price, minutes]) => [bed + " bed / " + bath + " bath .... $" + price + " .... " + minutes! / 60 + " hrs", { name: bed + " bed / " + bath + " bath", price: String(price), minutes }])),
  "people and hours": list([[2, 2, 180], [2, 4, 320], [4, 2, 340], [4, 4, 600]].map(([movers, hours, price]) => [movers + " movers " + hours + " hours $" + price, { name: movers + " movers " + hours + " hours", price: String(price), minutes: 60 * hours! }])),
  "length and width": list([[3, 3, 45], [3, 6, 80], [6, 6, 140]].map(([long, wide, price]) => ["Tent " + long + " x " + wide + " m - $" + price, { name: "Tent " + long + " x " + wide + " m", price: String(price) }])),
  "metres with a comma": list([["Boot 5,20 m - 80 €", { name: "Boot 5,20 m", price: "80" }], ["Boot 6,40 m - 120 €", { name: "Boot 6,40 m", price: "120" }]], { currency: "EUR" }),
  "names with a plus": list([["Wash $20", { name: "Wash", price: "20" }], ["Wax $40", { name: "Wax", price: "40" }], ["Wash + wax $55", { name: "Wash + wax", price: "55" }], ["Wash + wax + interior $99", { name: "Wash + wax + interior", price: "99" }]]),
  "a line of text below each": { text: "Express wash $39\n30 minutes, hand wash and tyre shine\nFull detail $189\n4 hours, inside and outside\nCeramic coating $900\n2 days, with 5 years of guarantee", rows: [["Express wash $39", { name: "Express wash", price: "39", minutes: 30 }],
    ["Full detail $189", { name: "Full detail", price: "189", minutes: 240 }], ["Ceramic coating $900", { name: "Ceramic coating", price: "900", minutes: 2880, description: "With 5 years of guarantee" }]] },
};

describe("a row that was left out", () => {
  it("is named, whatever the other names look like, and nothing is when every row has its card", () => {
    for (const [name, { text, csv, rows, currency, each = 2 }] of Object.entries(LISTS)) {
      const made = (entry: Entry) => card(entry, "waiting", currency);
      expect(missing(text, rows.map(([, entry]) => made(entry)), csv), name).toEqual([]);
      for (const [row, entry] of rows) {
        const found = missing(text, rows.flatMap(([, other]) => other === entry ? [] : [made(other)]), csv);
        // What stands below a title is shown with it.
        expect(found.some(line => line === row || line.endsWith(" - " + row.replace(/^[-*•] /, ""))), name + ", without " + row + ": " + found.join(" / ")).toBe(true);
        // At most what stands below it comes along.
        expect(found.length, name + ", without " + row + ": " + found.join(" / ")).toBeLessThanOrEqual(each);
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
  it("is no title, no head of a table and no deposit that is on every card", () => {
    const boats = [["Kayak", "25"], ["Canoe", "35"]].map(([name, price]) => { const made = card({ name: name!, price: price! }); made.steps[0]!.changes.push({ field: "Deposit", before: null, after: "USD 100.00" }); return made; });
    expect(missing("<h2>Our boats</h2>\nPRICE LIST 2027\nBoat | 1 hour | 4 hours\nKayak | $25 | $60\nCanoe | $35 | $80\nDeposit for all boats: 100", boats)).toEqual([]);
    // Another deposit is on no card, and 2,000 can be a price.
    expect(missing("Kayak | $25\nCanoe | $35\nDeposit for all boats: 150\nYacht wrap $2,025\nYacht wash 2500", boats)).toEqual(["Deposit for all boats: 150", "Yacht wrap $2,025", "Yacht wash 2500"]);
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
    expect(linesWithoutCard(parts, [waiting([["Express wash"], ["Full detail", "Pet hair removal ($35.00)"]])])).toEqual(["Engine bay $60", "Größe L $5"]);
    expect(linesWithoutCard(parts, [waiting([["Express wash"]]), waiting([["Engine bay"]], "rejected"), waiting([["Größe L"]], "applied")])).toEqual(["FULL DETAIL (large) $189", "Pet hair removal $35", "Engine bay $60"]);
  });
  it("are none for a picture, which only the owner can compare", () => {
    expect(linesWithoutCard([{ label: "menu.jpg", of: ["p"], source: { kind: "image", src: "data:image/webp;base64,AAAA" } }], [])).toEqual([]);
  });
});
