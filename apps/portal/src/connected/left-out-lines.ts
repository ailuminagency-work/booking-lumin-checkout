import type { AssistantProposal } from "@lumin/contracts";
import { COUNTED, DEPOSIT, MEASURED, TIMED, UP_TO, amounts, cellsOf, digits, durations, isDetail, isNumbered, priced, tally, tokensOf, without } from "@lumin/contracts/src/price-lists";
import type { CatalogPart } from "./catalog-files";

/** Where a name ends in a line: at the next cell of a table, or at a dash, a colon or a bracket behind it. "Wash + wax" is one name. */
const PIECES = /[|;,:\t()]|\s[-–—]\s/, LETTER = /\p{L}/u;
const WEEKDAY = /^(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$/;
type Numbers = { money: ReadonlySet<number>; minutes: ReadonlySet<number>; any: ReadonlySet<number> };
/** The text comes from `digits`. */
function numbersIn(text: string, currency: string): Numbers {
  const money = amounts(without(text, TIMED), currency), minutes = durations(text);
  return { money, minutes, any: new Set([...money, ...[...minutes].flatMap(time => [time, time / 60, time / 1440]), ...tally(without(text, [...TIMED, ...priced(currency)])).keys()]) };
}
/** What is left of a line without its prices and lengths of time: the name in it and the words around it. */
const nameIn = (text: string, currency: string) => without(text, [UP_TO, ...TIMED, ...COUNTED, ...priced(currency), "[+-]?\\d+(?:[.,]\\d+)?\\s*%"]);
/** 50 of "up to 50 m²" and 1000 of "1,000 sq ft": what alone tells two names apart. No price, and no cell with nothing but a number. */
const sizesIn = (text: string, currency: string) => new Set([...durations(text)].flatMap(time => [time, time / 60, time / 1440]).concat([...text.matchAll(new RegExp(MEASURED, "g"))].flatMap(([size]) => size.match(/\d+/g)!.map(Number)), (without(text, priced(currency)).split(/[|;\t]/).filter(cell => LETTER.test(cell)).join(" ")
  .replace(/(\d)[,.](?=\d{3}(?!\d))/g, "$1").match(/\d+/g) ?? []).map(Number)));
/** "2 bed" and "1 bath" of "2 bed / 1 bath": each number with the word behind it, by that word. */
function pairsIn(text: string): ReadonlyMap<string, ReadonlySet<string>> {
  const pairs = new Map<string, Set<string>>(), all = tokensOf(text.replace(/(\d)[,.](?=\d{3}(?!\d))/g, "$1"));
  all.forEach((word, index) => { const next = all[index + 1] ?? ""; if (/\d/.test(word) && LETTER.test(next)) pairs.set(next, (pairs.get(next) ?? new Set()).add(word)); });
  return pairs;
}
const meets = (some: ReadonlySet<number>, others: ReadonlySet<number>) => [...some].some(number => others.has(number));

/**
 * Lines with a number that no card names. A script compares them, not the AI: in a long list nobody would notice that a row
 * was left out. They can also be notes, or services that exist already, so this is a question and not an error.
 */
export function linesWithoutCard(parts: readonly CatalogPart[], cards: readonly Pick<AssistantProposal, "steps" | "status">[]): string[] {
  const steps = cards.filter(({ status }) => !["rejected", "withdrawn", "expired"].includes(status)).flatMap(card => card.steps);
  const currency = steps.flatMap(({ changes }) => changes).map(({ after }) => /\b([A-Z]{3}) \d/.exec(after ?? "")?.[1]).find(Boolean) ?? "USD";
  /** Every service, extra, answer and kind of vehicle on a card, with the numbers that are said about it. */
  const titles = steps.flatMap(({ target, changes }) => {
    const said = digits(changes.map(({ after }) => after ?? "").join("\n")), all = numbersIn(said, currency), parts = changes.flatMap(({ field, after }) => {
      const part = WEEKDAY.test(field) ? field : /^[A-Z][\w ]*: (?:.* › )?(.+)$/.exec(field)?.[1];
      return part ? [{ name: part, numbers: numbersIn(digits(after ?? ""), currency) }] : [];
    });
    return [{ name: target.name, numbers: all }, ...parts].map(({ name, numbers }) => {
      const words = tokensOf(nameIn(digits(name), currency)), length = durations(digits(name));
      return { pairs: pairsIn(digits(name)), sizes: new Set((digits(name).replace(/(\d)[,.](?=\d{3}(?!\d))/g, "$1").match(/\d+/g) ?? []).map(Number)), words: words.length ? words : tokensOf(digits(name)), numbers: { ...numbers, minutes: new Set([...numbers.minutes, ...length]) } };
    });
  });
  /** One line about the deposit can count for everything that is rented. */
  const deposits = new Set(steps.flatMap(({ changes }) => changes.flatMap(({ field, after }) => field === "Deposit" ? [...numbersIn(digits(after ?? ""), currency).any] : [])));
  /** What a card says in whole sentences, such as the description. The name in it is a title and stands for one line. */
  const texts = steps.flatMap(({ changes }) => changes.flatMap(({ field, after }) => after && field !== "Name" ? [new Set(tokensOf(digits(after)))] : []));

  type Name = { line: string; words: string[]; money: boolean; timed: boolean };
  let heading: string[] = [], above: Name[] = [], next = true, beginning = true, priceFirst = false;
  // In a CSV file "Package 1,50" is a name and a price. Anywhere else it takes three cells to be sure of that.
  const rows = parts.flatMap(({ label, source }) => source.kind === "text" ? source.text.split("\n").map(line => ({ line: line.replace(/<\/?[a-z][a-z0-9]*[^<>]*>/gi, " ").trim(), least: /\.csv(?:, \d+ of \d+)?$/i.test(label) && !label.includes(", ", label.search(/\.csv/i) + 6) ? 2 : 3 })) : []);
  const isText = (line = "") => LETTER.test(line) && !/\d/.test(line), isPrice = (line: string) => !LETTER.test(nameIn(digits(line), currency)) && numbersIn(digits(line), currency).money.size > 0;
  /** "2 bedroom apartment", "2. City tour" and "2-hour reef trip" begin with a number and are names all the same: their price stands below them, perhaps with a few words, a time or a number of people in between. */
  const isCalled = (index: number) => {
    if (!isNumbered(digits(rows[index]?.line ?? ""))) return false;
    for (let at = index + 1, numbered = false; at < index + 5; at++) {
      const text = digits(rows[at]?.line ?? "");
      if (!text || isNumbered(text)) return false;
      // Whatever is left without times, people and sizes can be a price, with or without a sign.
      if (/\d/.test(without(text, [MEASURED, ...TIMED, ...COUNTED]))) return true;
      if (/\d/.test(text)) numbered = true; else if (numbered) return false;
    }
    return false;
  };
  const lines = rows.map(({ line, least }, index) => {
    const { cells } = / \| |[;\t]/.test(line) ? { cells: [] } : cellsOf(line), text = digits(cells.length < least ? line : cells.join(" | ")), named = nameIn(text, currency);
    // A cell or column with nothing but a number is no part of a name.
    const words = named.split(/[|;,\t]/).filter(cell => LETTER.test(cell)).flatMap(tokensOf), numbers = numbersIn(text, currency), table = cells.length >= least || / \| |[;\t]/.test(line);
    /** What it says belongs to a name above it: "$110 per visit · 2 hours", "Small: $180", or one more sentence that has the length of time. In a list that has its prices above the names it belongs to the next one. */
    const paid = above.some(({ money }) => money), first = !words.length && (beginning || priceFirst && isPrice(line)) && (isText(rows[index + 1]?.line) || isCalled(index + 1) || beginning && isNumbered(digits(rows[index + 1]?.line ?? "")));
    const called = !first && !numbers.money.size && words.length > 0 && (isCalled(index) || priceFirst && isNumbered(text));
    // "60 min | $90" below a name is no row of a table. A sentence only adds a length of time where there is none yet.
    const detail = (!table || !words.length) && (first || above.length > 0 && !called && (isDetail(text) || !beginning && (paid || words.length > 4) && numbers.minutes.size > 0 && !above.some(({ timed }) => timed)) && !(paid && numbers.money.size));
    priceFirst = !!line && (priceFirst || beginning && first);
    // "Equipment | 4 hours | 1 day" is the head of a table.
    const [, ...columns] = line.split(/[|;\t]/), head = columns.length > 1 && !numbers.money.size && columns.every(cell => !LETTER.test(nameIn(digits(cell), currency)) && durations(digits(cell)).size > 0);
    // And "Our prices 2027" is a title.
    const counted = numbers.money.size > 0 || numbers.minutes.size > 0, titled = !counted && !table && !(text.match(/\d+/g) ?? []).some(number => !/^20[23]\d$/.test(number));
    // Its price is the line that is shown, together with the name.
    const data = !head && !titled && !called && !/^File \d+$/.test(line) && (/\d/.test(line) && LETTER.test(line) || detail && counted);
    const found = { line, data, words: new Set(words), pieces: [words, ...named.split(PIECES).map(tokensOf)], numbers, sizes: sizesIn(text, currency), pairs: pairsIn(without(text, priced(currency))), heading, above: first ? [{ line: rows[index + 1]!.line, words: tokensOf(digits(rows[index + 1]!.line)), money: false, timed: false }] : detail ? above : [] };
    // Names stand together: the name itself, a line that describes it, perhaps a title above. Whatever has a number of its own ends that.
    if (detail || !line) next = true;
    else if (words.length) {
      above = [...next || called ? [] : above, { line, words, money: numbers.money.size > 0, timed: numbers.minutes.size > 0 }];
      next = counted && !called;
    }
    beginning = !line;
    if (words.length && (!/\d/.test(line) || line.startsWith("#"))) heading = words;
    return found;
  });
  type Line = (typeof lines)[number];
  /** Whether a price and a length of time in this line are among those numbers. */
  const agrees = (line: Line, numbers: Numbers) => (line.numbers.money.size > 0 || line.numbers.minutes.size > 0)
    && (!line.numbers.money.size || meets(line.numbers.money, numbers.money)) && (!line.numbers.minutes.size || meets(line.numbers.minutes, numbers.minutes));
  const covered = new Set<Line>(), best = (list: readonly { line: Line; rank: number }[]) => {
    const least = Math.min(...list.map(({ rank }) => rank));
    list.forEach(({ line, rank }) => { if (rank === least) covered.add(line); });
  };
  for (const { words, numbers, sizes, pairs } of titles) {
    if (!words.length) continue;
    // "Wash" is on a card, and "Wash and wax" is another line. A name only stands for the lines that come closest to it, and for those that say nothing else about it.
    const whole = lines.filter(line => words.every(word => line.words.has(word)));
    /** The other size: "up to 80 m²" for a card that says 50, and "2 bed / 1 bath" for one that says 1 bed. */
    const other = (line: Line) => [...sizes].some(size => !line.sizes.has(size)) || [...pairs].some(([word, own]) => { const there = line.pairs.get(word); return !!there && ![...own].every(number => there.has(number)); }) ? .5 : 0;
    whole.forEach(line => { if (agrees(line, numbers) && !other(line)) covered.add(line); });
    best(whole.map(line => ({ line, rank: other(line) + Math.min(...line.pieces.filter(piece => words.every(word => piece.includes(word)))
      .map(piece => piece.filter(word => !words.includes(word) && !(/\d/.test(word) && numbers.any.has(Number(word)))).length)) })));
    // The name can also be longer on the card. Then the heading above the line and the numbers in it say which one is meant.
    if (!whole.some(({ data }) => data)) best(lines.filter(line => line.data && line.words.size && [...line.words].every(word => words.includes(word) || /\d/.test(word) && numbers.money.has(Number(word)))).map(line => ({ line,
      rank: -10 * line.heading.filter(word => words.includes(word) && !line.words.has(word)).length - (meets(line.numbers.money, numbers.money) ? 5 : 0) - (meets(line.numbers.minutes, numbers.minutes) ? 3 : 0) })));
    // "2 Zi." for "2 rooms": most of the name is there, and its price and length of time.
    if (!whole.some(({ data }) => data)) lines.forEach(line => { if (agrees(line, numbers) && !other(line) && words.filter(word => line.words.has(word)).length >= words.length * .6) covered.add(line); });
    // What stands below a name, whatever other words it has. Of several prices, and of several lengths, the one that says the rest of the name.
    const below = lines.filter(line => line.data && line.above.some(name => name.words.every(word => words.includes(word)) || words.every(word => name.words.includes(word)))
      && (agrees(line, numbers) || !line.numbers.money.size && !line.numbers.minutes.size && meets(line.numbers.any, numbers.any)));
    for (const kind of [2, 1, 0]) best(below.filter(({ numbers: { money, minutes } }) => (money.size ? 2 : minutes.size ? 1 : 0) === kind).map(line => ({ line, rank: other(line) + [...line.words].filter(word => !words.includes(word)).length })));
  }
  const told = (line: Line) => line.words.size > 2 && texts.some(text => [...line.words].every(word => text.has(word)));
  lines.forEach(line => { if (DEPOSIT.test(digits(line.line)) && meets(line.numbers.any, deposits)) covered.add(line); });
  /** A price alone says nothing, so it is shown with its name. Where that could be one of several lines, with all of them. */
  const shown = ({ line, above }: Line) => {
    const [title, ...others] = above, names = !title || above.length > 3 ? [] : others.every(({ words }) => words.length > title.words.length) ? [title] : above;
    return [...names.length ? [names.map(name => name.line.replace(/^(?:#+|[-*•])\s*|\s*[:–—-]+$/g, "")).join(", ")] : [], names.length ? line.replace(/^[-*•]\s+/, "") : line].join(" - ");
  };
  return [...new Set(lines.filter(line => line.data && !covered.has(line) && !told(line)).map(shown))];
}
