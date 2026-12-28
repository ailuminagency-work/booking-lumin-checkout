import type { AssistantProposal } from "@lumin/contracts";
import { COUNTED, TIMED, amounts, cellsOf, digits, durations, priced, tally, tokensOf, without } from "@lumin/contracts/src/price-lists";
import type { CatalogPart } from "./catalog-files";

/** Where a name ends in a line: at the next cell of a table, or at a dash, a colon or a bracket behind it. */
const PIECES = /[|;,:\t()]|\s[-–—+]\s/, LETTER = /\p{L}/u;
const WEEKDAY = /^(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$/;
type Numbers = { money: ReadonlySet<number>; minutes: ReadonlySet<number>; any: ReadonlySet<number> };
/** The text comes from `digits`. */
function numbersIn(text: string, currency: string): Numbers {
  const money = amounts(without(text, TIMED), currency), minutes = durations(text);
  return { money, minutes, any: new Set([...money, ...[...minutes].flatMap(time => [time, time / 60, time / 1440]), ...tally(without(text, [...TIMED, ...priced(currency)])).keys()]) };
}
/** What is left of a line without its prices and lengths of time: the name in it and the words around it. */
const nameIn = (text: string, currency: string) => without(text, [...TIMED, ...COUNTED, ...priced(currency), "[+-]?\\d+(?:[.,]\\d+)?\\s*%"]);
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
      return { words: words.length ? words : tokensOf(digits(name)), numbers: { ...numbers, minutes: new Set([...numbers.minutes, ...length]) } };
    });
  });
  /** What a card says in whole sentences, such as the description. The name in it is a title and stands for one line. */
  const texts = steps.flatMap(({ changes }) => changes.flatMap(({ field, after }) => after && field !== "Name" ? [new Set(tokensOf(digits(after)))] : []));

  let heading: string[] = [], above: string[] = [];
  // In a CSV file "Package 1,50" is a name and a price. Anywhere else it takes three cells to be sure of that.
  const rows = parts.flatMap(({ label, source }) => source.kind === "text" ? source.text.split("\n").map(line => ({ line: line.trim(), least: /\.csv(?:, \d+ of \d+)?$/i.test(label) && !label.includes(", ", label.search(/\.csv/i) + 6) ? 2 : 3 })) : []);
  const lines = rows.map(({ line, least }) => {
    const { cells } = / \| |[;\t]/.test(line) ? { cells: [] } : cellsOf(line), text = digits(cells.length < least ? line : cells.join(" | ")), named = nameIn(text, currency);
    // A cell or column with nothing but a number is no part of a name.
    const words = named.split(/[|;,\t]/).filter(cell => LETTER.test(cell)).flatMap(tokensOf), data = /\d/.test(line) && LETTER.test(line) && !/^File \d+$/.test(line);
    const found = { line, data, words: new Set(words), pieces: [words, ...named.split(PIECES).map(tokensOf)], numbers: numbersIn(text, currency), heading, above, first: /^\W*\d/.test(text) };
    if (words.length) above = words;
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
  for (const { words, numbers } of titles) {
    if (!words.length) continue;
    // "Wash" is on a card, and "Wash and wax" is another line. A name only stands for the lines that come closest to it, and for those that say nothing else about it.
    const whole = lines.filter(line => words.every(word => line.words.has(word)));
    whole.forEach(line => { if (agrees(line, numbers)) covered.add(line); });
    best(whole.map(line => ({ line, rank: Math.min(...line.pieces.filter(piece => words.every(word => piece.includes(word)))
      .map(piece => piece.filter(word => !words.includes(word) && !(/\d/.test(word) && numbers.any.has(Number(word)))).length)) })));
    // The name can also be longer on the card. Then the heading above the line and the numbers in it say which one is meant.
    if (!whole.some(({ data }) => data)) best(lines.filter(line => line.data && line.words.size && [...line.words].every(word => words.includes(word) || /\d/.test(word) && numbers.money.has(Number(word)))).map(line => ({ line,
      rank: -10 * line.heading.filter(word => words.includes(word) && !line.words.has(word)).length - (meets(line.numbers.money, numbers.money) ? 5 : 0) - (meets(line.numbers.minutes, numbers.minutes) ? 3 : 0) })));
    // "4 hours: $180" below a name, and "30 minutes, inside and outside".
    for (const line of lines) if (line.data && line.above.length && (!line.words.size || line.first && !line.numbers.money.size) && agrees(line, numbers)
      && (line.above.every(word => words.includes(word)) || words.every(word => line.above.includes(word)))) covered.add(line);
  }
  const told = (line: Line) => line.words.size > 2 && texts.some(text => [...line.words].every(word => text.has(word)));
  return [...new Set(lines.filter(line => line.data && !covered.has(line) && !told(line)).map(({ line }) => line))];
}
