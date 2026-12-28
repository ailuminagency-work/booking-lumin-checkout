import { ASSISTANT_LIMITS, visibleText, type AssistantCatalogSource, type AssistantProposal } from "@lumin/contracts";
import type { DocumentText } from "./document-text";

/**
 * One question's worth of the owner's files: what goes to the AI provider with it, after the owner has seen it. `of` says
 * which pieces of which files it is, however they were chosen, and nothing about what is in them.
 */
export type CatalogPart = { label: string; source: AssistantCatalogSource; of: string[] };
/** `print` tells whether the same file is chosen again. It says nothing about what is in it. */
export type CatalogFileText = { name: string; print: string; text: string; note?: string };

const UNREADABLE = "Choose a readable PDF, Word (.docx), UTF-8 text, Markdown or CSV file with no binary content. In Excel, save the sheet as \"CSV UTF-8\".";
const MEGABYTE = 1024 * 1024, SECONDS = 20;

/** Word and PDF files are taken apart in a worker of its own. It has no access to this page and is ended when it takes too long. */
function documentText(kind: string, bytes: ArrayBuffer): Promise<DocumentText> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try { worker = new Worker(new URL("./document-text.worker.ts", import.meta.url), { type: "module" }); } catch { reject(new Error(UNREADABLE)); return; }
    const end = (finish: () => void) => { clearTimeout(timer); worker.terminate(); finish(); };
    const timer = setTimeout(() => end(() => reject(new Error("Reading this file takes too long. Choose a shorter one, or add a picture of the page."))), SECONDS * 1000);
    worker.onmessage = ({ data: { document } }: MessageEvent<{ document?: Partial<DocumentText> & { problem?: string | null } }>) => {
      // The PDF library announces itself first.
      if (document) end(() => typeof document.text === "string" ? resolve({ text: document.text, note: document.note }) : reject(new Error(document.problem || UNREADABLE)));
    };
    worker.onerror = () => end(() => reject(new Error(UNREADABLE)));
    worker.postMessage({ kind, bytes }, [bytes]);
  });
}

/** The text of one file as the owner can see it. Nothing leaves the browser here. */
export async function readCatalogFile(file: File): Promise<CatalogFileText> {
  const kind = /\.(txt|md|csv|docx|pdf)$/i.exec(file.name)?.[1]!.toLowerCase(), document = kind === "docx" || kind === "pdf", limit = document ? 8 : 1;
  if (!kind || !file.size) throw new Error(UNREADABLE);
  if (file.size > limit * MEGABYTE) throw new Error("Choose a file of up to " + limit + " MB that only has your services.");
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error("Could not read this file. Choose it again."));
    reader.readAsArrayBuffer(file);
  });
  const print = crypto.subtle ? [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("")
    : [file.name, file.size, file.lastModified].join(":");
  let raw: DocumentText;
  if (document) raw = await documentText(kind, bytes.buffer as ArrayBuffer);
  else try { raw = { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) }; } catch { throw new Error(UNREADABLE); }
  const text = visibleText(raw.text).replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!text || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]|[\ud800-\udfff]/u.test(text)) throw new Error(UNREADABLE);
  return { name: file.name, print, text, note: raw.note };
}

/** Room for the words of the owner next to a list that is not cut. */
const QUESTION = 500;
/** A line that is too long on its own is cut between two words. */
const cut = (line: string, size: number) => line.length <= size ? [line] : line.match(new RegExp(".{1," + size + "}(?=\\s|$)\\s?|.{1," + size + "}", "gsu")) ?? [];
/**
 * Parts of a long list, cut between its lines and never through a row. The names of the columns and the last heading are
 * said again at the top of the next part, because each part is read alone.
 */
export function splitCatalogText(text: string, { csv = false, size = ASSISTANT_LIMITS.filePartCharacters } = {}): string[] {
  // The question goes along with it, so it needs some room as well.
  if (text.length <= ASSISTANT_LIMITS.message - (text.includes("\n") ? QUESTION : 0)) return [text];
  const parts: string[][] = [], length = (lines: readonly string[]) => lines.reduce((sum, line) => sum + line.length + 1, 0);
  const again = (line: string | undefined, rest: readonly string[], next: string) => line && line.length <= size / 10 && line !== next && !rest.includes(line) ? [line] : [];
  let part: string[] = [], columns: string | undefined, heading: string | undefined, above: string | undefined;
  for (const line of text.split("\n").flatMap(line => cut(line, Math.floor(size / 2)))) {
    const row = csv ? !!line.trim() : line.includes(" | ");
    // The first row names the columns, unless there is already a number in it.
    if (!row) columns = csv ? columns : undefined;
    else if (csv ? above === undefined : !above?.includes(" | ")) columns = /\d/.test(line) ? undefined : line;
    if (part.length && length(part) + line.length > size) {
      // Rather after an empty line than in the middle of what belongs together.
      const gap = part.lastIndexOf(""), rest = gap > 0 && length(part.slice(0, gap)) > size * .7 ? part.splice(gap).slice(1) : [];
      parts.push(part);
      part = [...again(heading, rest, line), ...rest, ...again(row ? columns : undefined, rest, line)];
    }
    if (!csv && /^#{1,6}\s/.test(line)) heading = line;
    if (part.length || line.trim()) part.push(line);
    above = line;
  }
  return [...parts, part].map(lines => lines.join("\n").trim()).filter(Boolean);
}

/**
 * The files as parts, in the order they were chosen. Short texts stay together, so that a price list and its opening hours
 * are read at once. The names of files are only for the owner: they can say something private, so the texts have numbers.
 */
export function catalogParts(files: readonly CatalogFileText[]): CatalogPart[] {
  const parts: { label: string; text: string; of: string[] }[] = [];
  for (const { name, text, print } of files) {
    const own = splitCatalogText(text, { csv: /\.csv$/i.test(name) }), before = parts.at(-1);
    if (own.length === 1 && before && before.text.length + text.length + 20 <= ASSISTANT_LIMITS.filePartCharacters) {
      before.text = (before.of.length > 1 ? "" : "File 1\n") + before.text + "\n\nFile " + (before.of.push(print)) + "\n" + text;
      before.label += ", " + name;
      continue;
    }
    own.forEach((part, index) => {
      const which = own.length > 1 ? index + 1 + " of " + own.length : "";
      parts.push({ label: name + (which && ", " + which), text: part, of: [print + (which && ", " + which)] });
    });
  }
  return parts.map(({ label, text, of }) => ({ label, of, source: { kind: "text", text } }));
}

/** Where a name ends in a line: at the next cell of a table, or at a price, a dash or a bracket behind it. */
const PIECES = /[|;,:\t()\d$€£¥₹]|\s[-–—]\s/;
const words = (text: string): string[] => text.toLocaleLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]{2,}/gu) ?? [];
/**
 * Lines with a number that no card names. A script compares them, not the AI: in a long list nobody would notice that a row
 * was left out. They can also be notes, or services that exist already, so this is a question and not an error.
 */
export function linesWithoutCard(parts: readonly CatalogPart[], cards: readonly Pick<AssistantProposal, "steps" | "status">[]): string[] {
  const steps = cards.filter(({ status }) => !["rejected", "withdrawn", "expired"].includes(status)).flatMap(card => card.steps);
  // An extra or a question is not the name of a card, but all of its words are on one.
  const mentioned = new Set(steps.flatMap(({ target, changes }) => [target.name, ...changes.flatMap(({ after }) => after ?? [])]).flatMap(words));
  const text = parts.flatMap(({ source }) => source.kind === "text" ? source.text.split("\n") : []);
  const lines = [...new Set(text.map(line => line.trim()))].map(line => {
    const said = words(line);
    return { line, said: new Set(said), letters: said.filter(word => /\p{L}/u.test(word)), pieces: [said, ...line.split(PIECES).map(words)] };
  });
  // "Wash" is on a card, and "Wash and wax" is another line. A name only stands for the lines that come closest to it.
  const covered = new Set<string>();
  for (const name of new Set(steps.map(({ target }) => words(target.name).join(" ")))) {
    const own = name.split(" "), near = !name ? [] : lines.filter(({ said }) => own.every(word => said.has(word))).map(({ line, pieces }) => ({ line,
      more: Math.min(...pieces.filter(piece => own.every(word => piece.includes(word))).map(piece => piece.filter(word => !own.includes(word)).length)) }));
    const best = Math.min(...near.map(({ more }) => more));
    near.forEach(({ line, more }) => { if (more === best) covered.add(line); });
  }
  return lines.filter(({ line, letters }) => /\d/.test(line) && /\p{L}{3}/u.test(line) && !/^File \d+$/.test(line)
    && !covered.has(line) && !letters.every(word => mentioned.has(word))).map(({ line }) => line);
}
