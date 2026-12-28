import { useEffect, useRef, useState, type ChangeEvent, type MouseEvent } from "react";
import { ASSISTANT_LIMITS, AssistantCatalogSource, filePartNote, quotedFromFile, type AssistantProposal, type AssistantTurn } from "@lumin/contracts";
import { catalogParts, readCatalogFile, type CatalogPart } from "./catalog-files";
import { linesWithoutCard } from "./left-out-lines";

/**
 * Reviewed files and how far they are read. Each part goes with one question. It stays while the assistant has a question
 * about it, and the next one follows by itself. Only this page has the files.
 */
export type Material = {
  parts: CatalogPart[]; at: number;
  /** The owner's words that began it. They are said again with each part. */
  words: string;
  files: { name: string; print: string }[];
  /** The question that has this part, while it is not known how it ended. */
  turnId?: string;
  /** Sent as soon as the conversation is ready for it. */
  go?: boolean;
  why?: "question" | "stopped";
  finished?: boolean;
};
/** What a reload leaves of it: which files they were and what comes next, never what is in them. `pieces` are those of each part up to the next one. */
export type MaterialPlace = Pick<Material, "at" | "words" | "files" | "turnId"> & { total: number; pieces: string[][] };
export const placeOf = ({ parts, files, at, words, turnId }: Material): MaterialPlace => ({ files, at, words, turnId, total: parts.length, pieces: parts.slice(0, at + 1).map(part => part.of) });

/** More parts than this follow only after the owner has pressed once more. */
const MOST = ASSISTANT_LIMITS.fileParts * 5;
const isRead = (turn: AssistantTurn) => turn.status === "completed" && !turn.problem && !turn.question;
const moved = (material: Material, go: boolean): Material => {
  const at = material.at + 1;
  return { ...material, at, go: go && at < material.parts.length, turnId: undefined, why: undefined, finished: at >= material.parts.length };
};
/** What happens to the files when the answer to one of their parts has ended. */
export const afterTurn = (material: Material, turn: AssistantTurn): Material => material.turnId !== turn.id ? material
  : isRead(turn) ? moved(material, (material.at + 1) % ASSISTANT_LIMITS.fileParts !== 0)
  : { ...material, turnId: undefined, go: false, why: turn.question ? "question" : "stopped" };
/** Where to go on after a reload. An answer that came meanwhile counts. */
export const placeAfterReload = (place: MaterialPlace, turns: readonly AssistantTurn[]): MaterialPlace | undefined => {
  const at = place.at + (turns.some(turn => turn.id === place.turnId && isRead(turn)) ? 1 : 0);
  return at < place.total ? { ...place, at } : undefined;
};
/** What is in the storage of the browser can be anything. */
export function readPlace(value: unknown): MaterialPlace | undefined {
  const { at, total, words, files, turnId, pieces } = (value ?? {}) as Partial<Record<keyof MaterialPlace, unknown>>;
  const known = Array.isArray(files) && files.length > 0 && files.every(file => typeof file?.name === "string" && typeof file.print === "string");
  return known && Number.isInteger(at) && Number.isInteger(total) && (at as number) >= 0 && (at as number) < (total as number) && typeof words === "string" && (turnId === undefined || typeof turnId === "string")
    && Array.isArray(pieces) && pieces.length === (at as number) + 1 && pieces.every(of => Array.isArray(of) && of.every(piece => typeof piece === "string"))
    ? { at, total, words, turnId, pieces, files: files.map(({ name, print }) => ({ name, print })) } as MaterialPlace : undefined;
}
export const partNote = ({ parts, at }: Pick<Material, "parts" | "at">) => filePartNote(at + 1, parts.length);
const partOf = ({ parts, at }: Pick<Material, "parts" | "at">) => parts.length > 1 ? "part " + (at + 1) + " of " + parts.length : "the file";

export function ReferencePreview({ source }: { source: AssistantCatalogSource }) {
  return <div>
    <small>Reference for this question only</small>
    {source.kind === "text" ? <p dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{source.text}</p> :
      <img alt="Service list preview" style={{ display: "block", maxWidth: "100%", maxHeight: 300 }} src={source.src} />}
  </div>;
}

/** While a part is being read, and between two parts. */
export function ReadingProgress({ material }: { material: Material }) {
  const { parts, at } = material;
  return <div className="assistant-reading">
    <p role="status">Reading {partOf(material)}<bdi dir="auto">{parts.length > 1 && " · " + parts[at]!.label}</bdi></p>
    {parts.length > 1 && <progress aria-label="Parts that are read" max={parts.length} value={at} />}
  </div>;
}

/** Reviewed files that go with the next message. */
export function AttachedFiles({ material, change, waiting }: { material: Material; change: (next: Material | undefined) => void; /** Cards that have to be decided on first. */ waiting: number }) {
  const { parts, at, why, words, go } = material, part = parts[at]!, many = parts.length > 1, begun = many && (at > 0 || !!words);
  return <div className="assistant-files" role="group" aria-label="Reviewed files">
    {many && <p><strong>{partOf(material).replace(/^p/, "P")}</strong> · <bdi dir="auto">{part.label}</bdi></p>}
    {begun && <progress aria-label="Parts that are read" max={parts.length} value={at} />}
    {why === "question" ? <p>It goes along with your answer.</p>
      : why === "stopped" ? <p>This was not read to its end. What is on a card stays there.</p>
      : many && !begun && <p>Each part is a question of its own, with your words. The next one follows by itself.</p>}
    {go && waiting > 0 && <p role="status">{waiting} cards wait for your decision. The next part follows when there are fewer.</p>}
    {many ? <details><summary>Show this part</summary><ReferencePreview source={part.source} /></details> : <ReferencePreview source={part.source} />}
    {why === "stopped" && words && <button type="button" onClick={() => change({ ...material, go: true, why: undefined })}>Read {partOf(material)} again</button>}
    {begun && !go && (why ? at + 1 < parts.length && <button type="button" onClick={() => change(moved(material, true))}>Go on with part {at + 2} of {parts.length}</button>
      : !!words && <button type="button" onClick={() => change({ ...material, go: true })}>Go on with part {at + 1} of {parts.length}</button>)}
    {go && <button type="button" onClick={() => change({ ...material, go: false })}>Wait</button>}
    <button type="button" onClick={() => change(undefined)}>{many ? "Remove files" : "Remove file"}</button>
  </div>;
}

/** After the last part: what a script finds on no card. */
export function ReadFiles({ material, cards, ask, close }: { material: Material; cards: readonly AssistantProposal[]; ask: (words: string) => void; close: () => void }) {
  const lines = linesWithoutCard(material.parts, cards), shown = lines.slice(0, 20);
  if (material.parts.length < 2 && !lines.length) return null;
  return <div className="assistant-files" role="group" aria-label="Files that are read">
    <p role="status">{material.parts.length > 1 ? "All " + material.parts.length + " parts are read." : "The file is read."}</p>
    {!!lines.length && <details>
      <summary>{lines.length === 1 ? "1 line of it is on no card" : lines.length + " lines of it are on no card"}</summary>
      <p>They can be notes, or things you already have. Ask about them if something is missing.</p>
      <ul>{shown.map(line => <li key={line} dir="auto">{line}</li>)}</ul>
      {lines.length > shown.length && <p>And {lines.length - shown.length} more.</p>}
      <button type="button" onClick={() => ask("These lines of my file are on no card. What about them?\n" + quotedFromFile(shown).slice(0, 1500))}>Ask about these lines</button>
    </details>}
    <button type="button" onClick={close}>Close</button>
  </div>;
}

type Draft = CatalogPart & { id: number };
/** Files that are opened and looked at. Their place on the page comes and goes with the question field, they stay. */
export function useOpenedFiles() {
  const version = useRef(0), ids = useRef(0);
  const [parts, setParts] = useState<Draft[]>([]), [files, setFiles] = useState<Material["files"]>([]);
  const [problem, setProblem] = useState(""), [notes, setNotes] = useState<string[]>([]), [reading, setReading] = useState(""), [opening, setOpening] = useState(false), [unfolded, unfold] = useState(false);
  useEffect(() => () => { version.current++; }, []);
  function reset() {
    version.current++;
    setParts([]); setFiles([]); setProblem(""); setNotes([]); setReading(""); setOpening(false);
  }
  async function review(chosen: readonly File[], image: boolean) {
    const serial = ++version.current, here = () => serial === version.current, printOf = ({ name, size, lastModified }: File) => [name, size, lastModified].join(":");
    setProblem(""); setOpening(true);
    try {
      if (files.length + chosen.length > ASSISTANT_LIMITS.files) throw new Error("Choose up to " + ASSISTANT_LIMITS.files + " files at once.");
      const added: CatalogPart[] = [], read: Awaited<ReturnType<typeof readCatalogFile>>[] = [], said: string[] = [];
      for (const [index, file] of chosen.entries()) {
        if (chosen.length > 1) setReading("Opening file " + (index + 1) + " of " + chosen.length + "…");
        else if (/\.(?:docx|pdf)$/i.test(file.name)) setReading("Opening the file…");
        const which = (error: unknown) => new Error((chosen.length > 1 ? file.name + ": " : "") + (error as Error).message);
        if (image) {
          const { preparePhoto } = await import("./JourneyAppearanceEditor");
          const photo = await preparePhoto(file).catch(() => { throw which(new Error("Choose a readable JPG, PNG or WebP image up to 8 MB. Try a smaller image if needed.")); });
          added.push({ label: file.name, of: [printOf(file)], source: { kind: "image", src: photo.src } });
        } else {
          const text = await readCatalogFile(file).catch(error => { throw which(error); });
          read.push(text);
          if (text.note) said.push((chosen.length > 1 ? file.name + ": " : "") + text.note);
        }
        if (!here()) return;
      }
      added.push(...catalogParts(read));
      if (parts.length + added.length > MOST) throw new Error("This list is too long to be read at once. Choose a file that only has your services.");
      setParts(old => [...old, ...added.map(part => ({ ...part, id: ++ids.current }))]);
      setFiles(old => [...old, ...image ? chosen.map(file => ({ name: file.name, print: printOf(file) })) : read.map(({ name, print }) => ({ name, print }))]);
      setNotes(old => [...old, ...said]);
    } catch (error) {
      if (!here()) return;
      setProblem((error as Error).message);
    }
    setReading(""); setOpening(false);
  }
  const edit = (id: number, text: string) => setParts(old => old.map(part => part.id === id ? { ...part, source: { kind: "text", text } } : part));
  const drop = (id: number) => { if (parts.length === 1) reset(); else setParts(old => old.filter(part => part.id !== id)); };
  return { parts, files, problem, notes, reading, opening, unfolded, unfold, review, edit, drop, reset };
}
export function CatalogFile({ question, attach, opened, resume, forget }: {
  question: string; attach: (material: Pick<Material, "parts" | "files" | "at" | "words">) => void; opened: ReturnType<typeof useOpenedFiles>;
  /** Files that were being read before a reload. */
  resume?: MaterialPlace; forget: () => void;
}) {
  const { parts, files, problem, notes, reading, opening, unfolded, unfold, review, edit, drop, reset } = opened;
  // Where to go on follows from what was read, not from its number: the same files can be chosen together this time, or without a part.
  const known = new Set(resume?.pieces.slice(0, resume.at).flat()), before = parts.filter(part => part.of.every(piece => known.has(piece)));
  const again = !!resume && (before.length > 0 || files.length === resume.files.length && files.every(file => resume.files.some(({ print }) => print === file.print)));
  const from = before.length, left = parts.filter(part => !before.includes(part)), many = parts.length > 1;
  const tooLong = left.some(({ source }) => source.kind === "text" && source.text.length + question.length + (many ? 60 : 0) + 2 > ASSISTANT_LIMITS.message);
  const valid = left.length > 0 && left.every(({ source }) => AssistantCatalogSource.safeParse(source).success), blank = left.some(({ source }) => source.kind === "text" && !source.text.trim());
  // Another file that is chosen while one is opened would take its place.
  const wait = { "aria-disabled": opening || undefined, onClick: (event: MouseEvent) => { if (opening) event.preventDefault(); } };
  const chose = (image: boolean) => (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = [...event.currentTarget.files ?? []];
    event.currentTarget.value = "";
    if (chosen.length && !opening) void review(chosen, image);
  };
  const editor = ({ id, source }: Draft, label: string) => source.kind === "text"
    ? <label>{label}<textarea dir="auto" value={source.text} onChange={event => edit(id, event.target.value)} /></label> : <ReferencePreview source={source} />;
  return <details open={unfolded || !!resume} onToggle={event => unfold(event.currentTarget.open)}>
    <summary>Add service or package details from a file</summary>
    {resume && !parts.length && <p role="status">Part {resume.at + 1} of {resume.total} is next: <bdi dir="auto">{resume.files.map(({ name }) => name).join(", ")}</bdi>. Files are never kept, so choose the same {resume.files.length > 1 ? "files" : "file"} again to go on there.{" "}
      <button type="button" onClick={forget}>Forget it</button></p>}
    <p>Remove private details first. Send shares the reviewed file with the AI provider for this question. Your conversation and proposals can include details from it. You approve changes separately.</p>
    <label>Service list (.txt, .md, .csv, .docx or .pdf)<input type="file" multiple accept=".txt,.md,.csv,.docx,.pdf" {...wait} onChange={chose(false)} /></label>
    <label>Service image (JPG, PNG or WebP)<input type="file" multiple accept="image/jpeg,image/png,image/webp" {...wait} onChange={chose(true)} /></label>
    {reading && <p role="status">{reading}</p>}
    {problem && <p role="alert" dir="auto">{problem}</p>}
    {notes.map(note => <p key={note} dir="auto">{note}</p>)}
    {!many && !!left[0] && editor(left[0], "Text to add")}
    {many && <>
      <p>{parts.length} parts. Look at each one. The names of the files are not sent.{from > 0 && " " + from + " of them " + (from === 1 ? "was" : "were") + " read before."}</p>
      {left.map((part, index) => <details key={part.id} open={index === 0}>
        <summary><bdi dir="auto">{part.label}</bdi></summary>
        {editor(part, "Text of part " + (from + index + 1))}
        <button type="button" onClick={() => drop(part.id)}>Leave this part out</button>
      </details>)}
    </>}
    {!!parts.length && !left.length && <p role="status">{many ? "All of this" : "This"} was read before. Choose the other files as well, or read it again.</p>}
    {!!parts.length && <>
      {tooLong ? <p role="alert">Shorten your question or file to fit {ASSISTANT_LIMITS.message} characters in total.</p>
        : left.length > 0 && !valid && <p role="alert">{!blank ? "This text has characters that cannot be added. Write it again without them." : many ? "Write something in every part, or leave it out." : "There is nothing to add. Write something, or discard the file."}</p>}
      {!left.length ? <button type="button" onClick={forget}>Read {many ? "all of it" : "it"} again</button>
        : <button type="button" disabled={tooLong || !valid || opening} onClick={() => { attach({ parts: [...before, ...left].map(({ label, source, of }) => ({ label, source, of })), files, at: from, words: again ? resume.words : "" }); reset(); }}>
          Add reviewed {many ? left.length + (left.length === 1 ? " part" : " parts") : left[0]!.source.kind} to question</button>}
      <button type="button" onClick={reset}>{many ? "Discard files" : "Discard file"}</button>
    </>}
  </details>;
}
